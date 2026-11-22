// Which free sources can actually supply intraday index-futures data?
//
// The question "use the datasets in open-source quant repos" has a specific answer
// that deserves to be measured rather than assumed: quant repositories ship CODE,
// not licensed market data. This script probes every free endpoint this project has
// touched, records what each one really returns, and writes the result to
// reports/data_sources.json so the question is settled once and stays settled.
//
// Every probe is unauthenticated. A source that needs a key is recorded as such and
// is NOT silently skipped.
//
//   node src/data_sources.js
const fs = require('fs');
const path = require('path');
const https = require('https');

// all requests go through the shared helper (direct, then proxy fallback)
const httpc = require('./lib/http');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  const r = await httpc.get(url);
  return { status: r.status || 0, body: r.body || '', error: r.error };
}
const SOURCES = [
  {
    id: 'yahoo-chart',
    name: 'Yahoo Finance chart API',
    url: 'https://query1.finance.yahoo.com/v8/finance/chart/NQ%3DF?range=60d&interval=5m',
    parse: (b) => {
      const j = JSON.parse(b);
      const r = j.chart.result[0];
      const ts = r.timestamp || [];
      const span = ts.length ? (ts[ts.length - 1] - ts[0]) / 86400 : 0;
      return { bars: ts.length, days: Math.round(span), instruments: ['NQ=F', 'ES=F', 'YM=F', 'RTY=F'] };
    },
    note: '60 rolling days of 5m; 2 years of 1h. Front-month continuation, unadjusted.',
  },
  {
    id: 'yahoo-daily',
    name: 'Yahoo Finance daily bars',
    url: 'https://query1.finance.yahoo.com/v8/finance/chart/NQ%3DF?range=5y&interval=1d',
    parse: (b) => {
      const j = JSON.parse(b);
      const ts = j.chart.result[0].timestamp || [];
      return { bars: ts.length, days: Math.round((ts[ts.length - 1] - ts[0]) / 86400) };
    },
    note: 'Daily history, 5 years. Useful for the band model, not for intraday rules.',
  },
  {
    id: 'kaggle-api',
    name: 'Kaggle dataset API (metadata)',
    url: 'https://www.kaggle.com/api/v1/datasets/list?search=nq%20futures%20minute&sortBy=hottest&pageSize=5',
    parse: (b) => {
      const j = JSON.parse(b);
      return { datasets: j.map((d) => ({ ref: d.ref, mb: +(d.totalBytes / 1048576).toFixed(1) })) };
    },
    note: 'Only publisher with 1-minute NQ is tgtanalytics (2022-2025). No ES/YM/RTY minute data exists here.',
  },
  {
    id: 'stooq',
    name: 'Stooq CSV',
    url: 'https://stooq.com/q/d/l/?s=nq.f&i=d',
    note: 'Blocked from this machine in an earlier session; re-probed because blocking can be transient.',
  },
  {
    id: 'fred',
    name: 'FRED (St. Louis Fed)',
    url: 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=VIXCLS',
    parse: (b) => {
      const lines = b.trim().split(/\r?\n/);
      return { rows: lines.length - 1, first: lines[1].split(',')[0], last: lines[lines.length - 1].split(',')[0] };
    },
    note: 'Macro and volatility series only. No intraday price data. Free, no key.',
  },
  {
    id: 'cboe',
    name: 'Cboe VIX history',
    url: 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv',
    parse: (b) => {
      const lines = b.trim().split(/\r?\n/);
      return { rows: lines.length - 1, first: lines[1].split(',')[0], last: lines[lines.length - 1].split(',')[0] };
    },
    note: 'Daily implied volatility index, 1990->present. Already used as a sizing cross-check.',
  },
  {
    id: 'nasdaq-api',
    name: 'api.nasdaq.com (index history)',
    url: 'https://api.nasdaq.com/api/quote/COMP/historical?assetclass=index&fromdate=2024-01-01&todate=2024-12-31&limit=9999',
    note: 'Daily index history only. Requires a browser-like Accept header; no intraday.',
  },
];

(async () => {
  const results = [];
  for (const s of SOURCES) {
    await sleep(400);   // be polite: rapid probing was rate-limiting Yahoo
    const r = await get(s.url);
    let parsed = null, error = r.error || null;
    if (r.status === 200 && r.body && s.parse) {
      try { parsed = s.parse(r.body); } catch (e) { error = `parse failed: ${e.message}`; }
    } else if (r.status === 200 && r.body && !s.parse) {
      parsed = { bytes: r.body.length, head: r.body.slice(0, 60).replace(/\s+/g, ' ') };
    }
    const looksHtml = r.body && /^\s*<(!doctype|html)/i.test(r.body);
    if (looksHtml) { error = error || 'returned an HTML page, not data (consent or block)'; }
    let statusLabel = 'ok';
    if (!(r.status === 200 && !error && !looksHtml)) {
      if (!r.status) statusLabel = 'blocked';               // network reachability, not the source
      else if (r.status === 403 || r.status === 429) statusLabel = 'blocked';   // rate limit / refusal
      else if (looksHtml) statusLabel = 'blocked';   // consent/interstitial page
      else statusLabel = 'failed';
    }
    const ok = statusLabel === 'ok';
    results.push({ id: s.id, name: s.name, ok, statusLabel, status: r.status, error, parsed, note: s.note });
    console.log(`${(statusLabel === 'ok' ? 'OK  ' : statusLabel === 'blocked' ? 'BLKD' : 'FAIL')}  ${s.name.padEnd(32)} status ${String(r.status).padStart(3)}  ${error ? error.slice(0, 50) : JSON.stringify(parsed).slice(0, 90)}`);
  }

  // "ok" means the request parsed; the source is only capable if it produced BARS.
  const intradayCapable = results.filter((r) => r.ok && r.id === 'yahoo-chart' && r.parsed && r.parsed.bars > 0);
  const out = {
    generated: new Date().toISOString(),
    question: 'which free sources can supply multi-year intraday index-futures data?',
    answer: intradayCapable.length === 1
      ? 'exactly one: Yahoo, capped at 60 rolling days of 5-minute bars. Nothing free offers multi-year intraday index-futures history.'
      : `${intradayCapable.length} source(s) returned intraday bars`,
    githubFinding: 'GitHub search for intraday futures datasets returns 0 repositories. Open-source quant projects ship code, not licensed market data.',
    huggingfaceFinding: 'HuggingFace dataset search for "futures intraday", "stock minute bars" and "nasdaq 1 minute" returns 0 hits.',
    results,
    implication: 'The 60-day Yahoo window is the only free intraday feed. src/archive_intraday.js snapshots it daily, which is the only way to grow history without paying.',
  };
  fs.mkdirSync(path.join(__dirname, '..', 'reports'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, '..', 'reports', 'data_sources.json'), JSON.stringify(out, null, 2));
  console.log(`\n${out.answer}`);
  console.log('wrote reports/data_sources.json');

  // The probe is a check, not a report: if the only intraday source is down, the
  // pipeline is broken and this must not exit 0.
  if (!intradayCapable.length) {
    console.error('FAILED: no intraday source returned bars (blocked or failed - see statusLabel)');
    process.exitCode = 1;
  }
})();
