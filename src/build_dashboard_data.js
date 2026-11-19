// Generate web/data.js from the committed CSVs so the dashboard works offline
// by double-clicking index.html (no server, no fetch, no CORS problems).
const fs = require('fs');
const path = require('path');
const { DATASETS, load } = require('./lib/data');

const sets = [DATASETS.IXIC, DATASETS.NQ, DATASETS.ES];

const out = {};
for (const { key, label, file } of sets) {
  const rows = load(file).map((r) => [r.date, r.open, r.high, r.low, r.close]);
  out[key] = { label, rows };
  console.log(`${key}: ${rows.length} sessions (${rows[0][0]} .. ${rows[rows.length - 1][0]})`);
}

const body = 'window.RANGE_DATA = ' + JSON.stringify(out) + ';\n';
fs.writeFileSync(path.join(__dirname, '..', 'web', 'data.js'), body, 'utf8');
console.log('wrote web/data.js (' + Math.round(body.length / 1024) + ' KB)');
