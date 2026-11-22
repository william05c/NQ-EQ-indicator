// Structural rules the refactor established. These are cheap and they stop the
// duplication from growing back.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { REPO, read } = require('./helpers');

const SRC = path.join(REPO, 'src');
const LIB = path.join(SRC, 'lib');

const HELPERS = [
  /const mean = \(a\)/,
  /const sd = \(a\)/,
  /const q = \(a, p\)/,
  /const dot = \(w/,
  /const trail = \(/,
  /function ols\(/,
  /function erf\(/,
];

test('numeric helpers exist only in src/lib', () => {
  const offenders = [];
  for (const file of fs.readdirSync(SRC).filter((f) => f.endsWith('.js'))) {
    const src = read(path.join('src', file));
    for (const re of HELPERS) if (re.test(src)) offenders.push(`${file}: ${re}`);
  }
  assert.deepStrictEqual(offenders, []);
});

test('every relative require in src resolves', () => {
  const missing = [];
  // studies/ is included: when the experiments moved there, 15 relative requires
  // silently broke and nothing caught it.
  const STUDIES = path.join(REPO, 'studies');
  const studyFiles = fs.existsSync(STUDIES) ? fs.readdirSync(STUDIES).filter((f) => f.endsWith('.js')).map((f) => path.join(STUDIES, f)) : [];
  for (const file of [...fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).map((f) => path.join(SRC, f)), ...fs.readdirSync(LIB).map((f) => path.join(LIB, f)), ...studyFiles]) {
    // Strip template literals: build_dashboard_data.js embeds the browser shim,
    // whose require('./model') calls only run inside the generated bundle.
    const src = fs.readFileSync(file, 'utf8').replace(/`[\s\S]*?`/g, '');
    for (const m of src.matchAll(/require\('(\.[^']+)'\)/g)) {
      const base = path.resolve(path.dirname(file), m[1]);
      if (![base, base + '.js', path.join(base, 'index.js')].some((p) => fs.existsSync(p))) {
        missing.push(`${path.relative(REPO, file)}: ${m[1]}`);
      }
    }
  }
  assert.deepStrictEqual(missing, []);
});

test('lib modules are strict CommonJS with explicit exports', () => {
  for (const file of fs.readdirSync(LIB).filter((f) => f.endsWith('.js'))) {
    const src = read(path.join('src/lib', file));
    assert.match(src, /'use strict';/, `${file}: missing 'use strict'`);
    assert.match(src, /module\.exports\s*=/, `${file}: missing module.exports`);
  }
});

test('web/model.js is marked as generated', () => {
  assert.match(read('web/model.js').slice(0, 120), /GENERATED FILE/);
});

test('the model has one definition of the walk-forward loop', () => {
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.js'));
  const loops = files.filter((f) => /for \(let t = WARMUP; t < n; t\+\+\)/.test(read(path.join('src', f))));
  // Studies are frozen experiments and keep their loops until they move to studies/.
  // Nothing on the product path may.
  const PRODUCT = new Set(['benchmark.js', 'range_forecast.js', 'nq_es_indicator.js', 'fit_coefficients.js', 'next_session.js', 'model_compare.js', 'backtest_10y.js', 'backtest_report.js']);
  const offenders = loops.filter((f) => PRODUCT.has(f));
  assert.deepStrictEqual(offenders, []);
  // The studies moved to studies/ when they were frozen as experiments, so the
  // guard counts both trees: it exists to catch a mass deletion of scripts, not to
  // pin a particular directory layout.
  const studies = fs.readdirSync(path.join(REPO, 'studies')).filter((f) => f.endsWith('.js'));
  assert.ok(files.length + studies.length >= 30, `src=${files.length} studies=${studies.length}`);
});
