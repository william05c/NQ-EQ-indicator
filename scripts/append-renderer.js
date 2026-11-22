// Appends renderDocBlock() to studies/replication_study.js without nested template
// literals (a nested template corrupted the previous attempt).
'use strict';
const fs = require('fs');
const path = require('path');

const file = path.join(process.cwd(), 'studies', 'replication_study.js');
let s = fs.readFileSync(file, 'utf8');

const FN = [
  '',
  '// Rewrite the results block in docs/backtesting/replication.md from the numbers',
  '// just computed, so the document cannot contradict the committed JSON.',
  'function renderDocBlock(rows, pooled) {',
  "  const f = path.join(__dirname, '..', 'docs', 'backtesting', 'replication.md');",
  '  if (!fs.existsSync(f)) return;',
  "  const md = fs.readFileSync(f, 'utf8');",
  "  const a = md.indexOf('<!-- RESULTS:BEGIN -->');",
  "  const b = md.indexOf('<!-- RESULTS:END -->');",
  '  if (a < 0 || b < 0) return;',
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
  "    L.push('| **pooled** | ' + rows.reduce((a2, r) => a2 + r.sessions, 0) + ' | **' + pooled.n +",
  "      '** | - | **' + money(pooled.expectancy) + '** | ' + money(pooled.total) + ' | **' + pooled.t.toFixed(2) + '** |');",
  '  }',
  "  L.push('');",
  "  L.push('Sign agreement: **' + rows.filter((r) => r.expectancy > 0).length + ' of ' + rows.length + ' positive**.');",
  "  L.push('');",
  "  L.push('Session-dates excluded as contract splices: **' + rows.reduce((a2, r) => a2 + (r.skippedSplice || 0), 0) + '**.');",
  "  L.push('');",
  "  const out = md.slice(0, a + '<!-- RESULTS:BEGIN -->'.length) + L.join('\\n') + md.slice(b);",
  '  fs.writeFileSync(f, out);',
  '}',
  '',
].join('\n');

if (!s.includes('function renderDocBlock')) {
  s += FN;
  console.log('appended renderDocBlock');
} else {
  console.log('renderDocBlock already present');
}

// call it right after the JSON is written
const hook = "console.log('\\nwrote reports/replication_results.json');";
if (!s.includes('renderDocBlock(results')) {
  s = s.replace(hook, hook +
    '\nrenderDocBlock(results, all.length ? { n: all.length, expectancy: mean(all), total: all.reduce((x, y) => x + y, 0), t: sd(all) > 0 ? mean(all) / (sd(all) / Math.sqrt(all.length)) : 0 } : null);' +
    "\nconsole.log('rewrote the results block in docs/backtesting/replication.md');");
  console.log('hooked the call');
} else {
  console.log('call already hooked');
}

fs.writeFileSync(file, s);
