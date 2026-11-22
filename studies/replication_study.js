// CROSS-INSTRUMENT REPLICATION
//
// The binding constraint on every result in this repo is sample size: 44 trades in
// the first-two-hour window over three years, with two trades carrying 94% of the
// profit. The cheapest way to get more INDEPENDENT-ish observations is more
// instruments, not more parameters.
//
// This runs the identical pre-registered rule on NQ, ES, YM and RTY:
//   entry   first band touch 09:30-11:30 ET, filled at the band
//   side    fade (sell upper band / buy lower band)
//   target  0.8 * H, stop 1.0 * H, time stop 11:30 ET
//   costs   2 bp, $10,000 per trade, no leverage
//
// Data: Yahoo 5-minute, 60 rolling days, archived by src/archive_intraday.js.
// Each symbol's band is fitted on that symbol's OWN daily series, so there is no
// cross-series alignment problem.
//
//   node src/replication_study.js
const fs = require('fs');
const path = require('path');
const { mean, sd, q, ols, dot, trail } = require('../src/lib/stats');

const EPS = 1e-4, WARMUP = 300, MIN_RESID = 60, REFIT = 21, RW = 500;
const STAKE = 10000, COST = 0.0002;
const TARGET_F = 0.8, STOP_G = 1.0;
const W_LO = 930, W_HI = 1050;
const DIR = path.join(__dirname, '..', 'data', 'intraday');
const SYMBOLS = ['NQF', 'ESF', 'YMF', 'RTYF'];

function bandSeries(dailyFile) {
  const rows = fs.readFileSync(dailyFile, 'utf8').trim().split(/\r?\n/).slice(1).filter(Boolean)
    .map((l) => { const c = l.split(','); return { date: c[0], o: +c[1], h: +c[2], l: +c[3], c: +c[4] }; });
  const n = rows.length;
  const rr = rows.map((r) => (r.h - r.l) / r.c);
  const lr = rows.map((r, i) => (i ? Math.log(r.c / rows[i - 1].c) : 0));
  const feats = (t) => [1, Math.log(trail(rr, t, 5) + EPS), Math.log(trail(rr, t, 20) + EPS), Math.log(trail(rr, t, 60) + EPS), Math.log(sd(lr.slice(Math.max(0, t - 20), t)) + EPS)];
  const u = rows.map((r) => Math.max(EPS, (r.h - r.o) / r.o));
  const d = rows.map((r) => Math.max(EPS, (r.o - r.l) / r.o));
  const yU = u.map(Math.log), yD = d.map(Math.log);
  let wU = null, wD = null, lastFit = -1;
  const resU = [], resD = [];
  const out = new Map();
  for (let t = WARMUP; t < n; t++) {
    if (lastFit < 0 || t - lastFit >= REFIT) {
      const X = [], a = [], b = [];
      for (let i = 60; i < t; i++) { X.push(feats(i)); a.push(yU[i]); b.push(yD[i]); }
      if (X.length > 60) { wU = ols(X, a); wD = ols(X, b); lastFit = t; }
    }
    if (!wU) continue;
    const x = feats(t);
    const muU = dot(wU, x), muD = dot(wD, x);
    if (resU.length >= MIN_RESID) {
      const cap = (v) => Math.min(v, 0.69);
      out.set(rows[t].date, {
        o: rows[t].o,
        h90: rows[t].o * (1 + Math.exp(cap(muU + q(resU, 0.9)))),
        l10: rows[t].o * (1 - Math.exp(cap(muD + q(resD, 0.9)))),
      });
    }
    resU.push(yU[t] - muU); resD.push(yD[t] - muD);
    if (resU.length > RW) { resU.shift(); resD.shift(); }
  }
  return { rows, out };
}

// Dates whose 5-minute range does not nest inside the daily bar are contract
// splices, not price action: the seam books the roll spread as a return.
function splicedDates() {
  const f = path.join(DIR, 'quality.json');
  const out = new Map();
  if (!fs.existsSync(f)) return out;
  try {
    const q = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const s of q.quality || []) out.set(s.sym, new Set((s.bad || []).map((b) => b.date)));
  } catch (e) { /* absent or corrupt: no exclusions */ }
  return out;
}

const SPLICED = splicedDates();

function runSymbol(sym) {
  const bf = path.join(DIR, `${sym}_1d.csv`);
  const tf = path.join(DIR, `${sym}_5m.csv`);
  if (!fs.existsSync(bf) || !fs.existsSync(tf)) return null;
  const skip = SPLICED.get(sym) || new Set();
  let skippedSplice = 0;                                // per symbol, not shared
  const { out: bands } = bandSeries(bf);
  const bars = fs.readFileSync(tf, 'utf8').trim().split(/\r?\n/).slice(1).filter(Boolean)
    .map((l) => {
      const c = l.split(',');
      const mins = +c[2];                       // minutes of day, 0-1439
      const el = mins >= 1080 ? mins - 1080 : mins + 360;   // elapsed since the 18:00 open
      return { date: c[1], mins, el, o: +c[3], h: +c[4], l: +c[5], c: +c[6] };
    });

  const byDate = new Map();
  for (const b of bars) {
    // the trading date is the day the session CLOSES
    const [Y, M, D] = b.date.split('-').map(Number);
    const closeKey = b.mins >= 1080 ? new Date(Date.UTC(Y, M - 1, D + 1)).toISOString().slice(0, 10) : b.date;
    if (!byDate.has(closeKey)) byDate.set(closeKey, []);
    byDate.get(closeKey).push(b);
  }

  const trades = [];
  let touches = 0, sessions = 0;
  for (const [date, raw] of byDate) {
    if (skip.has(date)) { skippedSplice++; continue; }
    const band = bands.get(date);
    if (!band || !(band.h90 > band.l10)) continue;
    const s = raw.slice().sort((a, b) => a.el - b.el);
    if (s.length < 60) continue;                       // need a real session, not a fragment
    sessions++;
    const H = (band.h90 - band.l10) / 2;
    let pos = null;
    for (const b of s) {
      if (!pos) {
        if (b.el < W_LO || b.el >= W_HI) continue;
        const hitHi = b.h >= band.h90, hitLo = b.l <= band.l10;
        if (!hitHi && !hitLo) continue;
        if (hitHi && hitLo) continue;
        touches++;
        const side = hitHi ? 'short' : 'long';
        pos = { side, entry: hitHi ? Math.max(b.o, band.h90) : Math.min(b.o, band.l10) };
        continue;
      }
      const long = pos.side === 'long';
      const tgt = long ? pos.entry + TARGET_F * H : pos.entry - TARGET_F * H;
      const stp = long ? pos.entry - STOP_G * H : pos.entry + STOP_G * H;
      const hitT = long ? b.h >= tgt : b.l <= tgt;
      const hitS = long ? b.l <= stp : b.h >= stp;
      let exit = null, why = null;
      if (hitT && hitS) { exit = stp; why = 'stop'; }
      else if (hitS) { exit = stp; why = 'stop'; }
      else if (hitT) { exit = tgt; why = 'target'; }
      else if (b.el >= W_HI - 5) { exit = b.c; why = 'time'; }
      if (exit !== null) {
        const net = (long ? 1 : -1) * (exit - pos.entry) / pos.entry - COST;
        trades.push({ date, side: pos.side, why, pnl: +(net * STAKE).toFixed(2) });
        pos = null;
      }
    }
  }
  return { sym, sessions, touches, trades, skippedSplice };
}


const results = [];
for (const sym of SYMBOLS) {
  const r = runSymbol(sym);
  if (!r) { console.log(`${sym}: missing archive files`); continue; }
  const p = r.trades.map((t) => t.pnl);
  results.push({
    symbol: sym, sessions: r.sessions, entries: r.trades.length,
    winRate: p.length ? p.filter((x) => x > 0).length / p.length * 100 : null,
    expectancy: p.length ? mean(p) : null,
    total: p.length ? p.reduce((a, b) => a + b, 0) : null,
    tstat: p.length > 2 && sd(p) > 0 ? mean(p) / (sd(p) / Math.sqrt(p.length)) : null,
    trades: r.trades,
    skippedSplice: r.skippedSplice || 0,
  });
}

console.log('\n=== CROSS-INSTRUMENT REPLICATION ===');
console.log('rule: first-2h fade, 0.8H target / 1.0H stop, 11:30 time stop, 2bp, $10k\n');
console.log('symbol   sessions  entries  win%   expectancy   total     t');
for (const r of results) {
  console.log(`${r.symbol.padEnd(8)} ${String(r.sessions).padStart(8)}  ${String(r.entries).padStart(7)}  ${r.winRate === null ? '  n/a' : r.winRate.toFixed(1).padStart(5)}  ${r.expectancy === null ? '       n/a' : ('$' + r.expectancy.toFixed(2)).padStart(11)}  ${r.total === null ? '    n/a' : ('$' + r.total.toFixed(0)).padStart(7)}  ${r.tstat === null ? '  n/a' : r.tstat.toFixed(2).padStart(5)}`);
}
const all = results.flatMap((r) => r.trades.map((t) => t.pnl));
if (all.length) {
  console.log(`\npooled: ${all.length} trades, expectancy $${mean(all).toFixed(2)}, t = ${sd(all) > 0 ? (mean(all) / (sd(all) / Math.sqrt(all.length))).toFixed(2) : 'n/a'}`);
  const pos = results.filter((r) => r.expectancy > 0).length;
  console.log(`sign agreement across instruments: ${pos} of ${results.length} positive`);
}
console.log(`\nspliced session-dates excluded (contract rolls): ${results.reduce((a, r) => a + (r.skippedSplice || 0), 0)}`);
console.log(`\nWARNING ON SAMPLE SIZE: Yahoo serves 60 rolling days. Even four instruments`);
console.log(`gives only ~${all.length} entries. This is a pipeline smoke test, not evidence.`);
console.log(`Leave src/archive_intraday.js running daily; after ~6 months this becomes a`);
console.log(`12-month multi-instrument dataset that no free source currently offers.`);

fs.mkdirSync(path.join(__dirname, '..', 'reports'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'reports', 'replication_results.json'), JSON.stringify({
  generated: new Date().toISOString(),
  rule: { target: TARGET_F, stop: STOP_G, window: '09:30-11:30 ET', timeStop: '11:30 ET', costBp: COST * 10000, stake: STAKE },
  dataNote: 'Yahoo 5-minute, 60 rolling days, archived daily by src/archive_intraday.js',
  results,
}, null, 2));
console.log('\nwrote reports/replication_results.json');
const pooled = all.length ? { n: all.length, expectancy: mean(all), total: all.reduce((x, y) => x + y, 0), t: all.length > 2 && sd(all) > 0 ? mean(all) / (sd(all) / Math.sqrt(all.length)) : 0 } : null;
const docOk = renderDocBlock(results, pooled);
if (docOk) console.log('rewrote the results block in docs/backtesting/replication.md');
else { console.error('DOC NOT REWRITTEN - the results block is now stale'); process.exitCode = 1; }

// Rewrite the results block in docs/backtesting/replication.md from the numbers
// just computed, so the document cannot contradict the committed JSON.
function renderDocBlock(rows, pooled) {
  const f = path.join(__dirname, '..', 'docs', 'backtesting', 'replication.md');
  if (!fs.existsSync(f)) { console.error('renderDocBlock: doc missing'); return false; }
  const md = fs.readFileSync(f, 'utf8');
  const B = '<!-- RESULTS:BEGIN -->', E = '<!-- RESULTS:END -->';
  const nB = md.split(B).length - 1, nE = md.split(E).length - 1;
  if (nB !== 1 || nE !== 1) { console.error('renderDocBlock: expected one marker pair, found BEGIN=' + nB + ' END=' + nE); return false; }
  const a = md.indexOf(B), b = md.indexOf(E);
  if (a < 0 || b <= a) { console.error('renderDocBlock: markers out of order'); return false; }
  const eol = md.includes('\r\n') ? '\r\n' : '\n';
  const money = (v) => (v === null || v === undefined ? "n/a" : (v >= 0 ? "+$" : "-$") + Math.abs(v).toFixed(2));
  const L = [];
  L.push('');
  L.push('| Symbol | Sessions | Entries | Win % | Expectancy | Total | t |');
  L.push('|---|---|---|---|---|---|---|');
  for (const r of rows) {
    L.push('| ' + r.symbol.replace('F', '') + ' | ' + r.sessions + ' | ' + r.entries + ' | ' +
      (r.winRate === null ? 'n/a' : r.winRate.toFixed(1)) + ' | ' + money(r.expectancy) + ' | ' +
      money(r.total) + ' | ' + (r.tstat === null ? 'n/a' : r.tstat.toFixed(2)) + ' |');
  }
  if (pooled) {
    L.push('| **pooled** | ' + rows.reduce((x, r) => x + r.sessions, 0) + ' | **' + pooled.n +
      '** | - | **' + money(pooled.expectancy) + '** | ' + money(pooled.total) + ' | **' + pooled.t.toFixed(2) + '** |');
  }
  L.push('');
  L.push('Sign agreement: **' + rows.filter((r) => r.expectancy > 0).length + ' of ' + rows.length + ' positive**.');
  L.push('');
  L.push('Session-dates excluded as contract splices: **' + rows.reduce((x, r) => x + (r.skippedSplice || 0), 0) + '**.');
  L.push('');
  fs.writeFileSync(f, md.slice(0, a + B.length) + L.join(eol) + md.slice(b));
  return true;
}
