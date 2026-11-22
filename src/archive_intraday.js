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
    let fetched = 0, added = 0;
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=60d&interval=5m`;
      const j = JSON.parse(await get(url));
      const r = j.chart.result[0];
      const ts = r.timestamp || [];
      const q = r.indicators.quote[0];
      for (let i = 0; i < ts.length; i++) {
        if (q.close[i] == null || q.open[i] == null) continue;
        fetched++;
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
    summary.push({ sym, fetched, added, total: body.length, days });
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

  const totals = summary.reduce((a, s) => ({ bars: a.bars + (s.total || 0), added: a.added + (s.added || 0) }), { bars: 0, added: 0 });
  fs.writeFileSync(path.join(DIR, 'archive_status.json'), JSON.stringify({ at: new Date().toISOString(), summary, totals }, null, 2));
  console.log(`\narchive: ${totals.bars} bars across ${SYMBOLS.length} symbols (${totals.added} new this run)`);
  console.log('note: Yahoo serves 60 rolling days of 5-minute bars. Accumulate daily to build history.');
})();
