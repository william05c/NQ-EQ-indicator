// OPTION C - autonomous paper trader, no GUI.
//
// Reads live NQ prices from a public endpoint, applies ONE pre-registered rule
// mechanically, and records simulated fills. It never touches TradingView.
//
// WHY IT IS BUILT THIS WAY
//   Every run replays the session from the 18:00 ET open using the 5-minute bars
//   the feed already has. That makes it idempotent: running it once a minute or
//   once after the close produces the SAME trade list. There is no dependency on
//   the script being alive at the moment the band is touched, which is what makes
//   a real-time poller fragile.
//
// THE RULE (fixed, pre-registered in docs/backtesting/paper-trading.md)
//   window    entries only 09:30-11:30 ET
//   entry     first band touch inside the window, filled at the band level
//             (bar open if the session gapped through it)
//   side      fade: sell the upper band, buy the lower band
//   target    0.8 * H in favour,  H = (upper - lower)/2
//   stop      1.0 * H against
//   same bar  stop assumed first
//   time stop flat at the 11:30 ET bar
//   costs     2 bp round trip, $10,000 notional per trade, no leverage
//
//   node src/paper_trader.js            # update today's session
//   node src/paper_trader.js --status   # just print the current readout
const fs = require('fs');
const path = require('path');
const https = require('https');

const EPS = 1e-4, WARMUP = 300, MIN_RESID = 60, REFIT = 21, RW = 500;
const STAKE = 10000, COST = 0.0002;
const TARGET_F = 0.8, STOP_G = 1.0;
const W_LO = 930, W_HI = 1050;                 // 09:30-11:30 ET, minutes after 18:00
const PAPER = path.join(__dirname, '..', 'paper');

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };

function ols(X, y) {
  const k = X[0].length;
  const A = Array.from({ length: k }, () => new Array(k).fill(0));
  const b = new Array(k).fill(0);
  for (let i = 0; i < X.length; i++) for (let j = 0; j < k; j++) { b[j] += X[i][j] * y[i]; for (let l = 0; l < k; l++) A[j][l] += X[i][j] * X[i][l]; }
  for (let i = 0; i < k; i++) A[i][i] += 1e-8;
  for (let i = 0; i < k; i++) {
    let p = i;
    for (let j = i + 1; j < k; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    const d = A[i][i] || 1e-12;
    for (let j = i; j < k; j++) A[i][j] /= d; b[i] /= d;
    for (let r = 0; r < k; r++) { if (r === i) continue; const f = A[r][i]; for (let j = i; j < k; j++) A[r][j] -= f * A[i][j]; b[r] -= f * b[i]; }
  }
  return b;
}
const dot = (w, x) => w.reduce((s, wi, i) => s + wi * x[i], 0);

function get(url) {
  return new Promise((res, rej) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (r) => {
      let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res(d));
    }).on('error', rej);
  });
}
const ET = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
function etParts(epochSec) {
  const p = Object.fromEntries(ET.formatToParts(new Date(epochSec * 1000)).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  const y = +p.year, mo = +p.month, d = +p.day, hh = +p.hour % 24, mi = +p.minute;
  return { y, mo, d, hh, mi, key: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, mins: hh * 60 + mi };
}

async function fetchChart(range, interval) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/NQ%3DF?range=${range}&interval=${interval}`;
  const j = JSON.parse(await get(url));
  const r = j.chart.result[0];
  const ts = r.timestamp || [];
  const qq = r.indicators.quote[0];
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    if (qq.close[i] == null || qq.open[i] == null) continue;
    bars.push({ t: ts[i], o: +qq.open[i], h: +qq.high[i], l: +qq.low[i], c: +qq.close[i] });
  }
  return bars;
}

(async () => {
  // ---------- daily model ----------
  const daily = await fetchChart('5y', '1d');
  const n = daily.length;
  const rr = daily.map((r) => (r.h - r.l) / r.c);
  const lr = daily.map((r, i) => (i ? Math.log(r.c / daily[i - 1].c) : 0));
  const trail = (arr, t, w) => { const a = arr.slice(Math.max(0, t - w), t); return a.length ? mean(a) : 0; };
  const feats = (t) => [1, Math.log(trail(rr, t, 5) + EPS), Math.log(trail(rr, t, 20) + EPS), Math.log(trail(rr, t, 60) + EPS), Math.log(sd(lr.slice(Math.max(0, t - 20), t)) + EPS)];
  const u = daily.map((r) => Math.max(EPS, (r.h - r.o) / r.o));
  const d = daily.map((r) => Math.max(EPS, (r.o - r.l) / r.o));
  const yU = u.map(Math.log), yD = d.map(Math.log);
  let wU = null, wD = null, lastFit = -1;
  const resU = [], resD = [];
  let band = null;
  for (let t = WARMUP; t < n; t++) {
    if (lastFit < 0 || t - lastFit >= REFIT) {
      const X = [], a = [], b = [];
      for (let i = 60; i < t; i++) { X.push(feats(i)); a.push(yU[i]); b.push(yD[i]); }
      if (X.length > 60) { wU = ols(X, a); wD = ols(X, b); lastFit = t; }
    }
    if (!wU) continue;
    const x = feats(t);
    const muU = dot(wU, x), muD = dot(wD, x);
    if (resU.length >= MIN_RESID && t === n - 1) {
      const cap = (v) => Math.min(v, 0.69);
      const o = daily[t].o;
      band = {
        open: o,
        h90: o * (1 + Math.exp(cap(muU + q(resU, 0.9)))),
        l10: o * (1 - Math.exp(cap(muD + q(resD, 0.9)))),
      };
    }
    resU.push(yU[t] - muU); resD.push(yD[t] - muD);
    if (resU.length > RW) { resU.shift(); resD.shift(); }
  }
  if (!band) { console.log('not enough daily history to form a band'); process.exit(1); }

  // ---------- intraday ----------
  const intra = await fetchChart('5d', '5m');
  const now = etParts(intra[intra.length - 1].t);
  // the trading session that is live now: closes on `now.key` if before 18:00, else tomorrow
  const sessionCloseKey = now.mins >= 18 * 60
    ? new Date(Date.UTC(now.y, now.mo - 1, now.d + 1)).toISOString().slice(0, 10)
    : now.key;
  const todayBars = intra.filter((b) => {
    const p = etParts(b.t);
    const closeKey = p.mins >= 18 * 60
      ? new Date(Date.UTC(p.y, p.mo - 1, p.d + 1)).toISOString().slice(0, 10)
      : p.key;
    return closeKey === sessionCloseKey;
  }).map((b) => {
    const p = etParts(b.t);
    const el = p.mins >= 18 * 60 ? p.mins - 1080 : p.mins + 360;
    return { ...b, el, hhmm: `${String(p.hh).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}` };
  }).sort((a, b) => a.el - b.el);

  if (!todayBars.length) { console.log('no intraday bars for the current session yet'); process.exit(0); }

  // the daily bar anchoring the band must be the one for this session
  const dailyKey = etParts(daily[daily.length - 1].t).key;
  if (dailyKey !== sessionCloseKey) {
    console.log(`WARNING: latest daily bar is ${dailyKey} but the live session closes ${sessionCloseKey}. Band may be one day stale.`);
  }

  const H = (band.h90 - band.l10) / 2;
  let runHigh = -Infinity, runLow = Infinity;
  for (const b of todayBars) { runHigh = Math.max(runHigh, b.h); runLow = Math.min(runLow, b.l); }
  const last = todayBars[todayBars.length - 1];
  const price = last.c;
  const elapsed = last.el;

  // ---------- replay the rule ----------
  let pos = null;
  const fills = [];
  for (let i = 0; i < todayBars.length; i++) {
    const b = todayBars[i];
    if (!pos) {
      if (b.el < W_LO || b.el >= W_HI) continue;
      const hitHi = b.h >= band.h90, hitLo = b.l <= band.l10;
      if (!hitHi && !hitLo) continue;
      if (hitHi && hitLo) continue;                       // ambiguous inside one bar
      const side = hitHi ? 'short' : 'long';
      const entry = hitHi ? Math.max(b.o, band.h90) : Math.min(b.o, band.l10);
      pos = { side, entry, at: b.el, atHHMM: b.hhmm, idx: i };
      continue;
    }
    // manage the open position
    const long = pos.side === 'long';
    const tgt = long ? pos.entry + TARGET_F * H : pos.entry - TARGET_F * H;
    const stp = long ? pos.entry - STOP_G * H : pos.entry + STOP_G * H;
    const hitT = long ? b.h >= tgt : b.l <= tgt;
    const hitS = long ? b.l <= stp : b.h >= stp;
    let exit = null, why = null;
    if (hitT && hitS) { exit = stp; why = 'stop'; }
    else if (hitS) { exit = stp; why = 'stop'; }
    else if (hitT) { exit = tgt; why = 'target'; }
    else if (b.el >= W_HI - 5) { exit = b.c; why = 'time'; }   // 11:25 bar close ~ 11:30
    if (exit !== null) {
      const gross = (long ? 1 : -1) * (exit - pos.entry) / pos.entry;
      const net = gross - COST;
      fills.push({
        session: sessionCloseKey, side: pos.side,
        entryTime: pos.atHHMM, entryPrice: +pos.entry.toFixed(2),
        exitTime: b.hhmm, exitPrice: +exit.toFixed(2), why,
        pnlPct: +(net * 100).toFixed(4), pnlUsd: +(net * STAKE).toFixed(2),
        bandHigh: +band.h90.toFixed(2), bandLow: +band.l10.toFixed(2), H: +H.toFixed(2),
      });
      pos = null;
    }
  }

  // ---------- readout ----------
  const distHi = band.h90 - price, distLo = price - band.l10;
  const inWindow = elapsed >= W_LO && elapsed < W_HI;
  const verdict = pos ? `IN POSITION (${pos.side} @ ${pos.entry.toFixed(2)})`
    : !inWindow ? (elapsed < W_LO ? 'BEFORE WINDOW' : 'WINDOW CLOSED')
      : Math.abs(distHi) < H * 0.15 ? 'FADE HIGH - at the upper band'
        : Math.abs(distLo) < H * 0.15 ? 'FADE LOW - at the lower band'
          : 'NO TRADE - mid band, no edge';

  console.log(`\n=== PAPER TRADER  ${new Date().toISOString()} ===`);
  console.log(`session closes   ${sessionCloseKey}`);
  console.log(`live price       ${price.toFixed(2)}   at ${last.hhmm} ET (elapsed ${elapsed} min)`);
  console.log(`band             ${band.l10.toFixed(2)}  ..  ${band.h90.toFixed(2)}   (H = ${H.toFixed(2)})`);
  console.log(`session so far   high ${runHigh.toFixed(2)}   low ${runLow.toFixed(2)}`);
  console.log(`distance         ${distHi.toFixed(0)} to upper, ${distLo.toFixed(0)} to lower`);
  console.log(`verdict          ${verdict}`);
  console.log(`bars replayed    ${todayBars.length} (5-minute, current session)`);
  console.log(`fills today      ${fills.length}`);
  for (const f of fills) console.log(`  ${f.side.toUpperCase()} ${f.entryTime} @ ${f.entryPrice} -> ${f.exitTime} @ ${f.exitPrice} (${f.why})  $${f.pnlUsd}`);

  // ---------- persist ----------
  fs.mkdirSync(PAPER, { recursive: true });
  const tradesFile = path.join(PAPER, 'trades.csv');
  const header = 'session,side,entryTime,entryPrice,exitTime,exitPrice,why,pnlPct,pnlUsd,bandHigh,bandLow,H';
  const existing = fs.existsSync(tradesFile) ? fs.readFileSync(tradesFile, 'utf8').trim().split(/\r?\n/) : [header];
  const seen = new Set(existing.slice(1).map((l) => l.split(',').slice(0, 3).join('|')));
  let added = 0;
  for (const f of fills) {
    const key = `${f.session}|${f.side}|${f.entryTime}`;
    if (seen.has(key)) continue;
    existing.push([f.session, f.side, f.entryTime, f.entryPrice, f.exitTime, f.exitPrice, f.why, f.pnlPct, f.pnlUsd, f.bandHigh, f.bandLow, f.H].join(','));
    seen.add(key); added++;
  }
  fs.writeFileSync(tradesFile, existing.join('\n') + '\n');
  fs.writeFileSync(path.join(PAPER, 'last_readout.json'), JSON.stringify({
    at: new Date().toISOString(), session: sessionCloseKey, price, elapsed, band, H,
    runHigh, runLow, verdict, fillsToday: fills, newTradesLogged: added,
  }, null, 2));
  console.log(`\nlogged ${added} new trade(s); ${existing.length - 1} total in paper/trades.csv`);
})();
