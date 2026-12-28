// Two-body maths for one orbit: ellipse or hyperbola. Numbers in, numbers out. No page, no telemetry.
// Angles in rad, lengths in m, measured from the body centre.

import { TURN } from "./maths.js";

// Kepler's equation is solved until a step moves the answer less than this, rad, and in no more steps than this.
// It takes 3 to 6.
const SOLVED = 1e-13;
const STEPS_MOST = 50;

/**
 * True anomaly at which the path is a given distance from the body centre, on the way out.
 * The way in is the same angle with a minus.
 * @returns {number|undefined} 0 to pi. undefined = the path never gets there.
 */
export function anomalyAtRadius(peR, ecc, r) {
  // The orbit equation r = p / (1 + e cos nu) turned around, with p = peR (1 + e).
  const cos = (peR * (1 + ecc) / r - 1) / ecc;
  // Below Pe, above Ap, or a perfect circle (division by 0): no crossing. NaN fails both tests too.
  if (!(cos >= -1 && cos <= 1)) return undefined;
  return Math.acos(cos);
}

/**
 * Eccentric anomaly of an ellipse at a true anomaly: the same place, as an angle from the
 * centre of the ellipse and not from the body. 0..2pi in gives 0..2pi out, -pi..pi gives -pi..pi.
 */
export function eccentricAnomaly(ecc, nu) {
  // atan2 and half angles keep the right half turn. The textbook acos form loses it.
  return 2 * Math.atan2(Math.sqrt(1 - ecc) * Math.sin(nu / 2), Math.sqrt(1 + ecc) * Math.cos(nu / 2));
}

/**
 * Mean anomaly at a true anomaly. Divided by the mean motion it is the time since periapsis.
 * Signed on a hyperbola: negative before periapsis.
 */
export function meanAnomaly(ecc, nu) {
  // Kepler's equation for the ellipse.
  if (ecc < 1) {
    const E = eccentricAnomaly(ecc, nu);
    return E - ecc * Math.sin(E);
  }
  // Kepler's equation for the hyperbola. It goes to infinity at the asymptote.
  const F = 2 * Math.atanh(Math.sqrt((ecc - 1) / (ecc + 1)) * Math.tan(nu / 2));
  return ecc * Math.sinh(F) - F;
}

/**
 * Eccentric anomaly of an ellipse at a mean anomaly: Kepler's equation solved. The whole turns in the mean anomaly
 * come back in the answer, so a time that runs on gives an angle that runs on.
 */
export function eccentricFromMean(ecc, mean) {
  const turns = Math.round(mean / TURN);
  // Folded into -pi..pi, where the answer lies between m - ecc and m + ecc.
  const m = mean - turns * TURN;
  let low = m - ecc;
  let high = m + ecc;
  let E = m + ecc * Math.sin(m);
  // Newton's method. A step that leaves the bracket is replaced by its middle: near Pe of a long ellipse the slope is almost 0.
  for (let i = 0; i < STEPS_MOST; i += 1) {
    const miss = E - ecc * Math.sin(E) - m;
    if (miss > 0) high = E;
    else low = E;
    let next = E - miss / (1 - ecc * Math.cos(E));
    if (!(next > low && next < high)) next = (low + high) / 2;
    const moved = Math.abs(next - E);
    E = next;
    if (moved < SOLVED) break;
  }
  return E + turns * TURN;
}

/**
 * Hyperbolic anomaly at a mean anomaly: Kepler's equation for the hyperbola solved. Negative before periapsis.
 */
export function hyperbolicFromMean(ecc, mean) {
  const m = Math.abs(mean);
  // The answer lies between these two: sinh F is never below F, so ecc sinh F - F lies between (ecc - 1) sinh F and ecc sinh F.
  let low = Math.asinh(m / ecc);
  let high = Math.asinh(m / (ecc - 1));
  let F = high;
  // Newton's method, held in the bracket as for the ellipse. From the high end it closes in without stepping over.
  for (let i = 0; i < STEPS_MOST; i += 1) {
    const miss = ecc * Math.sinh(F) - F - m;
    if (miss > 0) high = F;
    else low = F;
    let next = F - miss / (ecc * Math.cosh(F) - 1);
    if (!(next > low && next < high)) next = (low + high) / 2;
    const moved = Math.abs(next - F);
    F = next;
    if (moved < SOLVED) break;
  }
  return mean < 0 ? -F : F;
}

/** True anomaly at an eccentric anomaly of an ellipse, whole turns kept. */
export function trueFromEccentric(ecc, E) {
  const turns = Math.round(E / TURN);
  const e = E - turns * TURN;
  return 2 * Math.atan2(Math.sqrt(1 + ecc) * Math.sin(e / 2), Math.sqrt(1 - ecc) * Math.cos(e / 2)) + turns * TURN;
}

/** True anomaly at a hyperbolic anomaly: between the two asymptotes, negative before periapsis. */
export function trueFromHyperbolic(ecc, F) {
  return 2 * Math.atan2(Math.sqrt(ecc + 1) * Math.sinh(F / 2), Math.sqrt(ecc - 1) * Math.cosh(F / 2));
}

/**
 * Two unit vectors that span the plane of an orbit, in the frame its elements are given in: toward Pe, and a quarter turn
 * on along the orbit. Angles in rad.
 */
export function orbitAxes(inc, lan, argPe) {
  const cosLan = Math.cos(lan);
  const sinLan = Math.sin(lan);
  const cosArg = Math.cos(argPe);
  const sinArg = Math.sin(argPe);
  const cosInc = Math.cos(inc);
  const sinInc = Math.sin(inc);
  return {
    toPe: [cosLan * cosArg - sinLan * sinArg * cosInc, sinLan * cosArg + cosLan * sinArg * cosInc, sinArg * sinInc],
    across: [-cosLan * sinArg - sinLan * cosArg * cosInc, -sinLan * sinArg + cosLan * cosArg * cosInc, cosArg * sinInc],
  };
}
