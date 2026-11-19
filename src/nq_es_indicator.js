// NQ / ES daily range indicator.
// Same walk-forward model, but fitted on each instrument's own history instead of
// proxying with the Nasdaq Composite.
//
//   node nq_es_indicator.js
//
// Writes nq_es_forecast.csv with the next-session bands for each contract.
//
// NOTE ON SESSIONS: these Sina bars are 24-hour (Globex) sessions, not RTH 09:30-16:00.
// That is why NQ's mean range (1.98%) is far above the cash index (1.44%) and why the
// open-to-prior-close gap is tiny (0.14%). For a day-trading indicator you want RTH bars;
// this is the closest free approximation available here.
const fs = require('fs');
const { mean, q } = require('./lib/stats');
const { load, dataFile } = require('./lib/data');
const { series, walkForward, fit, nextBands } = require('./lib/model');

function build(rows) {
  const S = series(rows);
  const n = S.n;

  // One shared walk-forward pass (src/lib/model.js).
  const { sessions, residuals } = walkForward(rows, { series: S });
  const out = sessions.map((r) => ({
    date: r.date, o: r.open, ah: r.ah, al: r.al,
    hi: r.hi, lo: r.lo,
    hi10: r.hi10, hi90: r.hi90, lo10: r.lo10, lo90: r.lo90,
    ar: r.ar,
  }));

  // final fit on all data for the next session
  const weights = fit(S, 60, n);
  const c = rows[n - 1].close;
  const next = nextBands(S, weights, residuals, c);
  const band = (p) => (p === 0.1 ? [next.hi10, next.lo10] : p === 0.5 ? [next.hi50, next.lo50] : [next.hi90, next.lo90]);
  return { out, last: rows[n - 1], band, n, years: (new Date(rows[n - 1].date) - new Date(rows[0].date)) / (365.25 * 864e5) };
}

const rows = [];
for (const [name, file] of [['NQ', 'nq_futures_daily.csv'], ['ES', 'es_futures_daily.csv']]) {
  const r = build(load(file));
  const n = r.out.length;
  const maeH = mean(r.out.map((x) => Math.abs(x.hi - x.ah)));
  const medH = q(r.out.map((x) => Math.abs(x.hi - x.ah) / x.o), 0.5);
  const medL = q(r.out.map((x) => Math.abs(x.lo - x.al) / x.o), 0.5);
  const covH = r.out.filter((x) => x.ah >= x.hi10 && x.ah <= x.hi90).length / n;
  const covL = r.out.filter((x) => x.al >= x.lo10 && x.al <= x.lo90).length / n;

  console.log(`\n${name}  (${r.n} sessions, ${r.years.toFixed(1)}y, OOS ${n})`);
  console.log(`  median error  high ${(medH * 100).toFixed(2)}%   low ${(medL * 100).toFixed(2)}%   MAE_high ${maeH.toFixed(0)} pts`);
  console.log(`  80% band coverage  high ${(covH * 100).toFixed(1)}%   low ${(covL * 100).toFixed(1)}%`);
  const [h10, l10] = r.band(0.1), [h50, l50] = r.band(0.5), [h90, l90] = r.band(0.9);
  console.log(`  next session (anchor ${r.last.date} close ${r.last.close}):`);
  console.log(`    high 80% band ${h10.toFixed(0)} .. ${h90.toFixed(0)}   median ${h50.toFixed(0)}`);
  console.log(`    low  80% band ${l10.toFixed(0)} .. ${l90.toFixed(0)}   median ${l50.toFixed(0)}`);
  console.log(`    median range ${(h50 - l50).toFixed(0)} pts (${((h50 - l50) / r.last.close * 100).toFixed(2)}%)`);
  rows.push([name, r.last.date, r.last.close.toFixed(2), h10.toFixed(2), h50.toFixed(2), h90.toFixed(2), l10.toFixed(2), l50.toFixed(2), l90.toFixed(2), (covH * 100).toFixed(1), (covL * 100).toFixed(1)].join(','));
}

fs.writeFileSync(dataFile('nq_es_forecast.csv'), 'asset,as_of,last_close,high_p10,high_p50,high_p90,low_p10,low_p50,low_p90,oos_cov_high,oos_cov_low\n' + rows.join('\n') + '\n', 'utf8');
console.log('\nwrote nq_es_forecast.csv');
