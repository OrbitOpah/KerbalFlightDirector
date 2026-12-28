// Burns found by flying them: Newton's method on the velocity after a burn, from what a flight of that velocity gives.
// Its unknowns are the speed and the two angles of the direction: a turn leaves the speed alone, so a step stays near
// the truth. Numbers in, numbers out. No page, no telemetry.

import { add, cross, dot, mul, size, sub, unit } from "./maths.js";

// A flight with the speed this share larger, or with the direction of travel turned by this, rad, shows how what the
// flight gives moves with it. Where so small a change already has no flight, a change this share of it is flown.
const NUDGE = 1e-6;
const NUDGE_FINER = 1e-3;
// A burn is closed in on in this many steps of Newton's method at the most (it takes 1 to 4), and a step that leaves the
// miss larger is halved this many times at the most.
const NEWTON_STEPS = 12;
const HALVINGS = 8;
// The direction a burn moves a swing most easily comes of multiplying by its slopes this many times.
const EASY_ROUNDS = 6;
// A swing on the wrong side is taken across to this share of the wanted size at the least.
const ACROSS_LEAST = 0.1;

// The answer of three equations with three unknowns: the columns of the matrix and its right side. By Cramer's rule.
function solved(first, second, third, right) {
  const whole = dot(first, cross(second, third));
  return [dot(right, cross(second, third)) / whole, dot(first, cross(right, third)) / whole, dot(first, cross(second, right)) / whole];
}

// A velocity at a place with its speed larger by a share and its direction turned by two angles: round the body, and out
// of the plane of the path.
function steered(at, vel, [faster, round, up]) {
  const along = unit(vel);
  const normal = unit(cross(at, vel));
  const turned = add(along, add(mul(cross(normal, along), round), mul(normal, up)));
  return mul(unit(turned), size(vel) * (1 + faster));
}

// What a vector that a flight gives changes by with the speed and with each of the two angles: three columns.
// undefined = a nudged velocity has no flight.
function slopes(at, now, flown, vectorOf) {
  const columnsBy = (nudge) => {
    const columns = [[nudge, 0, 0], [0, nudge, 0], [0, 0, nudge]].map((by) => {
      const there = flown(steered(at, now.vel, by));
      return there && mul(sub(vectorOf(there), vectorOf(now)), 1 / nudge);
    });
    return columns.includes(undefined) ? undefined : columns;
  };
  return columnsBy(NUDGE) ?? columnsBy(NUDGE * NUDGE_FINER);
}

// The flight a step of the three unknowns leads to, the step halved until the miss is the smaller one.
// undefined = no shorter step is nearer either: Newton's method does not get on from here.
function stepped(at, now, flown, step, missOf) {
  for (let share = 1, tries = 0; tries < HALVINGS; share /= 2, tries += 1) {
    const there = flown(steered(at, now.vel, mul(step, share)));
    if (there !== undefined && missOf(there) < missOf(now)) return there;
  }
  return undefined;
}

/**
 * The velocity after a burn that takes a miss of three parts away.
 * @param {number[]} at  the place of the burn, from the body's centre
 * @param {{vel: number[], miss: number[]}} start  a flown velocity to start from
 * @param {(vel: number[]) => {vel: number[], miss: number[]}|undefined} flown  a velocity flown: itself, its miss, and
 *   what the caller keeps with it. undefined = that velocity has no flight
 * @param {number} sharp  a miss under this size ends it
 * @returns {object} what flown() gave for the velocity with the smallest miss found: its size is under `sharp`, or
 *   Newton's method did not get there
 */
export function closeBurn(at, start, flown, sharp) {
  const missOf = (flight) => size(flight.miss);
  let now = start;
  for (let step = 0; step < NEWTON_STEPS && missOf(now) >= sharp; step += 1) {
    const columns = slopes(at, now, flown, (flight) => flight.miss);
    const next = columns && stepped(at, now, flown, mul(solved(columns[0], columns[1], columns[2], now.miss), -1), missOf);
    if (next === undefined) break;
    now = next;
  }
  return now;
}

/**
 * The velocity after a burn that gives a swing the size of 1, on the side a direction points to. Of the many burns that
 * do it, the one with the least change: the swing is pushed the way the burn moves it most easily.
 * @param {number[]} at  the place of the burn, from the body's centre
 * @param {{vel: number[], swing: number[]}} start  a flown velocity to start from
 * @param {(vel: number[]) => {vel: number[], swing: number[]}|undefined} flown  a velocity flown: itself, the swing of
 *   the path it leads to as a vector, and what the caller keeps with it. undefined = that velocity has no flight
 * @param {number[]} [toward]  unit vector: the swing is to have a part along it, not against it. Left out: either side
 * @param {number} sharp  a size this near 1 ends it
 * @returns {object} what flown() gave for the velocity whose swing is nearest that found: within `sharp`, or Newton's
 *   method did not get there
 */
export function sizeBurn(at, start, flown, toward, sharp) {
  // The part of a swing along `toward`. Without a side every swing lies on the right one.
  const alongOf = (swing) => (toward === undefined ? 1 : dot(swing, toward));
  // How far a swing is from the size of 1. Against `toward` it counts by its part along it, so as more than 1 off.
  const missOf = ({ swing }) => {
    const along = alongOf(swing);
    return Math.abs((along > 0 ? size(swing) : along) - 1);
  };
  let now = start;
  for (let step = 0; step < NEWTON_STEPS && missOf(now) >= sharp; step += 1) {
    const columns = slopes(at, now, flown, (flight) => flight.swing);
    if (columns === undefined) break;
    // The direction the burn moves the swing most easily, on the side of `toward` where a side is given.
    let easy = toward ?? unit(columns[0]);
    for (let round = 0; round < EASY_ROUNDS; round += 1) {
      easy = unit(columns.reduce((sum, column) => add(sum, mul(column, dot(column, easy))), [0, 0, 0]));
    }
    // Against `toward` the swing is first taken across, to as much the other way. On the right side a small one is
    // pushed the easy way, and a large one is brought to size as it points.
    const along = alongOf(now.swing);
    const [to, wanted] = along > 0
      ? [unit(add(now.swing, mul(easy, Math.max(0, 1 - size(now.swing))))), 1]
      : [toward, Math.max(-along, ACROSS_LEAST)];
    const slope = columns.map((column) => dot(column, to));
    const next = stepped(at, now, flown, mul(slope, (wanted - dot(now.swing, to)) / dot(slope, slope)), missOf);
    if (next === undefined) break;
    now = next;
  }
  return now;
}
