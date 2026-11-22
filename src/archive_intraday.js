'use strict';

// Archive 5-minute bars for the equity-index futures complex.
//
// WHY: the binding constraint on every conclusion in this repo is sample size.
// Yahoo offers only 60 days of 5-minute history, but that window ROLLS. Snapshot
// it daily and in six months there is a free, multi-instrument, 1-year intraday
// dataset that no vendor is selling at that price.
//
// Idempotent: re-running appends only bars with timestamps not already stored.
//
//   node src/archive_intraday.js
const fs = require('fs');
const path = require('path');
const https = require('https');

const SYMBOLS = ['NQ=F', 'ES=F', 'YM=F', 'RTY=F'];
const DIR = path.join(__dirname, '..', 'data', 'intraday');
const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
});
function etOf(sec) {
  const p = Object.fromEntries(ET.formatToParts(new Date(sec * 1000)).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  return { key: `${p.year}-${p.month}-${p.day}`, mins: (+p.hour % 24) * 60 + +p.minute };
}
// network goes through the shared helper: direct first, proxy fallback. Direct
// egress on this machine is intermittent and would otherwise break the archiver.
const httpc = require('./lib/http');
const get = async (url) => (await httpc.get(url)).body;

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  const summary = [];
  for (const sym of SYMBOLS) {
    const safe = sym.replace('=', '');
    const file = path.join(DIR, `${safe}_5m.csv`);
    let existing = new Set();
    let rows = [];
    if (fs.existsSync(file)) {
      rows = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
      const body = rows.slice(1);
      existing = new Set(body.map((l) => l.split(',')[0]));
    }
    let fetched = 0, added = 0, maxTs = 0;
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=60d&interval=5m`;
      const j = JSON.parse(await get(url));
      const r = j.chart.result[0];
      const ts = r.timestamp || [];
      const q = r.indicators.quote[0];
      for (let i = 0; i < ts.length; i++) {
        if (q.close[i] == null || q.open[i] == null) continue;
        fetched++;
        if (ts[i] > maxTs) maxTs = ts[i];
        const k = String(ts[i]);
        if (existing.has(k)) continue;
        const e = etOf(ts[i]);
        rows.push([ts[i], e.key, e.mins, +q.open[i], +q.high[i], +q.low[i], +q.close[i], q.volume[i] ?? 0].join(','));
        existing.add(k);
        added++;
      }
    } catch (err) {
      console.log(`${sym}: fetch failed - ${err.message}`);
      summary.push({ sym, fetched: 0, added: 0, total: existing.size, error: err.message });
      continue;
    }
    const header = rows.length && rows[0].startsWith('ts,') ? rows[0] : 'ts,etDate,etMinutes,open,high,low,close,volume';
    const body = rows.length && rows[0].startsWith('ts,') ? rows.slice(1) : rows;
    body.sort((a, b) => +a.split(',')[0] - +b.split(',')[0]);
    fs.writeFileSync(file, [header, ...body].join('\n') + '\n');
    const days = new Set(body.map((l) => l.split(',')[1])).size;
    summary.push({ sym, fetched, added, total: body.length, days, maxTs });
    console.log(`${sym.padEnd(6)} fetched ${String(fetched).padStart(5)}  added ${String(added).padStart(4)}  total ${String(body.length).padStart(6)} bars over ${days} dates`);
  }

  // also archive 5 years of DAILY bars per symbol - the band model needs history
  for (const sym of SYMBOLS) {
    const safe = sym.replace('=', '');
    const file = path.join(DIR, `${safe}_1d.csv`);
    try {
      const j = JSON.parse(await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5y&interval=1d`));
      const r = j.chart.result[0];
      const ts = r.timestamp || [];
      const q = r.indicators.quote[0];
      const rows = [];
      for (let i = 0; i < ts.length; i++) {
        if (q.close[i] == null || q.open[i] == null) continue;
        const e = etOf(ts[i]);
        rows.push([e.key, +q.open[i], +q.high[i], +q.low[i], +q.close[i], q.volume[i] ?? 0].join(','));
      }
      fs.writeFileSync(file, ['date,open,high,low,close,volume', ...rows].join('\n') + '\n');
      console.log(`${sym.padEnd(6)} daily  ${rows.length} bars  ${rows[0].split(',')[0]} -> ${rows[rows.length-1].split(',')[0]}`);
    } catch (err) { console.log(`${sym}: daily fetch failed - ${err.message}`); }
  }

  // ---------- INTEGRITY CHECK ----------
  // Yahoo's front-month series is a SPLICE of contracts, not one continuous price.
  // At a roll the 5-minute file jumps by the contract spread (measured here: ~295
  // points on NQ, ~67 on ES) and those dates disagree with the daily bar for the
  // same session. Any return, range or volatility computed across a seam is wrong,
  // and a band compared against a spliced price manufactures phantom touches.
  //
  // For each session we require the 5-minute range to NEST inside the daily bar.
  // A date that fails is reported and the run exits non-zero.
  function validate(sym) {
    const f5 = path.join(DIR, `${sym}_5m.csv`);
    const f1 = path.join(DIR, `${sym}_1d.csv`);
    if (!fs.existsSync(f5) || !fs.existsSync(f1)) return { sym, checked: 0, bad: [], error: 'missing files' };
    const daily = new Map(fs.readFileSync(f1, 'utf8').trim().split(/\r?\n/).slice(1).filter(Boolean)
      .map((l) => { const c = l.split(','); return [c[0], { h: +c[2], l: +c[3] }]; }));
    const byDate = new Map();
    for (const line of fs.readFileSync(f5, 'utf8').trim().split(/\r?\n/).slice(1).filter(Boolean)) {
      const c = line.split(',');
      const [Y, M, D] = c[1].split('-').map(Number);
      const mins = +c[2];
      const key = mins >= 1080 ? new Date(Date.UTC(Y, M - 1, D + 1)).toISOString().slice(0, 10) : c[1];
      if (!byDate.has(key)) byDate.set(key, []);
      byDate.get(key).push({ h: +c[4], l: +c[5] });
    }
    const bad = [];
    let checked = 0;
    for (const [date, bars] of byDate) {
      const d = daily.get(date);
      if (!d || bars.length < 60) continue;
      checked++;
      const hi = Math.max(...bars.map((b) => b.h));
      const lo = Math.min(...bars.map((b) => b.l));
      const overHi = hi - d.h;
      const overLo = d.l - lo;
      const tol = Math.max(5, d.h * 0.0004);
      if (overHi > tol || overLo > tol) {
        bad.push({ date, overDailyHigh: +overHi.toFixed(1), underDailyLow: +overLo.toFixed(1), bars: bars.length });
      }
    }
    return { sym, checked, bad };
  }

  const quality = SYMBOLS.map((s) => validate(s.replace('=', '')));
  const badTotal = quality.reduce((a, q) => a + q.bad.length, 0);
  console.log('');
  for (const q of quality) {
    const tag = q.bad.length ? 'SPLICE' : 'ok';
    console.log(`${q.sym.padEnd(6)} integrity ${tag.padEnd(7)} ${q.checked} sessions checked, ${q.bad.length} disagree with the daily bar`);
    for (const b of q.bad.slice(0, 3)) {
      console.log(`         ${b.date}  5m sits ${b.overDailyHigh} above the daily high / ${b.underDailyLow} below the daily low`);
    }
    if (q.bad.length > 3) console.log(`         ... ${q.bad.length - 3} more`);
  }
  const totals = summary.reduce((a, s) => ({ bars: a.bars + (s.total || 0), added: a.added + (s.added || 0) }), { bars: 0, added: 0 });
  fs.writeFileSync(path.join(DIR, 'archive_status.json'), JSON.stringify({ at: new Date().toISOString(), summary, totals }, null, 2));
  console.log(`\narchive: ${totals.bars} bars across ${SYMBOLS.length} symbols (${totals.added} new this run)`);
  console.log('note: Yahoo serves 60 rolling days of 5-minute bars. Accumulate daily to build history.');

  // ---------- run record + exit status ----------
  // The previous version always exited 0, so a total fetch failure looked exactly
  // like a quiet no-op day. Cron cannot gate on that.
  // A feed that answers 200 but stops advancing looks identical to a quiet day.
  // Require a plausible bar count and a newest bar inside the last four calendar
  // days (four, not one, so a weekend or a holiday cannot trip it).
  // Futures close Friday 17:00 ET and reopen Sunday 18:00 ET: the longest
  // legitimate gap is ~49h. 56h leaves a small margin without letting four
  // consecutive daily runs pass on a feed frozen at Friday's close.
  const STALE_MS = 56 * 3600 * 1000;
  const MIN_BARS = 5000;   // the 60-day window yields ~13,650; 5,000 ~= 22 sessions
  const nowMs = Date.now();
  const failedFetches = summary.filter((s) => {
    if (s.error || s.fetched === 0) return true;
    if (s.fetched < MIN_BARS) return true;
    if (!s.maxTs || nowMs - s.maxTs * 1000 > STALE_MS) return true;
    return false;
  });
  fs.writeFileSync(path.join(DIR, 'quality.json'), JSON.stringify({ at: new Date().toISOString(), quality, badTotal }, null, 2));
  fs.appendFileSync(path.join(DIR, 'runs.jsonl'), JSON.stringify({
    at: new Date().toISOString(), totals, failed: failedFetches.map((f) => f.sym), spliceDates: badTotal,
  }) + '\n');

  const problems = [];
  if (failedFetches.length) problems.push(`${failedFetches.length} symbol fetch(es) returned nothing`);
  if (badTotal) problems.push(`${badTotal} session(s) disagree with the daily bar (contract splice)`);
  const dailyBroken = quality.filter((q) => q.error || q.checked === 0);
  if (dailyBroken.length) problems.push(`${dailyBroken.length} symbol(s) have no usable daily history`);
  if (problems.length) {
    console.error(`\nFAILED: ${problems.join('; ')}`);
    console.error('A spliced series cannot back-adjust or compare against a band. Fix before using it.');
    process.exitCode = 1;
  } else {
    console.log('integrity: every session nests inside its daily bar');
  }
})();
