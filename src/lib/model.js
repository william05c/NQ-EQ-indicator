// The model. One implementation, used by every script that claims to score it.
//
// Two log-linear regressions predict the session's excursions from its open:
//
//   u = (high - open) / open      upside excursion
//   d = (open - low)  / open      downside excursion
//
// Bands are quantiles of the model's own recent OUT-OF-SAMPLE residuals, so the
// width adapts to the volatility regime with no external data. Everything here is
// strictly walk-forward: the features at bar t use bars < t only, and the weights
// used to predict bar t are fitted before t.
//
// A model change must be made in this file first. src/benchmark.js scores it,
// src/fit_coefficients.js derives the Pine constants from it, and every script
// that prints a band uses it — there is no second implementation to keep in sync.
'use strict';

const { sd, q, dot, ols, trail } = require('./stats');

// The published configuration. Do not tune these on the test window: see
// CONTRIBUTING.md and docs/08-extending.md for what has already been rejected.
const CONFIG = Object.freeze({
  EPS: 1e-4,          // floor for a zero-range session (log needs > 0)
  WARMUP: 300,        // first bar that may be scored
  TRAIN_START: 60,    // first bar used to fit (60 warm-up bars for the 60d feature)
  MIN_RESID: 60,      // residuals needed before a band is published
  REFIT: 21,          // refit cadence, trading days
  RESID_WINDOW: 500,  // rolling residual buffer length
});

// Per-bar series derived from the rows. Pure function of the rows, computed once.
function series(rows) {
  const { EPS } = CONFIG;
  const n = rows.length;
  const rr = new Array(n);
  const lr = new Array(n);
  for (let i = 0; i < n; i++) {
    rr[i] = (rows[i].high - rows[i].low) / rows[i].close;
    lr[i] = i ? Math.log(rows[i].close / rows[i - 1].close) : 0;
  }
  const u = rows.map((r) => Math.max(EPS, (r.high - r.open) / r.open));
  const d = rows.map((r) => Math.max(EPS, (r.open - r.low) / r.open));
  return { rows, n, rr, lr, u, d, yU: u.map(Math.log), yD: d.map(Math.log) };
}

// Features at bar t: every input is strictly before t.
//   [1, ln(range5), ln(range20), ln(range60), ln(realised vol 20)]
// Yesterday's single-day range is deliberately absent: it added no accuracy but
// doubled day-to-day noise in the forecast (tested, see docs/08-extending.md).
function features(S, t) {
  const { EPS } = CONFIG;
  return [
    1,
    Math.log(trail(S.rr, t, 5) + EPS),
    Math.log(trail(S.rr, t, 20) + EPS),
    Math.log(trail(S.rr, t, 60) + EPS),
    Math.log(sd(S.lr.slice(Math.max(0, t - 20), t)) + EPS),
  ];
}

// OLS on the expanding window [from, to). Returns both excursion regressions.
function fit(S, from, to) {
  const X = [];
  const a = [];
  const b = [];
  for (let i = from; i < to; i++) {
    X.push(features(S, i));
    a.push(S.yU[i]);
    b.push(S.yD[i]);
  }
  return { wU: ols(X, a), wD: ols(X, b) };
}

const predict = (weights, x) => ({ muU: dot(weights.wU, x), muD: dot(weights.wD, x) });

// Order-statistic quantiles of a residual buffer.
const quantiles = (res) => ({ p10: q(res, 0.1), p50: q(res, 0.5), p90: q(res, 0.9) });

// Band levels from the two conditional means and the residual quantiles.
// The low is decreasing in the downside excursion, so its percentiles flip:
// a smaller d means a higher low, so lo10 comes from the p90 residual.
//
// capLog reproduces the log cap used by the backtest report: the log-excursion
// is capped before exponentiation, so the exponential term cannot exceed e^capLog
// (0.69 -> ~2.0). The research model does not cap (Infinity). This is not the
// Pine port's capExc(), which bounds the excursion itself at 25% of price.
function bandLevels(open, muU, muD, qU, qD, capLog = Infinity) {
  const exc = (x) => Math.exp(Math.min(x, capLog));
  return {
    hi10: open * (1 + exc(muU + qU.p10)),
    hi50: open * (1 + exc(muU + qU.p50)),
    hi90: open * (1 + exc(muU + qU.p90)),
    lo10: open * (1 - exc(muD + qD.p90)),
    lo50: open * (1 - exc(muD + qD.p50)),
    lo90: open * (1 - exc(muD + qD.p10)),
  };
}

// Residuals of an already-fitted model over [from, to), in-sample. Used by
// fit_coefficients.js and next_session.js, which describe the Pine projection
// rather than the walk-forward scorecard.
function inSampleResiduals(S, weights, from, to) {
  const resU = [];
  const resD = [];
  for (let i = from; i < to; i++) {
    const p = predict(weights, features(S, i));
    resU.push(S.yU[i] - p.muU);
    resD.push(S.yD[i] - p.muD);
  }
  return { resU, resD };
}

// Walk-forward scoring.
//
// options:
//   start          first bar evaluated (default CONFIG.WARMUP)
//   trainStart     first bar used to fit (default CONFIG.TRAIN_START)
//   refit          refit cadence in bars (default CONFIG.REFIT)
//   minResid       residuals before a band is published (default CONFIG.MIN_RESID)
//   residWindow    residual buffer cap (default CONFIG.RESID_WINDOW)
//   evalFrom       ISO date; earlier bars accumulate residuals but are not scored
//   includeInvalid keep records for bars with too few residuals (dashboard needs
//                  the bars, not the bands)
//
// Returns { sessions, residuals, weights }. Each session record carries the bar,
// the conditional means, the quantiles and all six band levels when valid, plus
// hitH/hitL. hi/lo alias hi50/lo50 for the older callers.
function walkForward(rows, options = {}) {
  const start = options.start != null ? options.start : CONFIG.WARMUP;
  const trainStart = options.trainStart != null ? options.trainStart : CONFIG.TRAIN_START;
  const refit = options.refit || CONFIG.REFIT;
  const minResid = options.minResid != null ? options.minResid : CONFIG.MIN_RESID;
  const residWindow = options.residWindow || CONFIG.RESID_WINDOW;
  const evalFrom = options.evalFrom || null;
  const capLog = options.capLog != null ? options.capLog : Infinity;
  const S = options.series || series(rows);

  const resU = [];
  const resD = [];
  const sessions = [];
  let weights = null;
  let lastFit = -1;

  for (let t = start; t < S.n; t++) {
    if (lastFit < 0 || t - lastFit >= refit) {
      weights = fit(S, trainStart, t);
      lastFit = t;
    }

    const x = features(S, t);
    const p = predict(weights, x);
    const row = S.rows[t];
    const valid = resU.length >= minResid;
    const rec = {
      i: t,
      date: row.date,
      open: row.open,
      o: row.open,
      close: row.close,
      high: row.high,
      low: row.low,
      ah: row.high,
      al: row.low,
      ar: (row.high - row.low) / row.open,
      muU: p.muU,
      muD: p.muD,
      valid,
      naiveH: t > 0 ? row.open * (1 + (S.rows[t - 1].high - S.rows[t - 1].open) / S.rows[t - 1].open) : null,
      naiveL: t > 0 ? row.open * (1 - (S.rows[t - 1].open - S.rows[t - 1].low) / S.rows[t - 1].open) : null,
    };

    if (valid) {
      const qU = quantiles(resU);
      const qD = quantiles(resD);
      Object.assign(rec, bandLevels(row.open, p.muU, p.muD, qU, qD, capLog));
      rec.hi = rec.hi50;
      rec.lo = rec.lo50;
      rec.qU = qU;
      rec.qD = qD;
      rec.hitH = rec.ah >= rec.hi10 && rec.ah <= rec.hi90;
      rec.hitL = rec.al >= rec.lo10 && rec.al <= rec.lo90;
    }

    const inWindow = !evalFrom || rec.date >= evalFrom;
    if (inWindow && (valid || options.includeInvalid)) sessions.push(rec);

    resU.push(S.yU[t] - p.muU);
    resD.push(S.yD[t] - p.muD);
    if (resU.length > residWindow) {
      resU.shift();
      resD.shift();
    }
  }

  return { sessions, residuals: { resU, resD }, weights, fitted: lastFit };
}

// Projection for the next, unseen session, anchored at a given price (the last
// close or the next open). Features are taken at index n, which uses only the
// completed bars.
function nextBands(S, weights, residuals, anchor) {
  const p = predict(weights, features(S, S.n));
  return bandLevels(anchor, p.muU, p.muD, quantiles(residuals.resU), quantiles(residuals.resD));
}

module.exports = {
  CONFIG, series, features, fit, predict, quantiles, bandLevels,
  inSampleResiduals, walkForward, nextBands,
};
