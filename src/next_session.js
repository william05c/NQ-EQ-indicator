// Compute the next-session projection exactly as the Pine script should produce it,
// so the chart can be checked against a known number.
//
// Two variants are printed:
//   "stale" - reuses the last bar's model input (features through t-1). This is what
//             the current Pine code does, and it throws away the last session's data.
//   "fresh" - rebuilds the features including the last completed bar (correct for
//             forecasting t+1).
const { load } = require('./lib/data');
const { series, features, fit, predict, bandLevels, quantiles, inSampleResiduals } = require('./lib/model');

const RESID_WIN = 500;

function nextForecast(file) {
  const rows = load(file);
  const S = series(rows);
  const n = S.n;

  // Fit on everything (this is what the final refit does), then describe the
  // Pine projection two ways: "stale" reuses the features at n-1, "fresh" uses
  // the last completed bar (features at n).
  const weights = fit(S, 60, n);
  const res = inSampleResiduals(S, weights, Math.max(60, n - RESID_WIN), n);
  const qU = quantiles(res.resU);
  const qD = quantiles(res.resD);

  const close = rows[n - 1].close;
  const out = { file, date: rows[n - 1].date, close };
  for (const [label, f] of [['stale', features(S, n - 1)], ['fresh', features(S, n)]]) {
    const p = predict(weights, f);
    out[label] = bandLevels(close, p.muU, p.muD, qU, qD);
  }
  return out;
}

for (const [label, file] of [
  ['NQ', 'nq_futures_daily.csv'],
  ['ES', 'es_futures_daily.csv'],
  ['IXIC', 'nasdaq_composite_IXIC_daily_2002-2026.csv'],
]) {
  const r = nextForecast(file);
  const f = (v) => v.toFixed(0).padStart(7);
  console.log(`\n${label}  last bar ${r.date}  close ${r.close}`);
  for (const which of ['stale', 'fresh']) {
    const s = r[which];
    const hiBand = `${f(s.hi10)} .. ${f(s.hi90)}  (med ${f(s.hi50)})`;
    const loBand = `${f(s.lo10)} .. ${f(s.lo90)}  (med ${f(s.lo50)})`;
    console.log(`  ${which}: high ${hiBand}`);
    console.log(`         low  ${loBand}`);
    console.log(`         median range ${f(s.hi50 - s.lo50)} (${((s.hi50 - s.lo50) / r.close * 100).toFixed(2)}%)`);
  }
  const dH = Math.abs(r.fresh.hi50 - r.stale.hi50);
  const dL = Math.abs(r.fresh.lo50 - r.stale.lo50);
  console.log(`  difference stale vs fresh: high ${dH.toFixed(0)} pts, low ${dL.toFixed(0)} pts`);
}
