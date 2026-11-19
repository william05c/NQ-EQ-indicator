// The docs make claims about files and commands. A rename that leaves the docs
// pointing at nothing is a broken promise, so check every one of them.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { REPO } = require('./helpers');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    if (entry.name === 'node_modules') continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.name.endsWith('.md')) out.push(p);
  }
  return out;
}

const DOCS = [
  path.join(REPO, 'README.md'),
  path.join(REPO, 'CONTRIBUTING.md'),
  path.join(REPO, 'CHANGELOG.md'),
  ...walk(path.join(REPO, 'docs')),
];

// Local-only data (gitignored) may be mentioned without existing in a clone.
const LOCALLY_GENERATED = new Set(['data/nq_1min_2022_2025.csv']);

function stripFences(md) {
  return md.replace(/```[\s\S]*?```/g, '');
}

test('every relative markdown link resolves', () => {
  const missing = [];
  for (const file of DOCS) {
    const md = fs.readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
    for (const m of md.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      let target = m[1].trim();
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      target = target.replace(/[#?].*$/, '');
      if (!target) continue;
      const resolved = path.resolve(path.dirname(file), target);
      if (!fs.existsSync(resolved)) missing.push(`${path.relative(REPO, file)} -> ${target}`);
    }
  }
  assert.deepStrictEqual(missing, []);
});

test('every file path written in backticks exists', () => {
  const missing = [];
  const re = /\b((?:src|test|docs|data|web|pine|reports|charts|paper|studies|\.agents)\/[\w./-]+\.(?:js|mjs|md|csv|json|pine|png|html|yml|ps1))\b/g;
  for (const file of DOCS) {
    const md = stripFences(fs.readFileSync(file, 'utf8'));
    for (const m of md.matchAll(re)) {
      const target = m[1];
      if (/[<>*]/.test(target)) continue;
      if (LOCALLY_GENERATED.has(target)) continue;
      if (!fs.existsSync(path.join(REPO, target))) missing.push(`${path.relative(REPO, file)}: ${target}`);
    }
  }
  assert.deepStrictEqual(missing, []);
});

test('every "node src/..." command in the docs points at a real script', () => {
  const missing = [];
  for (const file of DOCS) {
    const md = fs.readFileSync(file, 'utf8');
    for (const m of md.matchAll(/\bnode\s+((?:src|test)\/[\w.-]+\.js)/g)) {
      if (!fs.existsSync(path.join(REPO, m[1]))) missing.push(`${path.relative(REPO, file)}: ${m[1]}`);
    }
  }
  assert.deepStrictEqual(missing, []);
});

test('every package.json script points at a real script', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  const missing = [];
  for (const [name, cmd] of Object.entries(pkg.scripts || {})) {
    for (const m of cmd.matchAll(/(?:^|\s)node\s+([\w./-]+\.js)/g)) {
      if (!fs.existsSync(path.join(REPO, m[1]))) missing.push(`${name}: ${m[1]}`);
    }
  }
  assert.deepStrictEqual(missing, []);
  assert.ok(pkg.scripts.test, 'package.json has no test script');
});
