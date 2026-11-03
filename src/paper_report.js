// Metrics for the paper-trading log. Same numbers as the backtest so the two are
// directly comparable: win rate, expectancy, t-stat, drawdown, bootstrap CI.
//
//   node src/paper_report.js
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'paper', 'trades.csv');
if (!fs.existsSync(file)) { console.log('no paper trades yet - run src/paper_trader.js first'); process.exit(0); }
const rows = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1).filter(Boolean)
  .map((l) => { const c = l.split(','); return { session: c[0], side: c[1], entryTime: c[2], entryPrice: +c[3], exitTime: c[4], exitPrice: +c[5], why: c[6], pnl: +c[8] }; });
if (!rows.length) { console.log('no paper trades yet'); process.exit(0); }

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const qq = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };

const r = rows.map((x) => x.pnl);
const wins = r.filter((x) => x > 0), losses = r.filter((x) => x <= 0);
let cum = 0, peak = 0, dd = 0;
const curve = r.map((x) => (cum += x, peak = Math.max(peak, cum), dd = Math.min(dd, cum - peak), cum));

function bootstrap(xs, iters = 10000) {
  const out = [];
  for (let i = 0; i < iters; i++) { let s = 0; for (let k = 0; k < xs.length; k++) s += xs[Math.floor(Math.random() * xs.length)]; out.push(s / xs.length); }
  out.sort((a, b) => a - b);
  return { lo: qq(out, 0.025), hi: qq(out, 0.975) };
}

console.log(`\n=== PAPER TRADING RESULTS (option C, no GUI) ===`);
console.log(`trades        ${rows.length}   first ${rows[0].session}   last ${rows[rows.length - 1].session}`);
console.log(`win rate      ${(wins.length / rows.length * 100).toFixed(1)}%   (${wins.length}W / ${losses.length}L)`);
console.log(`expectancy    $${mean(r).toFixed(2)} per trade`);
console.log(`total P&L     $${r.reduce((a, b) => a + b, 0).toFixed(2)} on $10,000 per trade`);
console.log(`avg win/loss  $${(wins.length ? mean(wins) : 0).toFixed(0)} / $${(losses.length ? mean(losses) : 0).toFixed(0)}`);
console.log(`max drawdown  $${dd.toFixed(0)}`);
console.log(`t-stat        ${rows.length > 2 && sd(r) > 0 ? (mean(r) / (sd(r) / Math.sqrt(rows.length))).toFixed(2) : 'n/a'}   (need |t| > 2)`);
console.log(`exits         target ${rows.filter((x) => x.why === 'target').length}  stop ${rows.filter((x) => x.why === 'stop').length}  time ${rows.filter((x) => x.why === 'time').length}`);
if (rows.length >= 10) {
  const ci = bootstrap(r);
  console.log(`expectancy 95% CI  [$${ci.lo.toFixed(2)}, $${ci.hi.toFixed(2)}]  ${ci.lo > 0 ? 'EXCLUDES ZERO' : 'includes zero'}`);
}
console.log(`\nequity curve  ${curve.map((v) => v.toFixed(0)).join(' -> ')}`);
console.log(`\nreality check: the backtest on 3 years produced 44 trades in this window with`);
console.log(`an expectancy whose 95% CI included zero. ${rows.length} paper trades cannot confirm or`);
console.log(`refute it. This log is an audit trail, not evidence.`);
