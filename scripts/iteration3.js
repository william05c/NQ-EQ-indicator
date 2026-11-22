// Iteration 3: close findings F1-F6 from the second review, plus F11 (delete the
// inert one-shot codemods that can still mutate tracked sources).
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const out = [];
let fail = 0;

function editFile(rel, replacer) {
  const p = path.join(root, rel);
  const src = fs.readFileSync(p, 'utf8');
  const next = replacer(src);
  if (next === src) { out.push('MISS ' + rel); fail++; return; }
  fs.writeFileSync(p, next);
  out.push('ok   ' + rel);
}

// ---------- F2: harden renderDocBlock and only claim success on a real write ----------
const studyPath = path.join(root, 'studies', 'replication_study.js');
let s = fs.readFileSync(studyPath, 'utf8');
{
  const start = s.indexOf('function renderDocBlock');
  if (start < 0) { out.push('MISS study::renderDocBlock'); fail++; }
  else {
    const end = s.indexOf('\n}', start);
    const hardened = [
      'function renderDocBlock(rows, pooled) {',
      "  const f = path.join(__dirname, '..', 'docs', 'backtesting', 'replication.md');",
      "  if (!fs.existsSync(f)) { console.error('renderDocBlock: doc missing'); return false; }",
      "  const md = fs.readFileSync(f, 'utf8');",
      "  const B = '<!-- RESULTS:BEGIN -->', E = '<!-- RESULTS:END -->';",
      '  const nB = md.split(B).length - 1, nE = md.split(E).length - 1;',
      "  if (nB !== 1 || nE !== 1) { console.error('renderDocBlock: expected one marker pair, found BEGIN=' + nB + ' END=' + nE); return false; }",
      '  const a = md.indexOf(B), b = md.indexOf(E);',
      "  if (a < 0 || b <= a) { console.error('renderDocBlock: markers out of order'); return false; }",
      "  const eol = md.includes('\\r\\n') ? '\\r\\n' : '\\n';",
      '  const money = (v) => (v === null || v === undefined ? "n/a" : (v >= 0 ? "+$" : "-$") + Math.abs(v).toFixed(2));',
      '  const L = [];',
      "  L.push('');",
      "  L.push('| Symbol | Sessions | Entries | Win % | Expectancy | Total | t |');",
      "  L.push('|---|---|---|---|---|---|---|');",
      '  for (const r of rows) {',
      "    L.push('| ' + r.symbol.replace('F', '') + ' | ' + r.sessions + ' | ' + r.entries + ' | ' +",
      "      (r.winRate === null ? 'n/a' : r.winRate.toFixed(1)) + ' | ' + money(r.expectancy) + ' | ' +",
      "      money(r.total) + ' | ' + (r.tstat === null ? 'n/a' : r.tstat.toFixed(2)) + ' |');",
      '  }',
      '  if (pooled) {',
      "    L.push('| **pooled** | ' + rows.reduce((x, r) => x + r.sessions, 0) + ' | **' + pooled.n +",
      "      '** | - | **' + money(pooled.expectancy) + '** | ' + money(pooled.total) + ' | **' + pooled.t.toFixed(2) + '** |');",
      '  }',
      "  L.push('');",
      "  L.push('Sign agreement: **' + rows.filter((r) => r.expectancy > 0).length + ' of ' + rows.length + ' positive**.');",
      "  L.push('');",
      "  L.push('Session-dates excluded as contract splices: **' + rows.reduce((x, r) => x + (r.skippedSplice || 0), 0) + '**.');",
      "  L.push('');",
      '  fs.writeFileSync(f, md.slice(0, a + B.length) + L.join(eol) + md.slice(b));',
      '  return true;',
      '}',
    ].join('\n');
    s = s.slice(0, start) + hardened + s.slice(end + 2);
    fs.writeFileSync(studyPath, s);
    out.push('ok   study::renderDocBlock hardened');
  }
}

// caller must not claim success unconditionally
editFile('studies/replication_study.js', (src) => {
  const hook = "renderDocBlock(results, all.length ? { n: all.length, expectancy: mean(all), total: all.reduce((x, y) => x + y, 0), t: sd(all) > 0 ? mean(all) / (sd(all) / Math.sqrt(all.length)) : 0 } : null);";
  if (!src.includes(hook)) return src;
  const pooledT = "all.length > 2 && sd(all) > 0 ? mean(all) / (sd(all) / Math.sqrt(all.length)) : 0";
  return src
    .replace(hook, "const pooled = all.length ? { n: all.length, expectancy: mean(all), total: all.reduce((x, y) => x + y, 0), t: " + pooledT + " } : null;\nconst docOk = renderDocBlock(results, pooled);")
    .replace("console.log('rewrote the results block in docs/backtesting/replication.md');",
      "if (docOk) console.log('rewrote the results block in docs/backtesting/replication.md');\nelse { console.error('DOC NOT REWRITTEN - the results block is now stale'); process.exitCode = 1; }");
});

// ---------- F1: remove the hardcoded numbers from prose outside the markers ----------
editFile('docs/backtesting/replication.md', (src) => src
  .replace(
    '**29 trades is not a replication study.** It is a pipeline smoke test. A pooled\nt-statistic of -1.28 tells you nothing except that the machinery works end to end,\nand the sign is negative now that the contract splices are removed.',
    '**This is not a replication study.** The table above is a pipeline smoke test: it\nshows the machinery works end to end, nothing about profitability. Read the numbers\nfrom the generated block and `reports/replication_results.json`, never from prose.')
  .replace(
    /At time of writing: \*\*[\d,]+ five-minute bars across four symbols, \d+ dates each\.\*\*/,
    'Volume: see `data/intraday/archive_status.json` for the current bar and date counts. They are not repeated here because the archive grows daily.'));

// ---------- F3/F4: stale thresholds, and daily-fetch failures must fail ----------
editFile('src/archive_intraday.js', (src) => src
  .replace('  const STALE_MS = 4 * 86400 * 1000;',
    '  // Futures close Friday 17:00 ET and reopen Sunday 18:00 ET: the longest\n  // legitimate gap is ~49h. 56h leaves a small margin without letting four\n  // consecutive daily runs pass on a feed frozen at Friday\'s close.\n  const STALE_MS = 56 * 3600 * 1000;\n  const MIN_BARS = 5000;   // the 60-day window yields ~13,650; 5,000 ~= 22 sessions')
  .replace('    if (s.fetched < 1000) return true;', '    if (s.fetched < MIN_BARS) return true;')
  .replace("  const failedFetches = summary.filter((s) => {", "  const failedFetches = summary.filter((s) => {")
  .replace("    if (failedFetches.length) problems.push(`${failedFetches.length} symbol fetch(es) returned nothing`);",
    "    if (failedFetches.length) problems.push(`${failedFetches.length} symbol feed(s) failed, returned too few bars, or went stale`);")
  .replace("  if (badTotal) problems.push(`${badTotal} session(s) disagree with the daily bar (contract splice)`);",
    "  if (badTotal) problems.push(`${badTotal} session(s) disagree with the daily bar (contract splice)`);\n  const dailyBroken = quality.filter((q) => q.error || q.checked === 0);\n  if (dailyBroken.length) problems.push(`${dailyBroken.length} symbol(s) have no usable daily history`);"));

// ---------- F5: 403/429 are blocks; zero bars is not a working source ----------
editFile('src/data_sources.js', (src) => src
  .replace("      if (!r.status) statusLabel = 'blocked';        // network reachability, not the source",
    "      if (!r.status) statusLabel = 'blocked';               // network reachability, not the source\n      else if (r.status === 403 || r.status === 429) statusLabel = 'blocked';   // rate limit / refusal")
  .replace('  const intradayCapable = results.filter((r) => r.ok && r.id === \'yahoo-chart\');',
    '  // "ok" means the request parsed; the source is only capable if it produced BARS.\n  const intradayCapable = results.filter((r) => r.ok && r.id === \'yahoo-chart\' && r.parsed && r.parsed.bars > 0);')
  .replace("    console.error('FAILED: no intraday source returned bars');",
    "    console.error('FAILED: no intraday source returned bars (blocked or failed - see statusLabel)');"));

// ---------- F6: the human-readable doc must agree with the JSON labels ----------
editFile('docs/backtesting/data-sources.md', (src) => src
  .replace('| Stooq | **FAIL** | returns an HTML consent page, not a CSV |',
    '| Stooq | **BLOCKED** | returns an HTML consent page, not a CSV |')
  .replace('| FRED | **FAIL** | connection reset through the tunnel |',
    '| FRED | **BLOCKED** | times out through the proxy tunnel; reachability, not a source defect |'));

// ---------- F11: the one-shot codemods are inert and hazardous ----------
for (const f of ['scripts/apply-iteration2.js', 'scripts/wire-doc-generation.js', 'scripts/append-renderer.js']) {
  const p = path.join(root, f);
  if (fs.existsSync(p)) { fs.unlinkSync(p); out.push('del  ' + f); }
}

console.log(out.join('\n'));
if (fail) { console.error('\n' + fail + ' edit(s) missed'); process.exitCode = 1; }
