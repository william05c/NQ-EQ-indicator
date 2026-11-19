// Special functions shared by the nowcast scripts and the backtest report.
//
// A&S 7.1.26 polynomial for erf; Phi(x) = 0.5*(1 + erf(x/sqrt(2))). The
// 1/sqrt(2) scaling is load-bearing: without it every tail probability is
// understated (see the normCdf check in src/pine_lint.js).
'use strict';

function erf(x) {
  const s = Math.sign(x);
  x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  return s * (1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x));
}

const phi = (x) => 0.5 * (1 + erf(x / Math.SQRT2));

module.exports = { erf, phi };
