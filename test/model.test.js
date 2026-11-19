// The model's contract: the published scorecard, calibration, and no look-ahead.
//
// If one of these fails, the change is a model change. It has to clear the
// acceptance bar in CONTRIBUTING.md, and test/fixtures/scorecard.json has to be
// updated deliberately (node test/update-golden.js), not by accident.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { run, json } = require('./helpers');
const { CONFIG, series, walkForward } = require('../src/lib/model');
const { load } = require('../src/lib/data');

const golden = json('test/fixtures/scorecard.json');

const DATASETS = {
  ixic: { file: 'nasdaq_composite_IXIC_daily_2002-2026.csv', evalFrom: '2016-10-18' },
  nq: { file: 'nq_futures_daily.csv', evalFrom: '2016-10-18' },
  es: { file: 'es_futures_daily.csv', evalFrom: '2016-10-18' },
};

test('the canonical harness still reproduces the committed scorecard', () => {
  for (const [key, { file }] of Object.entries(DATASETS)) {
    const r = run('benchmark.js', ['--data', file, '--json']);
    assert.equal(r.code, 0, `benchmark failed for ${file}:\n${r.err}`);
    assert.deepStrictEqual(JSON.parse(r.out), golden[key], `scorecard moved for ${file}`);
  }
});

test('the model has not drifted from the scorecard it produced at extraction', () => {
  for (const [key, { file, evalFrom }] of Object.entries(DATASETS)) {
    const rows = load(file);
    const sessions = walkForward(rows, { series: series(rows), evalFrom }).sessions;
    assert.equal(sessions.length, golden[key].sessions, `${file}: scored sessions`);
    assert.equal(sessions[0].date, golden[key].window.split('..')[0], `${file}: first date`);
    assert.equal(sessions[sessions.length - 1].date, golden[key].window.split('..')[1], `${file}: last date`);
  }
});

test('80% bands stay in the acceptance window on every dataset', () => {
  for (const key of Object.keys(DATASETS)) {
    const g = golden[key];
    assert.ok(g.coverage_high_80 >= 78 && g.coverage_high_80 <= 84, `${key}: high coverage ${g.coverage_high_80}`);
    assert.ok(g.coverage_low_80 >= 78 && g.coverage_low_80 <= 84, `${key}: low coverage ${g.coverage_low_80}`);
  }
  // The calm/wild acceptance split is specified on the Nasdaq Composite set.
  assert.ok(golden.ixic.coverage_calm_third >= 91, `IXIC: calm third ${golden.ixic.coverage_calm_third}`);
  assert.ok(golden.ixic.coverage_wild_third >= 68, `IXIC: wild third ${golden.ixic.coverage_wild_third}`);
  for (const key of ['nq', 'es']) {
    assert.ok(golden[key].coverage_calm_third >= 85, `${key}: calm third ${golden[key].coverage_calm_third}`);
    assert.ok(golden[key].coverage_wild_third >= 65, `${key}: wild third ${golden[key].coverage_wild_third}`);
  }
});

test('bands are ordered and hit flags agree with the band', () => {
  const rows = load(DATASETS.ixic.file);
  const sessions = walkForward(rows, { series: series(rows) }).sessions;
  for (const r of sessions) {
    assert.ok(r.hi10 <= r.hi50 && r.hi50 <= r.hi90, `${r.date}: high band inverted`);
    assert.ok(r.lo10 <= r.lo50 && r.lo50 <= r.lo90, `${r.date}: low band inverted`);
    assert.ok(r.lo50 < r.hi50, `${r.date}: median low above median high`);
    assert.equal(r.hitH, r.ah >= r.hi10 && r.ah <= r.hi90, `${r.date}: hitH`);
    assert.equal(r.hitL, r.al >= r.lo10 && r.al <= r.lo90, `${r.date}: hitL`);
  }
});

test('no band is published before MIN_RESID out-of-sample errors exist', () => {
  const rows = load(DATASETS.ixic.file);
  const sessions = walkForward(rows, { series: series(rows) }).sessions;
  assert.equal(sessions[0].i, CONFIG.WARMUP + CONFIG.MIN_RESID);
  assert.equal(CONFIG.WARMUP, 300);
  assert.equal(CONFIG.MIN_RESID, 60);
  assert.equal(CONFIG.REFIT, 21);
  assert.equal(CONFIG.RESID_WINDOW, 500);
});

test('appending future bars cannot change an earlier forecast (no look-ahead)', () => {
  const rows = load(DATASETS.nq.file);
  const cut = 1200;
  const prefix = walkForward(rows.slice(0, cut), { series: series(rows.slice(0, cut)) }).sessions;
  const full = walkForward(rows, { series: series(rows) }).sessions.filter((s) => s.i < cut);
  assert.ok(prefix.length > 500, 'not enough prefix sessions to be a real test');
  assert.equal(prefix.length, full.length, 'record count before the cut moved');
  for (let i = 0; i < prefix.length; i++) {
    assert.deepStrictEqual(prefix[i], full[i], `forecast at ${prefix[i].date} changed when the future was appended`);
  }
});
