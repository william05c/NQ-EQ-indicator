// The Pine port's coefficients — one copy, per asset profile.
//
// These are the numbers the TradingView script hardcodes (c0u..c4u, c0d..c4d and
// the six seed quantiles) and that src/pine_sim.js / src/pine_rehearsal.js replay.
// They are re-fitted by `node src/fit_coefficients.js`; when they change, paste
// them into the .pine files and into this table. test/pine.test.js parses the
// .pine sources and fails if the three copies disagree.
'use strict';

const PROFILES = {
  NQ: {
    cU: [-1.694495, 0.755239, -0.125094, 0.262881, -0.034915],
    cD: [-1.692194, 0.571979, 0.075713, 0.067209, 0.153190],
    sU: [-1.393331, 0.244323, 1.137000],
    sD: [-1.743627, 0.274472, 1.427955],
  },
  ES: {
    cU: [-1.460724, 0.681027, 0.497639, 0.180519, -0.399594],
    cD: [-1.449274, 0.532104, 0.621457, 0.162186, -0.335095],
    sU: [-1.478340, 0.200374, 1.202514],
    sD: [-1.798963, 0.234755, 1.412328],
  },
  IXIC: {
    cU: [-1.560655, 0.757907, 0.147927, 0.073320, -0.053215],
    cD: [-1.561902, 0.495297, 0.145741, 0.180904, 0.101781],
    sU: [-1.737729, 0.297207, 1.274199],
    sD: [-2.018891, 0.299511, 1.451093],
  },
};

function profile(name) {
  const p = PROFILES[name];
  if (!p) throw new Error(`unknown Pine profile "${name}" (known: ${Object.keys(PROFILES).join(', ')})`);
  return p;
}

module.exports = { PROFILES, profile };
