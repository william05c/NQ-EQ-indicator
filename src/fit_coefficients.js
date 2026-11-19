// Fit the final coefficients for the Pine port, per asset profile.
// Prints Pine-ready constants plus seed residual quantiles (fallback before enough history).
const { sd, q } = require('./lib/stats');
const { load } = require('./lib/data');
const { series, fit: fitModel, inSampleResiduals } = require('./lib/model');

function fit(file, label) {
  const rows = load(file);
  const n = rows.length;
  const S = series(rows);

  const weights = fitModel(S, 60, n);
  const wU = weights.wU, wD = weights.wD;
  const { resU, resD } = inSampleResiduals(S, weights, 60, n);

  const f = (v) => v.toFixed(6);
  console.log(`\n// ${label}  (${n} bars, ${rows[0].date}..${rows[n - 1].date})`);
  console.log(`// U model: ${wU.map(f).join(', ')}`);
  console.log(`// D model: ${wD.map(f).join(', ')}`);
  console.log(`coefU := array.from(${wU.map(f).join(', ')})`);
  console.log(`coefD := array.from(${wD.map(f).join(', ')})`);
  console.log(`seedU := array.from(${[0.1, 0.5, 0.9].map((p) => f(q(resU, p))).join(', ')})  // p10,p50,p90`);
  console.log(`seedD := array.from(${[0.1, 0.5, 0.9].map((p) => f(q(resD, p))).join(', ')})  // p10,p50,p90`);
  console.log(`// residual sd: U ${sd(resU).toFixed(4)}  D ${sd(resD).toFixed(4)}`);
}

fit('nasdaq_composite_IXIC_daily_2002-2026.csv', 'IXIC 24y - cash index profile');
fit('nq_futures_daily.csv', 'NQ - futures 24h profile');
fit('es_futures_daily.csv', 'ES - futures 24h profile');
