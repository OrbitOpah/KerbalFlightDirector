// What a vessel that stands on a turning body has of an orbit and of the places round it: when the plane of the orbit
// comes over it and which way to launch into it, the course of a vessel that passes, and the bearing to a place. Numbers
// in, numbers out. No page, no telemetry. Degrees: a longitude counts east, a latitude north, a heading from north over east.

import { fold, overGround } from "./groundtrack.js";
import { DEG, TURN } from "./maths.js";

// The course of a vessel over the ground is read from its places this many s before and after.
const COURSE_OVER_S = 1;

/** A heading as 0 to 360. */
function wrapped(degrees) {
  return (degrees % 360 + 360) % 360;
}

/** The heading from one place on the ground to another along the shortest way, as it is at the first: 0 to 360. */
export function bearingTo(from, to) {
  const east = (to.lon - from.lon) * DEG;
  const north = Math.cos(from.lat * DEG) * Math.sin(to.lat * DEG) - Math.sin(from.lat * DEG) * Math.cos(to.lat * DEG) * Math.cos(east);
  return wrapped(Math.atan2(Math.sin(east) * Math.cos(to.lat * DEG), north) / DEG);
}

/**
 * Which way the vessel of a path flies over the ground at a time: 0 to 360.
 * @param {{turn: number, at: number, period: number}} spin  as overGround() of groundtrack.js takes it
 */
export function courseAt(path, spin, ut) {
  const place = (time) => {
    const [lon, lat] = overGround(path, spin, time);
    return { lon, lat };
  };
  // A bearing holds where it starts, and a course turns along the way, fast near a pole: the mean of the way on and
  // of the way back turned round is the course at the place itself.
  const at = place(ut);
  const on = bearingTo(at, place(ut + COURSE_OVER_S));
  const back = bearingTo(at, place(ut - COURSE_OVER_S)) + 180;
  return wrapped(on + fold(back - on) / 2);
}

/**
 * When a place on the ground is next in the plane of an orbit, and which way the orbit runs over it then. A place further
 * from the equator than the orbit ever gets is never in the plane: the answer is for the time the plane is closest.
 * @param {number[]} normal  of the plane in the frame of the orbit numbers, a unit vector the orbit goes round
 * @param {{turn: number, at: number, period: number}} spin  as overGround() of groundtrack.js takes it
 * @returns {{wait: number, turn: number, heading: number, inPlane: boolean}} wait: s until then. turn: the degrees the
 *   body turns in that time, 0 to 360. heading: the way the orbit runs over the place then, 0 to 360. inPlane: the plane
 *   comes over the place
 */
export function planeOver(normal, spin, place, ut) {
  const lat = place.lat * DEG;
  // The angle of the place round the axis from the direction the orbit numbers count from, rad.
  const now = (place.lon - spin.turn + 360 * (ut - spin.at) / spin.period) * DEG;
  // The sine of the angle from the plane to the place is across * cos(angle - middle) + along.
  const across = Math.cos(lat) * Math.hypot(normal[0], normal[1]);
  const along = Math.sin(lat) * normal[2];
  const middle = Math.atan2(normal[1], normal[0]);
  const inPlane = across > Math.abs(along);
  const half = inPlane ? Math.acos(-along / across) : along > 0 ? Math.PI : 0;
  const way = spin.period < 0 ? -1 : 1;
  // In the plane at two angles a turn, the first to come counts. Never in it: at the one angle where it is closest.
  const turns = (inPlane ? [middle + half, middle - half] : [middle + half])
    .map((angle) => ({ angle, turn: wrapped((angle - now) * way / DEG) }))
    .sort((a, b) => a.turn - b.turn);
  const { angle, turn } = turns[0];

  // The orbit runs along normal x place. East and north at the place, in the same frame.
  const there = [Math.cos(lat) * Math.cos(angle), Math.cos(lat) * Math.sin(angle), Math.sin(lat)];
  const runs = [
    normal[1] * there[2] - normal[2] * there[1], normal[2] * there[0] - normal[0] * there[2], normal[0] * there[1] - normal[1] * there[0],
  ];
  const east = -runs[0] * Math.sin(angle) + runs[1] * Math.cos(angle);
  const north = -runs[0] * Math.sin(lat) * Math.cos(angle) - runs[1] * Math.sin(lat) * Math.sin(angle) + runs[2] * Math.cos(lat);
  return { wait: turn / 360 * Math.abs(spin.period), turn, heading: wrapped(Math.atan2(east, north) / DEG), inPlane };
}

/**
 * The heading to steer from the ground for a flight that is to run a given way once it is in orbit. The ground moves east
 * with the turn of the body, the vessel has that speed before it lifts off, and what it steers adds to it.
 * @param {number} heading  the way the orbit runs over the place, degrees
 * @param {number} orbitSpeed  the speed of a low orbit, m/s
 * @param {number} radius  of the body, m
 * @param {number} period  the s the body takes to turn once, below 0 = it turns west
 * @returns {number} 0 to 360
 */
export function steerFor(heading, lat, orbitSpeed, radius, period) {
  const groundSpeed = TURN * radius * Math.cos(lat * DEG) / period;
  const east = orbitSpeed * Math.sin(heading * DEG) - groundSpeed;
  return wrapped(Math.atan2(east, orbitSpeed * Math.cos(heading * DEG)) / DEG);
}
