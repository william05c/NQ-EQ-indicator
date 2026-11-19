// Build the two files the offline dashboard needs, from committed data and from
// the same model code the research scripts use:
//
//   web/data.js   the three datasets, embedded so index.html works from file://
//   web/model.js  src/lib/stats.js + src/lib/model.js bundled for <script>, plus
//                 the thin run()/stats() adapter index.html expects
//
// Both are generated; never edit them by hand. Rebuild:
//
//   node src/build_dashboard_data.js
const fs = require('fs');
const path = require('path');
const { DATASETS, load } = require('./lib/data');

const WEB = path.join(__dirname, '..', 'web');

function buildData() {
  const out = {};
  for (const { key, label, file } of [DATASETS.IXIC, DATASETS.NQ, DATASETS.ES]) {
    const rows = load(file).map((r) => [r.date, r.open, r.high, r.low, r.close]);
    out[key] = { label, rows };
    console.log(`${key}: ${rows.length} sessions (${rows[0][0]} .. ${rows[rows.length - 1][0]})`);
  }
  return 'window.RANGE_DATA = ' + JSON.stringify(out) + ';\n';
}

// A 20-line CommonJS shim: enough to load the two lib files into a browser page
// without a bundler or a build dependency.
function bundleModule(id, src) {
  return `  define(${JSON.stringify(id)}, function (module, exports, require) {\n${src}\n  });\n`;
}

const ADAPTER = `  const core = require('./model');
  const { mean, q } = require('./stats');

  // The dashboard publishes bands from bar 61 (as soon as 60 residuals exist),
  // not from the research warm-up at 300, so the early history stays visible.
  const START = 61;

  function run(rows) {
    const S = core.series(rows);
    return core.walkForward(rows, { series: S, start: START, includeInvalid: true }).sessions;
  }

  function stats(out) {
    const v = out.filter((r) => r.valid);
    const n = v.length;
    const maeH = mean(v.map((r) => Math.abs(r.hi50 - r.high)));
    const maeL = mean(v.map((r) => Math.abs(r.lo50 - r.low)));
    const medH = q(v.map((r) => Math.abs(r.hi50 - r.high) / r.open), 0.5);
    const medL = q(v.map((r) => Math.abs(r.lo50 - r.low) / r.open), 0.5);
    const covH = v.filter((r) => r.hitH).length / n;
    const covL = v.filter((r) => r.hitL).length / n;
    return { n, maeH, maeL, medH, medL, covH, covL };
  }

  const api = { run, stats, MIN_RESID: core.CONFIG.MIN_RESID };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const root = typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this;
  root.RangeModel = api;
`;

function buildModel() {
  const statsSrc = fs.readFileSync(path.join(__dirname, 'lib', 'stats.js'), 'utf8');
  const modelSrc = fs.readFileSync(path.join(__dirname, 'lib', 'model.js'), 'utf8');
  return [
    '// GENERATED FILE - do not edit.',
    '// Source: src/lib/stats.js + src/lib/model.js + the adapter in',
    '// src/build_dashboard_data.js. Rebuild with: node src/build_dashboard_data.js',
    '(function () {',
    '  const defs = {};',
    '  const cache = {};',
    '  function define(id, fn) { defs[id] = fn; }',
    '  function require(id) {',
    '    if (cache[id]) return cache[id].exports;',
    '    const module = { exports: {} };',
    '    cache[id] = module;',
    '    defs[id](module, module.exports, require);',
    '    return module.exports;',
    '  }',
    bundleModule('./stats', statsSrc),
    bundleModule('./model', modelSrc),
    ADAPTER,
    '})();',
    '',
  ].join('\n');
}

function main() {
  const data = buildData();
  fs.writeFileSync(path.join(WEB, 'data.js'), data, 'utf8');
  console.log('wrote web/data.js (' + Math.round(data.length / 1024) + ' KB)');

  const model = buildModel();
  fs.writeFileSync(path.join(WEB, 'model.js'), model, 'utf8');
  console.log('wrote web/model.js (' + Math.round(model.length / 1024) + ' KB)');
}

if (require.main === module) main();

module.exports = { buildData, buildModel, main };
