// The TradingView port must stay the same model as the Node one.
//
// Three copies of the coefficients exist by necessity: the .pine files run on
// TradingView, src/lib/pine_profiles.js is what the simulators read, and
// src/fit_coefficients.js generates both. These tests make disagreement loud.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { REPO, run, read, json } = require('./helpers');
const { PROFILES } = require('../src/lib/pine_profiles');

const PINE_FILES = [
  'pine/nasdaq_range_forecaster.pine',
  'pine/nasdaq_range_intraday.pine',
  'pine/nasdaq_range_nowcast.pine',
  'pine/nasdaq_range_all.pine',
];

// "c2u = prof == \"NQ\" ? -0.125094 : prof == \"ES\" ? 0.497639 : 0.147927"
function parsePineProfiles(src) {
  const out = { NQ: { cU: [], cD: [], sU: [], sD: [] }, ES: { cU: [], cD: [], sU: [], sD: [] }, IXIC: { cU: [], cD: [], sU: [], sD: [] } };
  let parsed = 0;
  for (const line of src.split(/\r?\n/)) {
    let m = line.match(/^\s*c([0-4])([ud])\s*=\s*prof\s*==\s*"NQ"\s*\?\s*([-0-9.]+)\s*:\s*prof\s*==\s*"ES"\s*\?\s*([-0-9.]+)\s*:\s*([-0-9.]+)/);
    if (m) {
      const key = 'c' + m[2].toUpperCase();
      out.NQ[key][+m[1]] = +m[3]; out.ES[key][+m[1]] = +m[4]; out.IXIC[key][+m[1]] = +m[5];
      parsed++;
      continue;
    }
    m = line.match(/^\s*(s[UD])(10|50|90)\s*=\s*prof\s*==\s*"NQ"\s*\?\s*([-0-9.]+)\s*:\s*prof\s*==\s*"ES"\s*\?\s*([-0-9.]+)\s*:\s*([-0-9.]+)/);
    if (m) {
      const idx = { 10: 0, 50: 1, 90: 2 }[m[2]];
      out.NQ[m[1]][idx] = +m[3]; out.ES[m[1]][idx] = +m[4]; out.IXIC[m[1]][idx] = +m[5];
      parsed++;
    }
  }
  return { profiles: out, parsed };
}

test('every .pine file carries exactly the coefficients in src/lib/pine_profiles.js', () => {
  for (const file of PINE_FILES) {
    const { profiles, parsed } = parsePineProfiles(read(file));
    assert.ok(parsed >= 12, `${file}: parsed only ${parsed} coefficient lines`);
    for (const p of ['NQ', 'ES', 'IXIC']) {
      assert.deepStrictEqual(profiles[p].cU, PROFILES[p].cU, `${file}: ${p} cU`);
      assert.deepStrictEqual(profiles[p].cD, PROFILES[p].cD, `${file}: ${p} cD`);
      // The nowcast script only needs the median seeds; the others carry all three.
      if (profiles[p].sU.length === 3) assert.deepStrictEqual(profiles[p].sU, PROFILES[p].sU, `${file}: ${p} sU`);
      else assert.equal(profiles[p].sU[1], PROFILES[p].sU[1], `${file}: ${p} sU50`);
      if (profiles[p].sD.length === 3) assert.deepStrictEqual(profiles[p].sD, PROFILES[p].sD, `${file}: ${p} sD`);
      else assert.equal(profiles[p].sD[1], PROFILES[p].sD[1], `${file}: ${p} sD50`);
    }
  }
});

test('the Pine rehearsal still prints the pinned scorecard', () => {
  const r = run('pine_rehearsal.js');
  assert.equal(r.code, 0, r.err);
  const got = {};
  for (const line of r.out.split(/\r?\n/)) {
    const m = line.match(/^(\w+)\s+n=\s*(\d+)\s+MAE_H\s+([\d.]+)\s+MAE_L\s+([\d.]+)\s+covH\s+([\d.]+)%\s+covL\s+([\d.]+)%/);
    if (m) got[m[1]] = { n: +m[2], maeH: +m[3], maeL: +m[4], covH: +m[5], covL: +m[6] };
  }
  assert.deepStrictEqual(got, json('test/fixtures/pine.json'));
});

test('the Pine port stays within 2% of the reference MAE on the cash index', () => {
  const pine = json('test/fixtures/pine.json');
  const score = json('test/fixtures/scorecard.json');
  const ratio = pine.IXIC.maeH / score.ixic.mae_high;
  assert.ok(Math.abs(ratio - 1) < 0.02, `rehearsal/reference MAE ratio ${ratio.toFixed(3)}`);
  for (const key of ['IXIC', 'NQ', 'ES']) {
    assert.ok(pine[key].covH >= 78 && pine[key].covH <= 84, `${key}: rehearsal high coverage ${pine[key].covH}`);
    assert.ok(pine[key].covL >= 78 && pine[key].covL <= 84, `${key}: rehearsal low coverage ${pine[key].covL}`);
  }
});

test('the bit-exact Pine simulator passes its own sanity checks', () => {
  const r = run('pine_sim.js');
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /all assets passed sanity checks/);
  assert.doesNotMatch(r.out, /FAILED/);
});

test('the Pine linter passes', () => {
  const r = run('pine_lint.js');
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /all files passed/);
  for (const check of ['cross-file identifier check: ok', 'normal CDF scaling: ok', 'shorttitle length: ok', 'dead variables: ok']) {
    assert.ok(r.out.includes(check), `lint did not report "${check}"`);
  }
});

test('pine_lint actually gates: a broken copy fails', () => {
  // The linter is only useful if it can fail. Lint a copy with an added dead
  // variable and require a non-zero exit.
  const { spawnSync } = require('child_process');
  const os = require('os');
  const tmp = path.join(os.tmpdir(), 'rff-broken-' + process.pid + '.pine');
  fs.writeFileSync(tmp, read('pine/nasdaq_range_forecaster.pine') + '\nunusedThing = 1\n', 'utf8');
  const r = spawnSync(process.execPath, [path.join(REPO, 'src', 'pine_lint.js'), tmp], { encoding: 'utf8' });
  fs.unlinkSync(tmp);
  assert.notEqual(r.status, 0, 'lint accepted a file with a dead variable');
  assert.match(r.stdout, /never used/);
});
