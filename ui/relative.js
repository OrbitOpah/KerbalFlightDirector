// Two orbits around one body: where each vessel is at a time, how far apart they are, the passes ahead, and the path of
// one as seen from the other. Numbers in, numbers out. No page, no telemetry.
// Angles in rad, lengths in m from the body centre, times in s from now.

import { LOOKS_PER_LAP } from "./constants.js";
import { GOLDEN, TURN, cross, dot, mul } from "./maths.js";
import { anomalyAtRadius, eccentricFromMean, meanAnomaly, orbitAxes, trueFromEccentric } from "./kepler.js";

// A pass is pinned down to this, s. At 2 km/s past each other that is 2 m.
const PASS_SHARP = 0.001;
// The length of an orbit is summed in this many steps of true anomaly. A stretch of it then comes out 0.02 % off at worst,
// up to an eccentricity of 0.6 (held against a numerical flight).
const ARC_STEPS = 360;
// Two orbit normals this close to parallel, as the length of their cross product, count as one plane: it has no nodes.
const ONE_PLANE = 1e-12;
// Passes are looked for until the vessel has gained one full turn on the target, and for this many of its laps at most:
// two orbits of nearly one period take forever to gain a turn.
const LAPS_MOST = 50;
// Past that the search goes on for this many laps, so a table of the passes has one after the closest.
const LAPS_MORE = 2;
// A pass has a number of two digits at most.
const PASSES_MOST = 99;

/**
 * One closed orbit, ready to be asked where its vessel is.
 * @param {object} elements  sma in m, ecc, inc, lan, argPe and nu (the true anomaly now) in rad, n = mean motion in rad/s
 */
export function orbitOf({ sma, ecc, inc, lan, argPe, nu, n }) {
  const { toPe, across } = orbitAxes(inc, lan, argPe);
  return {
    sma, ecc, n, toPe, across,
    // Square to the plane, on the side from which the vessel is seen to go round counter-clockwise.
    normal: cross(toPe, across),
    // Mean anomaly now.
    mean: meanAnomaly(ecc, nu),
    // The two half axes as vectors: a place on the ellipse is long x (cos E - ecc) + wide x sin E.
    long: mul(toPe, sma),
    wide: mul(across, sma * Math.sqrt(1 - ecc * ecc)),
  };
}

/**
 * The orbit of a closed path of path.js, as orbitOf() makes one, with its now at a game time.
 * @param {object} path  pathOf() or pathFrom() of path.js: an ellipse
 */
export function orbitOfPath(path, ut) {
  return {
    sma: path.sma, ecc: path.ecc, n: path.n, toPe: path.toPe, across: path.across, normal: path.normal,
    mean: path.mean + path.n * (ut - path.epoch),
    long: mul(path.toPe, path.sma),
    wide: mul(path.across, path.sma * Math.sqrt(1 - path.ecc * path.ecc)),
  };
}

/**
 * True for an ellipse whose vessel comes round: its highest point lies inside the sphere of influence of the body.
 * @param {number|undefined} soi  the radius of that sphere, m. undefined = none known: every ellipse comes round
 */
export function comesRound(sma, ecc, soi) {
  return sma > 0 && ecc >= 0 && ecc < 1 && !(sma * (1 + ecc) > soi);
}

/**
 * Where the vessel of an orbit is.
 * @param {number} t  s from now
 * @returns {{at: number[], r: number, nu: number}} place [x, y, z], distance from the centre, true anomaly with whole turns kept
 */
function placeAt(orbit, t) {
  const E = eccentricFromMean(orbit.ecc, orbit.mean + orbit.n * t);
  const along = Math.cos(E) - orbit.ecc;
  const side = Math.sin(E);
  return {
    at: [0, 1, 2].map((i) => orbit.long[i] * along + orbit.wide[i] * side),
    r: orbit.sma * (1 - orbit.ecc * Math.cos(E)),
    nu: trueFromEccentric(orbit.ecc, E),
  };
}

/**
 * Where the vessel of an orbit is and how it moves.
 * @param {number} t  s from now
 * @returns {{at: number[], vel: number[]}} place [x, y, z] in m, velocity in m/s
 */
export function stateAt(orbit, t) {
  const E = eccentricFromMean(orbit.ecc, orbit.mean + orbit.n * t);
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  // rad/s the eccentric anomaly turns at.
  const turning = orbit.n / (1 - orbit.ecc * cosE);
  return {
    at: [0, 1, 2].map((i) => orbit.long[i] * (cosE - orbit.ecc) + orbit.wide[i] * sinE),
    vel: [0, 1, 2].map((i) => (orbit.wide[i] * cosE - orbit.long[i] * sinE) * turning),
  };
}

// The square of the distance between the two vessels at a time. The search asks thousands of times per update,
// so this makes no objects.
function gapSquared(a, b, t) {
  const Ea = eccentricFromMean(a.ecc, a.mean + a.n * t);
  const Eb = eccentricFromMean(b.ecc, b.mean + b.n * t);
  const alongA = Math.cos(Ea) - a.ecc;
  const sideA = Math.sin(Ea);
  const alongB = Math.cos(Eb) - b.ecc;
  const sideB = Math.sin(Eb);
  let sum = 0;
  for (let i = 0; i < 3; i += 1) {
    const apart = a.long[i] * alongA + a.wide[i] * sideA - b.long[i] * alongB - b.wide[i] * sideB;
    sum += apart * apart;
  }
  return sum;
}

/** The lowest point of the distance between two times that bracket one dip. Golden section search. */
function sharpen(a, b, low, high) {
  let left = high - GOLDEN * (high - low);
  let right = low + GOLDEN * (high - low);
  let atLeft = gapSquared(a, b, left);
  let atRight = gapSquared(a, b, right);
  while (high - low > PASS_SHARP) {
    if (atLeft < atRight) {
      high = right;
      right = left;
      atRight = atLeft;
      left = high - GOLDEN * (high - low);
      atLeft = gapSquared(a, b, left);
    } else {
      low = left;
      left = right;
      atLeft = atRight;
      right = low + GOLDEN * (high - low);
      atRight = gapSquared(a, b, right);
    }
  }
  const at = (low + high) / 2;
  return { at, sep: Math.sqrt(gapSquared(a, b, at)) };
}

// How fast the square of the distance between the two vessels changes at a time, halved: under 0 while they close in.
// Makes no objects, for the reason gapSquared makes none.
function closing(a, b, t) {
  const Ea = eccentricFromMean(a.ecc, a.mean + a.n * t);
  const Eb = eccentricFromMean(b.ecc, b.mean + b.n * t);
  const cosA = Math.cos(Ea);
  const sinA = Math.sin(Ea);
  const cosB = Math.cos(Eb);
  const sinB = Math.sin(Eb);
  // rad/s each eccentric anomaly turns at.
  const turnA = a.n / (1 - a.ecc * cosA);
  const turnB = b.n / (1 - b.ecc * cosB);
  let sum = 0;
  for (let i = 0; i < 3; i += 1) {
    const apart = a.long[i] * (cosA - a.ecc) + a.wide[i] * sinA - b.long[i] * (cosB - b.ecc) - b.wide[i] * sinB;
    const parting = (a.wide[i] * cosA - a.long[i] * sinA) * turnA - (b.wide[i] * cosB - b.long[i] * sinB) * turnB;
    sum += apart * parting;
  }
  return sum;
}

/**
 * The passes ahead: each time the distance between the two vessels stops shrinking and starts growing.
 * @param {number} until  s from now, where the search ends. A pass may lie up to one look past it.
 * @param {number} most   the search also ends after this many passes
 * @returns {{at: number, sep: number}[]} in time order: s from now, and m apart
 */
export function passesAhead(a, b, until, most) {
  const look = Math.min(TURN / a.n, TURN / b.n) / LOOKS_PER_LAP;
  const found = [];
  let closingIn = closing(a, b, 0) < 0;
  for (let i = 1; (i - 1) * look < until && found.length < most; i += 1) {
    const stillClosing = closing(a, b, i * look) < 0;
    if (closingIn && !stillClosing) found.push(sharpen(a, b, (i - 1) * look, i * look));
    closingIn = stillClosing;
  }
  return found;
}

/** The closest approach as its place in the passes: the closest of those inside the turn. -1 = none. */
function litPass(passes, turn) {
  let lit = -1;
  passes.forEach((pass, i) => {
    if (pass.at <= turn && (lit < 0 || pass.sep < passes[lit].sep)) lit = i;
  });
  return lit;
}

/**
 * The passes of two vessels that can meet, and which of them is their closest approach: the closest one before the
 * vessel has gained a full turn on the target.
 * @param {number} last  s from now: the search ends here, where a path meets the ground
 * @param {boolean} arrived  the vessel is at rest next to the target: no pass is looked for
 * @returns {{passes: {at: number, sep: number}[], lit: number, turn: number}} lit: the place of the closest approach in
 *   passes, -1 = none. turn: the s the full turn takes
 */
export function meetingPasses(vessel, target, last, arrived) {
  const lap = TURN / vessel.n;
  // rad/s the vessel gains on the target, either way round.
  const gain = Math.abs(vessel.n - target.n);
  const turn = Math.min(gain > 0 ? TURN / gain : Infinity, LAPS_MOST * lap);
  // The two orbits are nearly one then, and their passes lie hours away with nothing between them: none is shown.
  const passes = arrived ? [] : passesAhead(vessel, target, Math.min(turn + LAPS_MORE * lap, last), PASSES_MOST)
    .filter((pass) => pass.at < last);
  return { passes, lit: litPass(passes, turn), turn };
}

/** The angle between the planes of two orbits, rad. */
export function planeAngle(a, b) {
  const line = cross(a.normal, b.normal);
  // atan2 and not acos: near 0 the cosine is flat, and a hundredth of a degree would drown in rounding.
  return Math.atan2(Math.hypot(line[0], line[1], line[2]), dot(a.normal, b.normal));
}

/**
 * What it costs to get from one orbit onto another by rule of thumb, m/s: half an ellipse between two round orbits of
 * their sizes, with the plane turned at the end of it where that is cheaper.
 * @param {number} from  the semi-major axis of the orbit the vessel is on, m
 * @param {number} to  that of the other orbit, m
 * @param {number} angle  between the two planes, rad
 */
export function costToMeet(gm, from, to, angle) {
  const between = (from + to) / 2;
  const roundFrom = Math.sqrt(gm / from);
  const roundTo = Math.sqrt(gm / to);
  const leaving = Math.sqrt(gm * (2 / from - 1 / between));
  const arriving = Math.sqrt(gm * (2 / to - 1 / between));
  // A burn that turns the plane as well: the third side of the triangle of the speed before it and the speed after it.
  const turned = (before, after) => Math.sqrt(before * before + after * after - 2 * before * after * Math.cos(angle));
  return Math.min(turned(roundFrom, leaving) + Math.abs(roundTo - arriving), Math.abs(roundFrom - leaving) + turned(arriving, roundTo));
}

/**
 * True anomaly on orbit a where its vessel goes up through the plane of orbit b, to the side b's normal points to.
 * Half a turn on it comes back down. undefined for two orbits in one plane.
 */
export function ascendingNode(a, b) {
  const line = cross(b.normal, a.normal);
  if (Math.hypot(line[0], line[1], line[2]) < ONE_PLANE) return undefined;
  return Math.atan2(dot(line, a.across), dot(line, a.toPe));
}

/** Seconds until the vessel of an orbit is next at a true anomaly: 0 up to one lap. */
export function timeTo(orbit, nu) {
  const ahead = meanAnomaly(orbit.ecc, nu) - orbit.mean;
  return ((ahead % TURN + TURN) % TURN) / orbit.n;
}

/**
 * When the path of an orbit meets the ground, s: [since it came up, until it goes back in].
 * [Infinity, Infinity] for a path that stays clear. undefined for one that never leaves the ground.
 */
export function groundTimes(orbit, bodyR) {
  const peR = orbit.sma * (1 - orbit.ecc);
  if (peR >= bodyR) return [Infinity, Infinity];
  const up = anomalyAtRadius(peR, orbit.ecc, bodyR);
  if (up === undefined) return undefined;
  return [TURN / orbit.n - timeTo(orbit, up), timeTo(orbit, -up)];
}

/**
 * The place of vessel a as seen from vessel b: how far behind b it is, measured along b's orbit, and how far below.
 * @param {number} anchor  s from now. At that time a counts as less than half a lap from b; from there the laps add up.
 * @returns {(t: number) => number[]} for a time in s from now: [m behind, m below]. Ahead and above are negative.
 */
export function seenFrom(a, b, anchor) {
  // lengths[i] = the length of b's orbit from Pe to the true anomaly i x step, m. Trapezium rule on ds/dnu.
  const step = TURN / ARC_STEPS;
  const p = b.sma * (1 - b.ecc * b.ecc);
  const perRad = (nu) => {
    const k = 1 + b.ecc * Math.cos(nu);
    return p / k * Math.hypot(1, b.ecc * Math.sin(nu) / k);
  };
  const lengths = [0];
  for (let i = 1; i <= ARC_STEPS; i += 1) {
    lengths.push(lengths[i - 1] + step * (perRad((i - 1) * step) + perRad(i * step)) / 2);
  }
  const lap = lengths[ARC_STEPS];
  const lengthTo = (nu) => {
    const turns = Math.floor(nu / TURN);
    const spot = (nu - turns * TURN) / step;
    const i = Math.min(Math.floor(spot), ARC_STEPS - 1);
    return turns * lap + lengths[i] + (lengths[i + 1] - lengths[i]) * (spot - i);
  };

  // Where a place lies on b's orbit when it is dropped straight into b's plane: a true anomaly, -pi to pi.
  const dropped = (place) => Math.atan2(dot(place.at, b.across), dot(place.at, b.toPe));
  // That angle runs with a's own true anomaly, or against it when a goes round the other way. So a's whole turns
  // can be counted on a's angle, and the dropped angle only has to say where in the turn.
  const way = dot(a.normal, b.normal) < 0 ? -1 : 1;
  const start = placeAt(a, 0);
  const startDropped = dropped(start);
  const onOrbit = (place) => {
    const guide = startDropped + way * (place.nu - start.nu);
    const off = dropped(place) - guide;
    return guide + off - TURN * Math.round(off / TURN);
  };

  const turns = Math.round((placeAt(b, anchor).nu - onOrbit(placeAt(a, anchor))) / TURN);
  return (t) => {
    const mine = placeAt(a, t);
    const theirs = placeAt(b, t);
    return [lengthTo(theirs.nu) - lengthTo(onOrbit(mine) + turns * TURN), theirs.r - mine.r];
  };
}
