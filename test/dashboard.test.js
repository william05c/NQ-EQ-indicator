// The offline dashboard must be generated from the shared model, not drift from it.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const path = require('node:path');

const { REPO, read, normalize } = require('./helpers');
const { load } = require('../src/lib/data');
const { CONFIG, series, walkForward } = require('../src/lib/model');
const { buildData, buildModel } = require('../src/build_dashboard_data');

const LEGACY = ['i', 'date', 'open', 'high', 'low', 'close', 'valid', 'hi10', 'hi50', 'hi90', 'lo10', 'lo50', 'lo90', 'hitH', 'hitL'];

test('web/data.js is current', () => {
  assert.equal(normalize(read('web/data.js')), normalize(buildData()));
});

test('web/model.js is current (rebuild with node src/build_dashboard_data.js)', () => {
  assert.equal(normalize(read('web/model.js')), normalize(buildModel()));
});

test('the dashboard model reproduces the shared walk-forward exactly', () => {
  const api = require(path.join(REPO, 'web', 'model.js'));
  for (const file of ['nasdaq_composite_IXIC_daily_2002-2026.csv', 'nq_futures_daily.csv']) {
    const rows = load(file);
    const expected = walkForward(rows, { series: series(rows), start: 61, includeInvalid: true }).sessions;
    const got = api.run(rows);
    assert.equal(got.length, expected.length, `${file}: record count`);
    for (let i = 0; i < got.length; i++) {
      for (const k of LEGACY) {
        assert.deepStrictEqual(got[i][k], expected[i][k], `${file}: record ${i} field ${k}`);
      }
    }
    assert.deepStrictEqual(api.stats(got), api.stats(expected));
    const s = api.stats(got);
    assert.equal(s.n, got.filter((r) => r.valid).length);
    assert.ok(s.covH > 0.75 && s.covH < 0.85, `${file}: dashboard coverage ${s.covH}`);
    assert.equal(api.MIN_RESID, CONFIG.MIN_RESID);
  }
});

test('web/model.js runs in a browser-like context (no module, no require)', () => {
  const sandbox = { self: {}, console, Math, JSON, Number, Array, Object, String };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('web/model.js'), sandbox, { filename: 'web/model.js' });
  const api = sandbox.self.RangeModel;
  assert.ok(api && typeof api.run === 'function', 'RangeModel global missing');
  const rows = load('nasdaq_composite_IXIC_daily_2002-2026.csv').slice(0, 500);
  const out = api.run(rows);
  assert.ok(out.length > 400);
  const s = api.stats(out);
  assert.ok(Number.isFinite(s.maeH) && s.n > 0);
});
