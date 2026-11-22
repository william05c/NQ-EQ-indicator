// For an intraday overlay we cannot carry the rolling residual quantiles across
// timeframes, so the bands must use the FIXED seed quantiles. Question: is that
// still calibrated? Measure coverage with seasONICS frozen.
const { sd, q } = require('../src/lib/stats');
const { load } = require('../src/lib/data');
const { PROFILES } = require('../src/lib/pine_profiles');

const EPS = 1e-4;

const COEF = PROFILES;

function score(rows, k, cap) {
  const n = rows.length;
  const rr = rows.map((r) => Math.min(Math.max((r.high - r.low) / r.close, 0), 0.5));
  const lr = rows.map((r, i) => (i && rows[i - 1].close > 0 ? Math.log(r.close / rows[i - 1].close) : 0));
  const smaPrev = (a, t, w) => { let s = 0, c = 0; for (let i = Math.max(0, t - w); i < t; i++) { s += a[i]; c++; } return c ? s / c : a[Math.max(0, t - 1)]; };
  const sdPrev = (a, t, w) => { const x = []; for (let i = Math.max(0, t - w); i < t; i++) x.push(a[i]); return x.length > 1 ? sd(x) : 0.01; };
  const capE = (x) => Math.min(Math.max(Math.exp(Math.min(x, 0.69)), 0), cap);

  const out = [];
  for (let t = 61; t < n; t++) {
    const f = [1, Math.log(smaPrev(rr, t, 5) + EPS), Math.log(smaPrev(rr, t, 20) + EPS), Math.log(smaPrev(rr, t, 60) + EPS), Math.log(Math.min(Math.max(sdPrev(lr, t, 20), EPS), 0.5) + EPS)];
    const muU = f.reduce((s, v, i) => s + v * k.cU[i], 0);
    const muD = f.reduce((s, v, i) => s + v * k.cD[i], 0);
    const o = rows[t].open;
    out.push({
      ah: rows[t].high, al: rows[t].low,
      hi10: o * (1 + capE(muU + k.sU[0])), hi90: o * (1 + capE(muU + k.sU[2])),
      lo10: o * (1 - capE(muD + k.sD[2])), lo90: o * (1 - capE(muD + k.sD[0])),
      hi50: o * (1 + capE(muU + k.sU[1])), lo50: o * (1 - capE(muD + k.sD[1])),
    });
  }
  const covH = out.filter((r) => r.ah >= r.hi10 && r.ah <= r.hi90).length / out.length;
  const covL = out.filter((r) => r.al >= r.lo10 && r.al <= r.lo90).length / out.length;
  const medH = q(out.map((r) => Math.abs(r.hi50 - r.ah) / r.ah), 0.5);
  return { n: out.length, covH, covL, medH };
}

console.log('STATIC seed quantiles (no rolling adaptation) on daily bars:\n');
console.log('asset  scored  coverage high  coverage low  median err high');
for (const [label, file, key] of [
  ['IXIC', 'nasdaq_composite_IXIC_daily_2002-2026.csv', 'IXIC'],
  ['NQ', 'nq_futures_daily.csv', 'NQ'],
  ['ES', 'es_futures_daily.csv', 'ES'],
]) {
  const r = score(load(file), COEF[key], 0.25);
  console.log(`  ${label.padEnd(5)} ${String(r.n).padStart(5)}   ${(r.covH * 100).toFixed(1)}%`.padEnd(34) + ` ${(r.covL * 100).toFixed(1)}%`.padEnd(14) + ` ${(r.medH * 100).toFixed(2)}%`);
}
