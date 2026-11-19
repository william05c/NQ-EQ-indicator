// Range / high-low band forecaster for the Nasdaq Composite.
//
// Two models, refit monthly on an expanding window:
//   u = (high - open) / open     "upside excursion from the open"
//   d = (open - low)  / open     "downside excursion from the open"
// Modelled in logs, banded with empirical residual quantiles from the last 500
// out-of-sample errors, validated walk-forward (no lookahead anywhere).
//
//   node range_forecast.js
//
// Writes range_bands_oos.csv (one row per out-of-sample session) and prints
// calibration stats plus a forecast for the next session.
const fs = require('fs');
const path = require('path');
const { mean } = require('./lib/stats');
const { load, dataFile } = require('./lib/data');
const { series, walkForward, fit, nextBands } = require('./lib/model');

const OUT = dataFile('range_bands_oos.csv');

const rows = load('nasdaq_composite_IXIC_daily_2015-2026.csv');
const S = series(rows);
const n = S.n;

// ---------- walk-forward ----------
// The model is src/lib/model.js: features from bars strictly before t, monthly
// refit, bands from the empirical quantiles of the last 500 out-of-sample errors.
const { sessions, residuals } = walkForward(rows, { series: S });

const out = sessions.map((r) => ({
  date: r.date,
  open: r.open,
  actualHigh: r.ah,
  actualLow: r.al,
  hi10: r.hi10, hi50: r.hi50, hi90: r.hi90,
  lo10: r.lo10, lo50: r.lo50, lo90: r.lo90,
  naiveHi: r.naiveH,
  naiveLo: r.naiveL,
}));

// ---------- calibration ----------
const inside = (lo, hi, act) => act >= lo && act <= hi;
const m = out.length;
const covHi80 = out.filter((r) => inside(r.hi10, r.hi90, r.actualHigh)).length / m;
const covLo80 = out.filter((r) => inside(r.lo10, r.lo90, r.actualLow)).length / m;
const covBoth80 = out.filter((r) => inside(r.hi10, r.hi90, r.actualHigh) && inside(r.lo10, r.lo90, r.actualLow)).length / m;
const covHi50 = out.filter((r) => inside(r.hi50 * 0.999, r.hi50 * 1.001, r.actualHigh)).length / m;

const maeHi = mean(out.map((r) => Math.abs(r.hi50 - r.actualHigh)));
const maeLo = mean(out.map((r) => Math.abs(r.lo50 - r.actualLow)));
const maeHiN = mean(out.map((r) => Math.abs(r.naiveHi - r.actualHigh)));
const maeLoN = mean(out.map((r) => Math.abs(r.naiveLo - r.actualLow)));

console.log(`sessions ${n} | out-of-sample forecasts ${m} (${out[0].date} -> ${out[m - 1].date})`);
console.log(`anchor = that session's open; open==high ${rows.filter((r) => r.high <= r.open).length}x, open==low ${rows.filter((r) => r.low >= r.open).length}x\n`);

console.log('=== band calibration (80% band should contain the truth ~80% of the time) ===');
console.log(`high inside [p10,p90] : ${(covHi80 * 100).toFixed(1)}%`);
console.log(`low  inside [p10,p90] : ${(covLo80 * 100).toFixed(1)}%`);
console.log(`both inside           : ${(covBoth80 * 100).toFixed(1)}%`);

console.log('\n=== point error ===');
console.log(`high  MAE ${maeHi.toFixed(0)} pts  (naive ${maeHiN.toFixed(0)})  -> ${((1 - maeHi / maeHiN) * 100).toFixed(0)}% better`);
console.log(`low   MAE ${maeLo.toFixed(0)} pts  (naive ${maeLoN.toFixed(0)})  -> ${((1 - maeLo / maeLoN) * 100).toFixed(0)}% better`);

// ---------- next session ----------
// Refit on everything, then project from the last completed bar. Features at
// index n use bars through n-1 only.
const weights = fit(S, 60, n);
const anchor = rows[n - 1].close;
const next = nextBands(S, weights, residuals, anchor);

console.log('\n=== next session forecast (levels shown as if it opens at the last close) ===');
console.log(`  high 80% band : ${next.hi10.toFixed(0)} .. ${next.hi90.toFixed(0)}   (median ${next.hi50.toFixed(0)})`);
console.log(`  low  80% band : ${next.lo10.toFixed(0)} .. ${next.lo90.toFixed(0)}   (median ${next.lo50.toFixed(0)})`);
const medHi = next.hi50;
const medLo = next.lo50;
console.log(`\n  median high ${medHi.toFixed(0)} / low ${medLo.toFixed(0)} -> median range ${((medHi - medLo) / anchor * 100).toFixed(2)}% of price`);

// ---------- csv ----------
const lines = ['date,open,actual_high,actual_low,high_p10,high_p50,high_p90,low_p10,low_p50,low_p90,high_in80,low_in80'];
const f2 = (v) => v.toFixed(2);
for (const r of out) {
  lines.push([r.date, f2(r.open), f2(r.actualHigh), f2(r.actualLow), f2(r.hi10), f2(r.hi50), f2(r.hi90), f2(r.lo10), f2(r.lo50), f2(r.lo90), inside(r.hi10, r.hi90, r.actualHigh) ? 1 : 0, inside(r.lo10, r.lo90, r.actualLow) ? 1 : 0].join(','));
}
fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
console.log(`\nwrote ${path.basename(OUT)} (${m} rows)`);

