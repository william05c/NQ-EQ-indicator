#!/usr/bin/env node
// Canonical evaluation harness. Every proposed change must be scored with this script
// so numbers are comparable across contributors.
//
//   node src/benchmark.js                          # default: Nasdaq Composite 24y
//   node src/benchmark.js --data nq_futures_daily.csv
//   node src/benchmark.js --data es_futures_daily.csv --from 2018-01-01
//   node src/benchmark.js --json                   # machine-readable, for CI or diffing
//
// The model lives in src/lib/model.js — change it there, not here. This file is
// the canonical scorecard: it adds the naive and EWMA baselines, the calm/wild
// split and the acceptance thresholds.
const { mean, q, sd } = require('./lib/stats');
const { load } = require('./lib/data');
const { CONFIG, series, walkForward } = require('./lib/model');

const argv = process.argv.slice(2);
const arg = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const asJson = argv.includes('--json');
const dataFile = arg('data', 'nasdaq_composite_IXIC_daily_2002-2026.csv');
const fromDate = arg('from', '2016-10-18');

const rows = load(dataFile);
const S = series(rows);
const { u, d, lr } = S;
const n = S.n;

// EWMA volatility benchmark (RiskMetrics, lambda 0.94), causal: sigma_t uses
// returns through t-1 only.
const lam = 0.94;
const varEwma = new Array(n).fill(0);
let v = sd(lr.slice(1, 61)) ** 2;
for (let t = 61; t < n; t++) { varEwma[t] = v; v = lam * v + (1 - lam) * lr[t] ** 2; }
const sig = (t) => Math.sqrt(Math.max(varEwma[t], 1e-12));

// One walk-forward pass, then the baseline multipliers on top of it.
const out = walkForward(rows, { series: S, evalFrom: fromDate }).sessions.map((r) => {
  const t = r.i;
  let ku = 0, kd = 0, c = 0;
  for (let i = CONFIG.WARMUP; i < t; i++) {
    const si = sig(i);
    if (si > 0) { ku += u[i] / si; kd += d[i] / si; c++; }
  }
  ku = c ? ku / c : 1;
  kd = c ? kd / c : 1;
  return {
    date: r.date, o: r.open, ah: r.ah, al: r.al,
    hi: r.hi, lo: r.lo,
    hi10: r.hi10, hi90: r.hi90, lo10: r.lo10, lo90: r.lo90,
    ar: r.ar, naiveH: r.naiveH, naiveL: r.naiveL,
    ewmaH: r.open * (1 + ku * sig(t)), ewmaL: r.open * (1 - kd * sig(t)),
  };
});

// ---- metrics ---------------------------------------------------------------
const m = out.length;
const maeH = mean(out.map((r) => Math.abs(r.hi - r.ah)));
const maeL = mean(out.map((r) => Math.abs(r.lo - r.al)));
const maeHn = mean(out.map((r) => Math.abs(r.naiveH - r.ah)));
const maeLn = mean(out.map((r) => Math.abs(r.naiveL - r.al)));
const maeHe = mean(out.map((r) => Math.abs(r.ewmaH - r.ah)));
const maeLe = mean(out.map((r) => Math.abs(r.ewmaL - r.al)));
const medH = q(out.map((r) => Math.abs(r.hi - r.ah) / r.o), 0.5);
const medL = q(out.map((r) => Math.abs(r.lo - r.al) / r.o), 0.5);
const covH = out.filter((r) => r.ah >= r.hi10 && r.ah <= r.hi90).length / m;
const covL = out.filter((r) => r.al >= r.lo10 && r.al <= r.lo90).length / m;
const covB = out.filter((r) => r.ah >= r.hi10 && r.ah <= r.hi90 && r.al >= r.lo10 && r.al <= r.lo90).length / m;
const corr = (() => { const a = out.map((r) => (r.hi - r.lo) / r.o), b = out.map((r) => r.ar); const ma = mean(a), mb = mean(b); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < m; i++) { const dx = a[i] - ma, dy = b[i] - mb; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; } return sxy / Math.sqrt(sxx * syy); })();

const sorted = [...out].sort((a, b) => a.ar - b.ar);
const third = Math.floor(m / 3);
const calm = sorted.slice(0, third), wild = sorted.slice(-third);
const covOf = (set) => set.filter((r) => r.ah >= r.hi10 && r.ah <= r.hi90).length / set.length;

const result = {
  data: dataFile,
  window: `${out[0].date}..${out[m - 1].date}`,
  sessions: m,
  mae_high: +maeH.toFixed(2),
  mae_low: +maeL.toFixed(2),
  median_pct_high: +(medH * 100).toFixed(3),
  median_pct_low: +(medL * 100).toFixed(3),
  coverage_high_80: +(covH * 100).toFixed(1),
  coverage_low_80: +(covL * 100).toFixed(1),
  coverage_both_80: +(covB * 100).toFixed(1),
  corr_range: +corr.toFixed(3),
  vs_naive_high_pct: +((1 - maeH / maeHn) * 100).toFixed(1),
  vs_naive_low_pct: +((1 - maeL / maeLn) * 100).toFixed(1),
  vs_ewma_high_pct: +((1 - maeH / maeHe) * 100).toFixed(1),
  vs_ewma_low_pct: +((1 - maeL / maeLe) * 100).toFixed(1),
  coverage_calm_third: +(covOf(calm) * 100).toFixed(1),
  coverage_wild_third: +(covOf(wild) * 100).toFixed(1),
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`data            : ${result.data}`);
  console.log(`window          : ${result.window}  (${result.sessions} out-of-sample sessions)`);
  console.log('');
  console.log(`MAE high / low  : ${result.mae_high} / ${result.mae_low}`);
  console.log(`median error    : ${result.median_pct_high}% / ${result.median_pct_low}%`);
  console.log(`80% coverage    : high ${result.coverage_high_80}%  low ${result.coverage_low_80}%  both ${result.coverage_both_80}%`);
  console.log(`range corr      : ${result.corr_range}`);
  console.log('');
  console.log(`vs naive        : ${result.vs_naive_high_pct}% / ${result.vs_naive_low_pct}% better`);
  console.log(`vs EWMA         : ${result.vs_ewma_high_pct}% / ${result.vs_ewma_low_pct}% better`);
  console.log('');
  console.log(`coverage, calm third : ${result.coverage_calm_third}%   (over-wide bands here)`);
  console.log(`coverage, wild third : ${result.coverage_wild_third}%   (under-wide bands here)`);
  console.log('');
  console.log('Acceptance bar (CONTRIBUTING.md): beat MAE by >=2%, keep both coverages within');
  console.log('78-84%, and do not make the calm/wild split worse than 91/68.');
}
