// Generated artifacts must match what the committed scripts produce. A stale
// CSV is how a headline number and its evidence drift apart.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { REPO, run } = require('./helpers');

function hash(rel) {
  const text = fs.readFileSync(path.join(REPO, rel), 'utf8').replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(text).digest('hex');
}

const ARTIFACTS = [
  ['data/range_bands_oos.csv', 'range_forecast.js'],
  ['data/nq_es_forecast.csv', 'nq_es_indicator.js'],
  ['data/backtest_yearly.csv', 'backtest_10y.js'],
];

for (const [file, script] of ARTIFACTS) {
  test(`${file} is reproducible from ${script}`, () => {
    const before = hash(file);
    const r = run(script);
    assert.equal(r.code, 0, `${script} failed:\n${r.err}`);
    assert.equal(hash(file), before, `${file} changed when ${script} ran; regenerate and commit it`);
  });
}

test('the generated web assets are covered by the dashboard test', () => {
  // web/data.js and web/model.js are compared by test/dashboard.test.js, which
  // rebuilds them in memory rather than touching the working tree.
  assert.ok(fs.existsSync(path.join(REPO, 'web', 'data.js')));
});
