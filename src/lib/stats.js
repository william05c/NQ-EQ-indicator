// Shared numeric helpers.
//
// One implementation per operation, so a study cannot quietly drift from the
// reference model's arithmetic. These are the exact expressions used by
// src/benchmark.js since the first release; tests/model.test.js pins the
// scorecard that depends on them.
'use strict';

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

const sd = (a) => {
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};

// Nearest-rank quantile. This is the definition the model has always used:
// the residual quantiles are order statistics, not interpolated percentiles.
const quantile = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
};

// Same, but interpolating down. Kept because the oracle-ceiling analysis
// (src/accuracy_limits.js) was written on this convention and its published
// numbers depend on it.
const quantileFloor = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
};

const median = (a) => quantile(a, 0.5);

// Mean of arr[t-w .. t-1]: past bars only. Used by the feature builder.
const trail = (arr, t, w) => {
  const a = arr.slice(Math.max(0, t - w), t);
  return a.length ? mean(a) : 0;
};

const dot = (w, x) => w.reduce((s, wi, i) => s + wi * x[i], 0);

// Ordinary least squares with an intercept column supplied by the caller.
// Gaussian elimination with partial pivoting and a 1e-8 ridge on the diagonal
// (the ridge is part of the published model, not a numerical nicety).
function ols(X, y) {
  const k = X[0].length;
  const A = Array.from({ length: k }, () => new Array(k).fill(0));
  const b = new Array(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let j = 0; j < k; j++) {
      b[j] += X[i][j] * y[i];
      for (let l = 0; l < k; l++) A[j][l] += X[i][j] * X[i][l];
    }
  }
  for (let i = 0; i < k; i++) A[i][i] += 1e-8;
  for (let i = 0; i < k; i++) {
    let p = i;
    for (let j = i + 1; j < k; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j;
    [A[i], A[p]] = [A[p], A[i]];
    [b[i], b[p]] = [b[p], b[i]];
    const piv = A[i][i] || 1e-12;
    for (let j = i; j < k; j++) A[i][j] /= piv;
    b[i] /= piv;
    for (let r = 0; r < k; r++) {
      if (r === i) continue;
      const f = A[r][i];
      for (let j = i; j < k; j++) A[r][j] -= f * A[i][j];
      b[r] -= f * b[i];
    }
  }
  return b;
}

const corr = (a, b) => {
  const ma = mean(a), mb = mean(b);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < a.length; i++) {
    const dx = a[i] - ma, dy = b[i] - mb;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  return sxy / Math.sqrt(sxx * syy);
};

const mae = (a) => mean(a.map((x) => Math.abs(x)));

module.exports = {
  mean, sd, quantile, q: quantile, quantileFloor, qFloor: quantileFloor,
  median, trail, dot, ols, corr, mae,
};
