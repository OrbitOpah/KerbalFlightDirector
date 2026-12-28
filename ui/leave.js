// The way out of a body's sphere of influence as the game's patched conics fly it: the path from a burn to the edge of the
// sphere and on round the body's parent, for a moon out of its planet's sphere too, and the burn that puts the vessel at a
// place at a time out there. Numbers in, numbers out. No page, no telemetry. m, m/s, rad and s on the game's clock.

import { TURN, add, clamp, closeIn, cross, dot, mul, size, sub, unit } from "./maths.js";
import { anomalyAtRadius } from "./kepler.js";
import { stateAt } from "./relative.js";
import { pathFrom, stateAt as stateOn, timeAt } from "./path.js";
import { closeBurn } from "./shooting.js";

// Lambert's problem is closed in on in this many steps of Newton's method at the most, to this share of its variable.
// It takes 4 to 8.
const LAMBERT_STEPS = 40;
const LAMBERT_SHARP = 1e-12;
// Nearer 0 than this the variable counts as 0: the formulas divide by it, and their series stand in.
const LAMBERT_FLAT = 1e-6;
// The stretch the variable is first looked for on, downward from 0. It is doubled for as long as the answer lies under it.
const LAMBERT_FROM = -2 * TURN;
// A leaving path climbs or dives at the burn by an angle between these, rad: all but straight down, all but straight up.
const CLIMB_LEAST = -1.5;
const CLIMB_MOST = 1.57;
// The direction of travel at the edge of the sphere is met to this, rad.
const LEAVE_SHARP = 1e-9;
// A cosine this far past 1 is rounding, and counts as 1.
const ROUNDING = 1e-9;

// The two functions of Stumpff that Lambert's problem is written with, at a value of its variable.
function stumpff(z) {
  if (z > LAMBERT_FLAT) {
    const root = Math.sqrt(z);
    return [(1 - Math.cos(root)) / z, (root - Math.sin(root)) / (root * z)];
  }
  if (z < -LAMBERT_FLAT) {
    const root = Math.sqrt(-z);
    return [(Math.cosh(root) - 1) / -z, (Math.sinh(root) - root) / (root * -z)];
  }
  return [1 / 2 - z / 24, 1 / 6 - z / 120];
}

/**
 * Lambert's problem: the velocities at two places round a body on the path that takes a set time from the one to the
 * other, in less than one turn. By the universal variable, with Newton's method held between two bounds.
 * @param {number[]} normal  the path goes round on the side this points to
 * @returns {{leave: number[], arrive: number[]}|undefined} m/s at the two places. undefined = no such path: the two
 *   places lie on one line through the body, or the time is not over 0
 */
export function lambert(gm, from, to, time, normal) {
  const r1 = size(from);
  const r2 = size(to);
  // Over 0 on a way of less than half a turn, under 0 on a longer one.
  const side = dot(cross(from, to), normal) < 0 ? -1 : 1;
  const A = side * Math.sqrt(Math.max(0, r1 * r2 + dot(from, to)));
  if (!(Math.abs(A) > ROUNDING * Math.sqrt(r1 * r2)) || !(time > 0)) return undefined;
  const wanted = Math.sqrt(gm) * time;
  // y: over 0 where the variable names a path. off: how far its time is over the time set. slope: what off changes by.
  const pathOf = (z) => {
    const [c, s] = stumpff(z);
    const y = r1 + r2 + A * (z * s - 1) / Math.sqrt(c);
    if (!(y > 0)) return { y };
    const x = Math.sqrt(y / c);
    const slope = Math.abs(z) > LAMBERT_FLAT
      ? x * x * x * ((c - 3 * s / (2 * c)) / (2 * z) + 3 * s * s / (4 * c)) + A / 8 * (3 * s / c * Math.sqrt(y) + A * Math.sqrt(c / y))
      : Math.SQRT2 / 40 * y ** 1.5 + A / 8 * (Math.sqrt(y) + A * Math.sqrt(1 / (2 * y)));
    return { y, off: x * x * x * s + A * Math.sqrt(y) - wanted, slope };
  };

  // The time grows with the variable, and without bound toward a full turn: the answer lies under TURN squared.
  let low = LAMBERT_FROM;
  let high = TURN * TURN;
  while (pathOf(low).off > 0) low *= 2;
  let z = 0;
  let here = pathOf(z);
  for (let step = 0; step < LAMBERT_STEPS; step += 1) {
    // A variable that names no path lies under the answer.
    if (here.off > 0) high = z;
    else low = z;
    let next = z - here.off / here.slope;
    // A step out of the bounds, or from a place without a path: the middle of the bounds.
    if (!(next > low && next < high)) next = (low + high) / 2;
    const moved = Math.abs(next - z);
    z = next;
    here = pathOf(z);
    if (moved < LAMBERT_SHARP * Math.max(1, Math.abs(z))) break;
  }
  if (!(here.y > 0)) return undefined;

  // The Lagrange coefficients of the path: the place at the far end is f times the near one plus g times its velocity.
  const f = 1 - here.y / r1;
  const g = A * Math.sqrt(here.y / gm);
  const gRate = 1 - here.y / r2;
  return { leave: mul(sub(to, mul(from, f)), 1 / g), arrive: mul(sub(mul(to, gRate), from), 1 / g) };
}

/**
 * The path from a place round a body that has a set speed where it leaves the body's sphere of influence, for the angle
 * it climbs by at the place.
 * @param {number} r  the place's distance from the body's centre, m
 * @param {number} climb  rad over level, under 0 for a dive
 * @returns {{turn: number, low: number}|undefined} turn: from the place round to the direction of travel at the edge,
 *   rad. low: its lowest point, m from the centre. undefined = it does not reach the edge
 */
export function leavingPath(body, r, edgeSpeed, climb) {
  // Energy is the same at the place and at the edge.
  const speed = Math.sqrt(edgeSpeed * edgeSpeed + 2 * body.gm * (1 / r - 1 / body.soi));
  const swing = r * speed * Math.cos(climb);
  const wide = swing * swing / body.gm;
  // The eccentricity times the cosine and the sine of the true anomaly at the place.
  const eCos = wide / r - 1;
  const eSin = swing * speed * Math.sin(climb) / body.gm;
  const ecc = Math.hypot(eCos, eSin);
  const cosEdge = (wide / body.soi - 1) / ecc;
  if (!(Math.abs(cosEdge) <= 1 + ROUNDING)) return undefined;
  const atEdge = Math.acos(clamp(cosEdge, -1, 1));
  // The travel at the edge leans away from the line to the centre by the angle of its two parts, round and outward.
  const lean = Math.atan2(swing / body.soi, body.gm / swing * ecc * Math.sin(atEdge));
  return { turn: atEdge - Math.atan2(eSin, eCos) + lean, low: wide / (1 + ecc) };
}

/**
 * The leave problem: the velocity at a place round a body whose path has a set velocity where it leaves the body's sphere
 * of influence. Where on the sphere it leaves is not set.
 * @param {{gm: number, radius: number, soi: number}} body
 * @param {number[]} at  the place, [x, y, z] from the body's centre, m
 * @param {number[]} over  the velocity at the edge of the sphere, against the body, m/s
 * @param {number[]} normal  the path goes round the body on the side this points to
 * @returns {number[]|undefined} m/s. undefined = no path from that place leaves that way, or only through the ground
 */
export function leaveVelocity(body, at, over, normal) {
  const r = size(at);
  const edgeSpeed = size(over);
  const out = mul(at, 1 / r);
  // The path lies in the plane of the place and the way out. turn: from the place round to the way out, as it goes.
  let square = cross(out, over);
  const sine = size(square) / edgeSpeed;
  if (!(sine > ROUNDING)) return undefined;
  let turn = Math.atan2(sine, dot(out, over) / edgeSpeed);
  if (dot(square, normal) < 0) {
    square = mul(square, -1);
    turn = TURN - turn;
  }
  const level = cross(unit(square), out);
  const miss = (climb) => (leavingPath(body, r, edgeSpeed, climb)?.turn ?? NaN) - turn;
  const speed = Math.sqrt(edgeSpeed * edgeSpeed + 2 * body.gm * (1 / r - 1 / body.soi));

  // A path too level has too much swing to reach the edge with that speed. The turn falls as the climb grows, so the
  // answer lies on the climbing stretch or on the diving one, whichever the miss changes its sign on.
  const flattest = Math.acos(Math.min(1, body.soi * edgeSpeed / (r * speed)));
  for (const [low, high] of [[flattest, CLIMB_MOST], [CLIMB_LEAST, -flattest]]) {
    const [offLow, offHigh] = [miss(low), miss(high)];
    if (!(offLow * offHigh <= 0)) continue;
    const climb = closeIn(miss, low, offLow, high, offHigh, LEAVE_SHARP);
    if (climb === undefined) return undefined;
    // A dive that goes under the ground before it comes up is no path.
    if (climb < 0 && leavingPath(body, r, edgeSpeed, climb).low < body.radius) return undefined;
    return add(mul(out, speed * Math.sin(climb)), mul(level, speed * Math.cos(climb)));
  }
  return undefined;
}

/**
 * The patched path of a vessel from a place and a velocity round a body: to the edge of that body's sphere of influence,
 * on round the body it goes round, out of that one's sphere too where it is named, and on round the last one's parent.
 * @param {object[]} spheres  the bodies whose spheres the vessel leaves, from the inside: gm, radius, soi, air, atmo, and
 *   orbit, each one's own orbit with the time `epoch` its mean anomaly is of
 * @param {number} gm  of the body the last of them goes round
 * @returns {{exitAt: number, out: object, leftAt: number, on: object, legs: object[], exits: number[]}|undefined} legs:
 *   the path round each of the bodies and round the last one's parent, as ui/path.js makes them. exits: when it leaves
 *   each sphere. out, exitAt: the first of each. on, leftAt: the last. undefined = it stays inside a sphere
 */
export function pathOut(spheres, gm, at, vel, ut) {
  const legs = [pathFrom(spheres[0].gm, at, vel, ut)];
  const exits = [];
  for (const [index, body] of spheres.entries()) {
    const path = legs[index];
    const edge = anomalyAtRadius(path.sma * (1 - path.ecc), path.ecc, body.soi);
    const exitAt = edge === undefined ? undefined : timeAt(path, edge, path.epoch);
    if (exitAt === undefined) return undefined;
    // A path that comes out of a moon's sphere can dip before it leaves the planet's: through the air or the ground it
    // is no path.
    if (index > 0 && path.mean < 0 && path.sma * (1 - path.ecc) < body.radius + (body.air ? body.atmo : 0)) return undefined;
    const here = stateOn(path, exitAt);
    const own = stateAt(body.orbit, exitAt - body.orbit.epoch);
    legs.push(pathFrom(spheres[index + 1]?.gm ?? gm, add(here.at, own.at), add(here.vel, own.vel), exitAt));
    exits.push(exitAt);
  }
  return { exitAt: exits[0], out: legs[0], leftAt: exits[exits.length - 1], on: legs[legs.length - 1], legs, exits };
}

/**
 * Where the vessel of a path is as it leaves each of its spheres, from the centre of the body that sphere's own body
 * goes round, and when.
 * @param {object} path  as pathOut() gives it
 * @returns {{at: number[], ut: number}[]}
 */
export function exitsOf(path) {
  return path.exits.map((ut, index) => ({ at: stateOn(path.legs[index + 1], ut).at, ut }));
}

/** As exitsOf() gives them, with each body's own place at a time standing in for where the vessel leaves its sphere. */
export function exitsAt(spheres, ut) {
  return spheres.map((body) => ({ at: stateAt(body.orbit, ut - body.orbit.epoch).at, ut }));
}

/**
 * What a vessel has to leave the innermost of some spheres with, to be at a place round the parent of the outermost at
 * a time: Lambert's problem from the outermost sphere, then the leave problem of each sphere from the one inside it.
 * @param {object[]} spheres  as pathOut() takes them
 * @param {{at: number[], ut: number}[]} starts  where the way out of each sphere starts, as exitsOf() gives them
 * @returns {{over: number[], arriving: number[]}|undefined} over: against the innermost body at the edge of its sphere,
 *   m/s. arriving: the velocity at the place. undefined = no such way
 */
export function wayOut(spheres, gm, starts, aim, arrive) {
  const last = spheres.length - 1;
  const way = lambert(gm, starts[last].at, aim, arrive - starts[last].ut, spheres[last].orbit.normal);
  if (way === undefined) return undefined;
  let over = sub(way.leave, stateAt(spheres[last].orbit, starts[last].ut - spheres[last].orbit.epoch).vel);
  for (let index = last; index > 0; index -= 1) {
    // Inside a sphere the vessel goes round the way the body it comes from does.
    const { orbit } = spheres[index - 1];
    const { at, ut } = starts[index - 1];
    const vel = leaveVelocity(spheres[index], at, over, orbit.normal);
    if (vel === undefined) return undefined;
    over = sub(vel, stateAt(orbit, ut - orbit.epoch).vel);
  }
  return { over, arriving: way.arrive };
}

/**
 * The velocity after a burn at a place round a body that puts the vessel at a place round the parent of the last of its
 * spheres at a time, on the patched path. Guessed with wayOut() and the leave problem, then closed in on by flying it.
 * @param {object[]} spheres  as pathOut() takes them
 * @param {{at: number[], vel: number[]}} here  the vessel as the burn begins, against the body
 * @param {number[]} aim  the place round that parent, m
 * @param {number} sharp  the vessel is there when it is this near, m
 * @param {number[]} [over]  a first guess of its velocity at the edge of the first sphere, against the body, m/s. Left
 *   out: what wayOut() asks for from each body's own place
 * @returns {{vel: number[], path: object}|undefined} path: pathOut() of it. undefined = no such burn is found
 */
export function burnTo(spheres, gm, here, ut, aim, arrive, sharp, over) {
  // The path a velocity leaves and how far from the aim the vessel is on it at the time. undefined = it is not on its way.
  const flown = (vel) => {
    const path = pathOut(spheres, gm, here.at, vel, ut);
    if (path === undefined || !(arrive > path.leftAt)) return undefined;
    return { vel, path, miss: sub(stateOn(path.on, arrive).at, aim) };
  };
  const normal = cross(here.at, here.vel);
  const guessed = (edge) => {
    const vel = edge && leaveVelocity(spheres[0], here.at, edge, normal);
    return vel && flown(vel);
  };
  // The guess is flown, and guessed again from where that path leaves its spheres, which is nearer the truth.
  let start = guessed(over ?? wayOut(spheres, gm, exitsAt(spheres, ut), aim, arrive)?.over);
  if (start === undefined) return undefined;
  const again = guessed(wayOut(spheres, gm, exitsOf(start.path), aim, arrive)?.over);
  if (again !== undefined && size(again.miss) < size(start.miss)) start = again;
  const found = closeBurn(here.at, start, flown, sharp);
  return size(found.miss) < sharp ? { vel: found.vel, path: found.path } : undefined;
}
