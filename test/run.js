// Explicit test runner: every test/*.test.js file, no ambient discovery.
//
// `node --test` on its own also picks up src/*_test.js (the frozen studies) and
// test/update-golden.js, which must never run as part of a test.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const files = fs.readdirSync(__dirname)
  .filter((f) => f.endsWith('.test.js'))
  .sort()
  .map((f) => path.join(__dirname, f));

const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
