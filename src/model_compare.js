// Does 24 years of history actually improve accuracy? And do NQ/ES need their own data?
// Runs the identical walk-forward range model under different training histories and assets.
const { mean, q } = require('./lib/stats');
const { load } = require('./lib/data');
const { CONFIG, walkForward } = require('./lib/model');

function run(rows, opts) {
  // The training start and the eval start are the only knobs this experiment needs.
  const trainStart = opts.trainFromDate ? rows.findIndex((r) => r.date >= opts.trainFromDate) : 60;
  const base = Math.max(trainStart, 60);
  const start = Math.max(CONFIG.WARMUP, base + 60);
  return walkForward(rows, { start, trainStart: base, evalFrom: opts.evalFromDate }).sessions;
}

function score(label, out) {
  const n = out.length;
  const maeH = mean(out.map((r) => Math.abs(r.hi - r.ah)));
  const maeL = mean(out.map((r) => Math.abs(r.lo - r.al)));
  const medH = q(out.map((r) => Math.abs(r.hi - r.ah) / r.o), 0.5);
  const medL = q(out.map((r) => Math.abs(r.lo - r.al) / r.o), 0.5);
  const covH = out.filter((r) => r.ah >= r.hi10 && r.ah <= r.hi90).length / n;
  const covL = out.filter((r) => r.al >= r.lo10 && r.al <= r.lo90).length / n;
  const corr = (() => { const a = out.map((r) => (r.hi - r.lo) / r.o), b = out.map((r) => r.ar); const ma = mean(a), mb = mean(b); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { const dx = a[i] - ma, dy = b[i] - mb; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; } return sxy / Math.sqrt(sxx * syy); })();
  console.log(`${label.padEnd(38)} n=${String(n).padStart(5)}  MAE_H ${maeH.toFixed(0).padStart(4)}  MAE_L ${maeL.toFixed(0).padStart(4)}  med% ${(medH * 100).toFixed(2)} / ${(medL * 100).toFixed(2)}  cov80 ${(covH * 100).toFixed(1)} / ${(covL * 100).toFixed(1)}  corr ${corr.toFixed(3)}`);
  return { n, maeH, maeL, medH, covH, corr };
}

const ixic = load('nasdaq_composite_IXIC_daily_2002-2026.csv');
const nq = load('nq_futures_daily.csv');
const es = load('es_futures_daily.csv');

console.log('=== A. Does the extra history help? (same test window 2016-10-18..2026-10-16) ===');
const evalFrom = '2016-10-18';
const withAll = run(ixic, { evalFromDate: evalFrom });                    // trained from 2002
const with10y = run(ixic, { evalFromDate: evalFrom, trainFromDate: '2015-01-01' }); // trained from 2015
score('IXIC, trained on 24y (from 2002)', withAll);
score('IXIC, trained on 10y (from 2015)', with10y);

console.log('\n=== B. The early era, unseen by the 10y model (2003-2016) ===');
const early = run(ixic, {}).filter((r) => r.date < evalFrom);
score('IXIC, full history incl. 2003-2016', early);

const gfc = run(ixic, {}).filter((r) => r.date >= '2007-10-01' && r.date <= '2009-06-30');
score('IXIC during the GFC', gfc);

console.log('\n=== C. On the actual instruments (own data, own sessions) ===');
score('NQ futures (Nasdaq-100, from 2018-04)', run(nq, {}));
score('ES futures (S&P 500, from 2016-10)', run(es, {}));

console.log('\n=== D. How close are the instruments? (daily close-close returns) ===');
const ret = (rows) => { const m = new Map(); for (let i = 1; i < rows.length; i++) m.set(rows[i].date, Math.log(rows[i].close / rows[i - 1].close)); return m; };
const rn = ret(nq), re = ret(es), ri = ret(ixic);
const pair = (a, b) => { const ks = [...a.keys()].filter((k) => b.has(k)); const x = ks.map((k) => a.get(k)), y = ks.map((k) => b.get(k)); const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < x.length; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; } return [ks.length, sxy / Math.sqrt(sxx * syy)]; };
let [c1, k1] = pair(rn, ri); console.log(`NQ vs IXIC  corr ${k1.toFixed(3)}  (${c1} common days)`);
let [c2, k2] = pair(re, rn); console.log(`ES vs NQ    corr ${k2.toFixed(3)}  (${c2} common days)`);
let [c3, k3] = pair(re, ri); console.log(`ES vs IXIC  corr ${k3.toFixed(3)}  (${c3} common days)`);

