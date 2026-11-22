// Iteration-2 fixes for the accepted review findings.
// Applied as one script so each edit is a literal, verifiable string replacement
// (a PowerShell nested-array bug turned every 's' into 'r' in four docs earlier).
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const log = [];
function edit(rel, from, to, required = true) {
  const p = path.join(root, rel);
  const src = fs.readFileSync(p, 'utf8');
  if (!src.includes(from)) {
    log.push(`MISS  ${rel} :: ${from.slice(0, 60).replace(/\n/g, '\\n')}`);
    if (required) process.exitCode = 1;
    return false;
  }
  fs.writeFileSync(p, src.replace(from, to));
  log.push(`ok    ${rel}`);
  return true;
}

// ---- H2: the archiver must notice a stale feed, not just a failed fetch ----
edit('src/archive_intraday.js',
  "    let fetched = 0, added = 0;",
  "    let fetched = 0, added = 0, maxTs = 0;");

edit('src/archive_intraday.js',
  "        fetched++;",
  "        fetched++;\n        if (ts[i] > maxTs) maxTs = ts[i];");

edit('src/archive_intraday.js',
  "    summary.push({ sym, fetched, added, total: body.length, days });",
  "    summary.push({ sym, fetched, added, total: body.length, days, maxTs });");

edit('src/archive_intraday.js',
  "  const failedFetches = summary.filter((s) => s.error || s.fetched === 0);",
  `  // A feed that answers 200 but stops advancing looks identical to a quiet day.
  // Require a plausible bar count and a newest bar inside the last four calendar
  // days (four, not one, so a weekend or a holiday cannot trip it).
  const STALE_MS = 4 * 86400 * 1000;
  const nowMs = Date.now();
  const failedFetches = summary.filter((s) => {
    if (s.error || s.fetched === 0) return true;
    if (s.fetched < 1000) return true;
    if (!s.maxTs || nowMs - s.maxTs * 1000 > STALE_MS) return true;
    return false;
  });`);

// ---- M1: a proxy block is not a source defect; label it ----
edit('src/data_sources.js',
  "    const ok = r.status === 200 && !error && !looksHtml;",
  `    let statusLabel = 'ok';
    if (!(r.status === 200 && !error && !looksHtml)) {
      if (!r.status) statusLabel = 'blocked';        // network reachability, not the source
      else if (looksHtml) statusLabel = 'blocked';   // consent/interstitial page
      else statusLabel = 'failed';
    }
    const ok = statusLabel === 'ok';`);

edit('src/data_sources.js',
  "    results.push({ id: s.id, name: s.name, ok, status: r.status, error, parsed, note: s.note });",
  "    results.push({ id: s.id, name: s.name, ok, statusLabel, status: r.status, error, parsed, note: s.note });");

edit('src/data_sources.js',
  "    console.log(`${ok ? 'OK  ' : 'FAIL'}  ${s.name.padEnd(32)} status ${String(r.status).padStart(3)}  ${error ? error.slice(0, 50) : JSON.stringify(parsed).slice(0, 90)}`);",
  "    console.log(`${(statusLabel === 'ok' ? 'OK  ' : statusLabel === 'blocked' ? 'BLKD' : 'FAIL')}  ${s.name.padEnd(32)} status ${String(r.status).padStart(3)}  ${error ? error.slice(0, 50) : JSON.stringify(parsed).slice(0, 90)}`);");

// ---- M2: remove the uncited price claim ----
edit('docs/backtesting/data-sources.md',
  "| Buy the history if a real study is needed now: FirstRate NQ back to 2008\n   (~$100), or Databento if the signup works.",
  "| Buy the history if a real study is needed now: a paid vendor (FirstRate or\n   Databento). Pricing is shown only at checkout, so no figure is quoted here.");

// ---- L1: the require-resolution check must cover studies/ ----
edit('test/lint.test.js',
  "    for (const file of [...fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).map((f) => path.join(SRC, f)), ...fs.readdirSync(LIB).map((f) => path.join(LIB, f))]) {",
  `    // studies/ is included: when the experiments moved there, 15 relative
    // requires silently broke and nothing caught it.
    const STUDIES = path.join(REPO, 'studies');
    const studyFiles = fs.existsSync(STUDIES) ? fs.readdirSync(STUDIES).filter((f) => f.endsWith('.js')).map((f) => path.join(STUDIES, f)) : [];
    for (const file of [...fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).map((f) => path.join(SRC, f)), ...fs.readdirSync(LIB).map((f) => path.join(LIB, f)), ...studyFiles]) {`);

fs.writeFileSync(path.join(root, 'reports', 'iteration2-fixes.log'), log.join('\n') + '\n');
console.log(log.join('\n'));
