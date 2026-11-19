// The docs are part of the product: a number quoted there must be the number the
// scripts print. These checks are the ones that would have caught the README
// mixing three different runs into one table.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { read, json, run } = require('./helpers');
const { load } = require('../src/lib/data');
const { series, walkForward } = require('../src/lib/model');
const { mean } = require('../src/lib/stats');

const MINUS = '\u2212'; // the typographic minus the README uses
const DASH = '\u2013';
const g = json('test/fixtures/scorecard.json');

test('README headline quotes the canonical scorecard', () => {
  const md = read('README.md');
  const x = g.ixic;
  const wanted = [
    '2,513 sessions',
    '2016-10-18 \u2192 2026-10-16',
    `**${x.coverage_high_80}%**`,
    `**${x.coverage_low_80}%**`,
    `**${x.median_pct_high}%**`,
    `**${x.median_pct_low}%**`,
    `${x.mae_high} / ${x.mae_low} pts`,
    `**${MINUS}${x.vs_naive_high_pct}% / ${MINUS}${x.vs_naive_low_pct}% MAE**`,
    `${MINUS}${x.vs_ewma_high_pct}% / ${MINUS}${x.vs_ewma_low_pct}% MAE`,
  ];
  for (const s of wanted) assert.ok(md.includes(s), `README no longer contains ${JSON.stringify(s)}`);
});

test('README data table matches the committed datasets', () => {
  const md = read('README.md');
  for (const [key, file] of [
    ['IXIC', 'nasdaq_composite_IXIC_daily_2002-2026.csv'],
    ['NQ', 'nq_futures_daily.csv'],
    ['ES', 'es_futures_daily.csv'],
  ]) {
    const rows = load(file);
    assert.ok(md.includes(`${rows.length.toLocaleString('en-US')} sessions`), `${key}: session count`);
    assert.ok(md.includes(rows[0].date) && md.includes(rows[rows.length - 1].date), `${key}: date range`);
  }
});

test('README "beat naive in every year" is still true', () => {
  const rows = load('nasdaq_composite_IXIC_daily_2002-2026.csv');
  const sessions = walkForward(rows, { series: series(rows), evalFrom: '2016-10-18' }).sessions;
  const years = [...new Set(sessions.map((r) => r.date.slice(0, 4)))];
  assert.equal(years.length, 11, 'number of calendar years in the window');
  let lowest = Infinity;
  let highest = -Infinity;
  for (const year of years) {
    const rs = sessions.filter((r) => r.date.startsWith(year));
    const beat = (1 - mean(rs.map((r) => Math.abs(r.hi50 - r.ah))) / mean(rs.map((r) => Math.abs(r.naiveH - r.ah)))) * 100;
    lowest = Math.min(lowest, beat);
    highest = Math.max(highest, beat);
  }
  assert.ok(lowest >= 29 && highest <= 35, `per-year improvement is now ${lowest.toFixed(1)}-${highest.toFixed(1)}%`);
  assert.ok(read('README.md').includes(`**11 / 11** (29${DASH}35% each year)`, 'README yearly claim'));
});

test('docs/05 oracle numbers match accuracy_limits.js output', () => {
  const r = run('accuracy_limits.js');
  assert.equal(r.code, 0, r.err);
  const oracle = r.out.match(/median error ([\d.]+)% of price/);
  const model = r.out.match(/this model's median error: ([\d.]+)%/);
  const width = r.out.match(/median \+-([\d.]+)% of price/);
  assert.ok(oracle, 'accuracy_limits did not print the oracle error');
  assert.ok(model, 'accuracy_limits did not print the model error');
  assert.ok(width, 'accuracy_limits did not print the band half-width');
  const md = read('docs/05-limitations.md');
  assert.ok(md.includes(`**${oracle[1]}%**`), `docs/05 missing oracle ${oracle[1]}%`);
  assert.ok(md.includes(`**${model[1]}%**`), `docs/05 missing model ${model[1]}%`);
  assert.ok(md.includes(`±${width[1]}%`), `docs/05 missing ±${width[1]}%`);
});

test('docs/03 yearly table matches data/backtest_yearly.csv', () => {
  const rows = read('data/backtest_yearly.csv').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
  const lines = read('docs/03-backtests.md').split(/\r?\n/);
  for (const [year, n, mae, naive, covHigh, covBoth] of rows) {
    const line = lines.find((l) => l.startsWith(`| ${year}`));
    assert.ok(line, `docs/03 has no row for ${year}`);
    for (const cell of [`| ${n} |`, `| ${Math.round(+mae)} |`, `| ${covHigh}% |`, `| ${covBoth}% |`, `| ${Math.round(+naive)} |`]) {
      assert.ok(line.includes(cell), `docs/03 ${year} missing ${cell} (line: ${line})`);
    }
  }
});
