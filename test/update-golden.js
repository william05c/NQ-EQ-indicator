// Regenerate test/fixtures/scorecard.json from the canonical harness.
//
//   node test/update-golden.js
//
// Do this only when the model change is deliberate and the acceptance bar in
// CONTRIBUTING.md has been met. The diff is the evidence.
'use strict';

const fs = require('fs');
const path = require('path');
const { REPO, run } = require('./helpers');

const sets = [
  ['ixic', 'nasdaq_composite_IXIC_daily_2002-2026.csv'],
  ['nq', 'nq_futures_daily.csv'],
  ['es', 'es_futures_daily.csv'],
];

const out = {};
for (const [key, file] of sets) {
  const r = run('benchmark.js', ['--data', file, '--json']);
  if (r.code !== 0) throw new Error(`benchmark failed for ${file}: ${r.err}`);
  out[key] = JSON.parse(r.out);
}

const dir = path.join(REPO, 'test', 'fixtures');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'scorecard.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log('wrote test/fixtures/scorecard.json');

// The Pine rehearsal is the other published scorecard: static coefficients,
// runtime residual quantiles. Pin what it prints so a model change has to touch
// both fixtures on purpose.
const rehearsal = run('pine_rehearsal.js');
if (rehearsal.code !== 0) throw new Error(`pine_rehearsal failed: ${rehearsal.err}`);
const rows = {};
for (const line of rehearsal.out.split(/\r?\n/)) {
  const m = line.match(/^(\w+)\s+n=\s*(\d+)\s+MAE_H\s+([\d.]+)\s+MAE_L\s+([\d.]+)\s+covH\s+([\d.]+)%\s+covL\s+([\d.]+)%/);
  if (m) rows[m[1]] = { n: +m[2], maeH: +m[3], maeL: +m[4], covH: +m[5], covL: +m[6] };
}
fs.writeFileSync(path.join(dir, 'pine.json'), JSON.stringify(rows, null, 2) + '\n', 'utf8');
console.log('wrote test/fixtures/pine.json');
