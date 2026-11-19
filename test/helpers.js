// Shared helpers for the node:test suite.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');

// Run a script and return { code, out, err }. Tests assert on code and parse out.
function run(script, args = []) {
  const r = spawnSync(process.execPath, [path.join(REPO, 'src', script), ...args], {
    cwd: REPO, encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024,
  });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

function read(rel) {
  return fs.readFileSync(path.join(REPO, rel), 'utf8');
}

function exists(rel) {
  return fs.existsSync(path.join(REPO, rel));
}

// Line endings differ between checkouts (core.autocrlf), not between contents.
function normalize(text) {
  return String(text).replace(/\r\n/g, '\n');
}

function json(rel) {
  return JSON.parse(read(rel));
}

module.exports = { REPO, run, read, exists, normalize, json };
