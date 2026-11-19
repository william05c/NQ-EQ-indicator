// Dataset registry and the one daily-OHLC CSV reader.
//
// Every script reads the committed files in data/, so their numbers are
// reproducible from the repository alone. Resolving files through this module
// keeps the dataset names in one place and makes a rename a one-line change.
'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');

// key -> what the file is. `profile` selects the Pine coefficient set;
// `evalFrom` is the first session a walk-forward scorecard may score.
const DATASETS = {
  IXIC: {
    key: 'IXIC',
    file: 'nasdaq_composite_IXIC_daily_2002-2026.csv',
    label: 'Nasdaq Composite (index, RTH)',
    profile: 'IXIC',
    evalFrom: '2016-10-18',
  },
  IXIC_10Y: {
    key: 'IXIC_10Y',
    file: 'nasdaq_composite_IXIC_daily_2015-2026.csv',
    label: 'Nasdaq Composite (10-year subset used by the original studies)',
    profile: 'IXIC',
    evalFrom: '2016-10-18',
  },
  NQ: {
    key: 'NQ',
    file: 'nq_futures_daily.csv',
    label: 'NQ — Nasdaq-100 E-mini (24h)',
    profile: 'NQ',
    evalFrom: '2019-06-01',
  },
  ES: {
    key: 'ES',
    file: 'es_futures_daily.csv',
    label: 'ES — S&P 500 E-mini (24h)',
    profile: 'ES',
    evalFrom: '2018-01-01',
  },
};

const byFile = new Map(Object.values(DATASETS).map((d) => [d.file, d]));

// Parse the shared daily format: date,open,high,low,close (header required).
function parseDaily(text) {
  return text
    .split(/\r?\n/)
    .slice(1)
    .filter(Boolean)
    .map((line) => {
      const [date, open, high, low, close] = line.split(',');
      return { date, open: +open, high: +high, low: +low, close: +close };
    });
}

function dataFile(name) {
  return path.join(DATA_DIR, name);
}

function readDataFile(name) {
  return fs.readFileSync(dataFile(name), 'utf8');
}

// load(file) keeps the call shape every script already used. A registry key,
// a bare file name, or an absolute path all resolve to the same rows.
function load(nameOrKey) {
  const meta = DATASETS[nameOrKey];
  const file = meta ? meta.file : nameOrKey;
  return parseDaily(fs.readFileSync(path.isAbsolute(file) ? file : dataFile(file), 'utf8'));
}

function dataset(key) {
  const meta = DATASETS[key];
  if (!meta) throw new Error(`unknown dataset "${key}" (known: ${Object.keys(DATASETS).join(', ')})`);
  return meta;
}

function datasetForFile(file) {
  return byFile.get(file) || null;
}

module.exports = { DATA_DIR, DATASETS, parseDaily, dataFile, readDataFile, load, dataset, datasetForFile };
