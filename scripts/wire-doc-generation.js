'use strict';
// One-time: put markers around the results block in replication.md so the study
// rewrites it from the committed JSON. A hand-maintained table will always drift.
const fs = require('fs');
const path = require('path');

const doc = path.join(process.cwd(), 'docs', 'backtesting', 'replication.md');
let md = fs.readFileSync(doc, 'utf8');

if (!md.includes('<!-- RESULTS:BEGIN -->')) {
  const start = md.indexOf('## Results');
  const end = md.indexOf('## Verdict');
  if (start < 0 || end < 0 || end < start) {
    console.log('MISS: could not locate the results section');
    process.exit(1);
  }
  md = md.slice(0, start) + '## Results\n\n<!-- RESULTS:BEGIN -->\n<!-- RESULTS:END -->\n\n' + md.slice(end);
  fs.writeFileSync(doc, md);
  console.log('ok   markers inserted');
} else {
  console.log('ok   markers already present');
}

// The study now owns the block.
const study = path.join(process.cwd(), 'studies', 'replication_study.js');
let s = fs.readFileSync(study, 'utf8');
if (!s.includes('renderDocBlock')) {
  const writer = `
// Rewrite the results block in docs/backtesting/replication.md from the numbers
// just computed. The document is generated, so it cannot contradict the JSON.
function renderDocBlock(rows, pooled) {
  const f = path.join(__dirname, '..', 'docs', 'backtesting', 'replication.md');
  if (!fs.existsSync(f)) return;
  const md = fs.readFileSync(f, 'utf8');
  const a = md.indexOf('<!-- RESULTS:BEGIN -->');
  const b = md.indexOf('<!-- RESULTS:END -->');
  if (a < 0 || b < 0) return;
  const money = (v) => (v === null ? '—' : (v >= 0 ? '+$' : '-$') + Math.abs(v).toFixed(2));
  const lines = [];
  lines.push('');
  lines.push('| Symbol | Sessions | Entries | Win % | Expectancy | Total | t |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of rows) {
    lines.push(\`| \${r.symbol.replace('F', '')} | \${r.sessions} | \${r.entries} | \${r.winRate === null ? '—' : r.winRate.toFixed(1)} | \${money(r.expectancy)} | \${money(r.total)} | \${r.tstat === null ? 'n/a' : r.tstat.toFixed(2)} |\`);
  }
  if (pooled) {
    lines.push(\`| **pooled** | \${rows.reduce((a, r) => a + r.sessions, 0)} | **\${pooled.n}** | — | **\${money(pooled.expectancy)}** | \${money(pooled.total)} | **\${pooled.t.toFixed(2)}** |\`);
  }
  lines.push('');
  lines.push(\`Sign agreement: **\${rows.filter((r) => r.expectancy > 0).length} of \${rows.length} positive**.\`);
  lines.push('');
  lines.push(\`Sessions whose 5-minute range did not nest inside the daily bar were excluded as contract splices: **\${rows.reduce((a, r) => a + (r.skippedSplice || 0), 0)}**.\`);
  lines.push('');
  const out = md.slice(0, a + '<!-- RESULTS:BEGIN -->'.length) + lines.join('\\n') + md.slice(b);
  fs.writeFileSync(f, out);
}

`;
  s = s.replace('const results = [];', writer + 'const results = [];');
  s = s.replace(
    "console.log('\\nwrote reports/replication_results.json');",
    "console.log('\\nwrote reports/replication_results.json');\nrenderDocBlock(results, all.length ? { n: all.length, expectancy: mean(all), total: all.reduce((a, b) => a + b, 0), t: sd(all) > 0 ? mean(all) / (sd(all) / Math.sqrt(all.length)) : 0 } : null);\nconsole.log('rewrote the results block in docs/backtesting/replication.md');"
  );
  fs.writeFileSync(study, s);
  console.log('ok   study now renders the doc block');
} else {
  console.log('ok   study already renders the doc block');
}
