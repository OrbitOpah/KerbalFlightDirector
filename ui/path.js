// One stretch of a flight path round one body, as the plugin's pack kfdp.plan gives a patch: where the vessel is on it at a
// time, when it is at a place on it, the lap or path a burn leaves it on, and a path between two. Ellipse or hyperbola.
// Numbers in, numbers out. Angles in rad, lengths in m from the body centre, times in s on the game's clock.

import { DEG, TURN, add, cross, dot, mul, size, sub, unit } from "./maths.js";
import {
  eccentricFromMean, hyperbolicFromMean, meanAnomaly, orbitAxes, trueFromEccentric, trueFromHyperbolic,
} from "./kepler.js";

// A path with less eccentricity than this counts as a circle: it has no lowest point to count its angles from.
const ROUND_UNDER = 1e-9;
// The normal of the equator in the frame of the elements: inclination is counted from it.
export const EQUATOR = [0, 0, 1];

/**
 * One patch of the pack, ready to be asked where its vessel is.
 * @param {object} patch  gm in m3/s2, sma in m (below 0 on a hyperbola), inc, lan and argPe in degrees, mean = the mean
 *   anomaly in rad at the time epoch
 */
export function pathOf({ gm, sma, ecc, inc, lan, argPe, mean, epoch }) {
  const { toPe, across } = orbitAxes(inc * DEG, lan * DEG, argPe * DEG);
  return {
    gm, sma, ecc, toPe, across, mean, epoch,
    // Square to the plane, on the side from which the vessel is seen to go round counter-clockwise.
    normal: cross(toPe, across),
    // Mean motion, rad/s.
    n: Math.sqrt(gm / Math.abs(sma) ** 3),
  };
}

/**
 * The path a vessel flies from a place with a velocity, as pathOf() makes one.
 * @param {number} epoch  the game time of that place
 */
export function pathFrom(gm, at, vel, epoch) {
  const r = Math.hypot(at[0], at[1], at[2]);
  const swing = cross(at, vel);
  // The eccentricity vector: it points to Pe and is as long as the eccentricity.
  const lean = add(mul(cross(vel, swing), 1 / gm), mul(at, -1 / r));
  const ecc = Math.hypot(lean[0], lean[1], lean[2]);
  const normal = unit(swing);
  // On a circle the place itself stands in for Pe.
  const toPe = ecc < ROUND_UNDER ? mul(at, 1 / r) : mul(lean, 1 / ecc);
  const across = cross(normal, toPe);
  // Vis-viva turned around. Below 0 on a hyperbola.
  const sma = 1 / (2 / r - dot(vel, vel) / gm);
  const nu = Math.atan2(dot(at, across), dot(at, toPe));
  return { gm, sma, ecc, toPe, across, normal, mean: meanAnomaly(ecc, nu), epoch, n: Math.sqrt(gm / Math.abs(sma) ** 3) };
}

/**
 * A path part of the way from one path to another: the path flown from a place and a velocity between those the two
 * have at one time. Not from numbers between those of the two orbits: on a round orbit their angles jump.
 * @param {number} share  0 = the first path, 1 = the second
 * @param {number} ut  the game time the two are held against each other at
 */
export function pathBetween(from, to, share, ut) {
  if (share >= 1) return to;
  const a = stateAt(from, ut);
  const b = stateAt(to, ut);
  const mix = (one, other) => add(mul(one, 1 - share), mul(other, share));
  return pathFrom(to.gm, mix(a.at, b.at), mix(a.vel, b.vel), ut);
}

/**
 * How far two paths are apart at a time: the distance between their vessels as a share of the distance to the body, or
 * the difference of their velocities as a share of the speed of a round orbit there, whichever is more.
 */
export function pathsApart(one, other, ut) {
  const a = stateAt(one, ut);
  const b = stateAt(other, ut);
  const far = size(b.at);
  return Math.max(size(sub(b.at, a.at)) / far, size(sub(b.vel, a.vel)) / Math.sqrt(other.gm / far));
}

/** The normal of the plane of an orbit with that inclination and ascending node, rad, in the frame of the elements. */
export function planeNormal(inc, lan) {
  const { toPe, across } = orbitAxes(inc, lan, 0);
  return cross(toPe, across);
}

/**
 * Where the vessel of a path is and how it moves.
 * @param {number} ut  on the game's clock
 * @returns {{at: number[], vel: number[]}} place [x, y, z] in m, velocity in m/s
 */
export function stateAt(path, ut) {
  const mean = path.mean + path.n * (ut - path.epoch);
  const nu = path.ecc < 1
    ? trueFromEccentric(path.ecc, eccentricFromMean(path.ecc, mean))
    : trueFromHyperbolic(path.ecc, hyperbolicFromMean(path.ecc, mean));
  // The semi-latus rectum. Above 0 on a hyperbola too: there sma and 1 - ecc2 are both below 0.
  const wide = path.sma * (1 - path.ecc * path.ecc);
  const r = wide / (1 + path.ecc * Math.cos(nu));
  const speed = Math.sqrt(path.gm / wide);
  return {
    at: add(mul(path.toPe, r * Math.cos(nu)), mul(path.across, r * Math.sin(nu))),
    vel: add(mul(path.toPe, -speed * Math.sin(nu)), mul(path.across, speed * (path.ecc + Math.cos(nu)))),
  };
}

/**
 * When the vessel of a path is at a true anomaly: the first time at or after a given one.
 * @returns {number|undefined} on the game's clock. undefined = a hyperbola that is past that place, or never gets there
 */
export function timeAt(path, nu, from) {
  // A hyperbola ends at its two asymptotes.
  if (path.ecc >= 1 && 1 + path.ecc * Math.cos(nu) <= 0) return undefined;
  const at = path.epoch + (meanAnomaly(path.ecc, nu) - path.mean) / path.n;
  if (path.ecc >= 1) return at >= from ? at : undefined;
  const lap = TURN / path.n;
  return at + lap * Math.ceil((from - at) / lap);
}

// The vessel's own radial-out, normal and prograde direction at a moment.
// The game's node counts normal toward r x v and radial away from the body. Seen in the game, with nodes of this page.
function nodeFrame(here) {
  const prograde = unit(here.vel);
  const normal = unit(cross(here.at, here.vel));
  return { radial: cross(prograde, normal), normal, prograde };
}

/**
 * A change of velocity as the game's manoeuvre node takes it.
 * @param {{at: number[], vel: number[]}} here  the vessel as the burn begins
 * @param {number[]} burn  [x, y, z] in m/s
 * @returns {{radial: number, normal: number, prograde: number}}
 */
export function inNodeFrame(here, burn) {
  const frame = nodeFrame(here);
  return { radial: dot(burn, frame.radial), normal: dot(burn, frame.normal), prograde: dot(burn, frame.prograde) };
}

/** The other way round: the three parts of a node as one change of velocity [x, y, z], m/s. */
export function outOfNodeFrame(here, node) {
  const frame = nodeFrame(here);
  return add(add(mul(frame.radial, node.radial), mul(frame.normal, node.normal)), mul(frame.prograde, node.prograde));
}

/**
 * The lap a vessel flies from a place with a velocity.
 * @returns {{period: number|undefined, peR: number}} s for one lap, undefined on a path that does not close, and the
 *   periapsis in m from the centre
 */
export function lapFrom(gm, at, vel) {
  const r = Math.hypot(at[0], at[1], at[2]);
  // Vis-viva turned around. Below 0 on a hyperbola.
  const sma = 1 / (2 / r - dot(vel, vel) / gm);
  const swing = cross(at, vel);
  const wide = dot(swing, swing) / gm;
  // Rounding can take a circle a hair below 0 here.
  const ecc = Math.sqrt(Math.max(0, 1 - wide / sma));
  return { period: sma > 0 ? TURN * Math.sqrt(sma ** 3 / gm) : undefined, peR: wide / (1 + ecc) };
}
