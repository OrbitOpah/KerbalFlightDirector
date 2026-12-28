// The burns of the node buttons, each as the game's manoeuvre node takes it. Of a rendezvous: into the target's plane, onto
// a transfer that meets the target, and to a stop next to it. Of NODE's Make node: at an apsis for the height of the other
// one, and into a plane. Numbers in, numbers out. Orbits as relative.js makes them. Times in s from now, burns in m/s.

import { LOOKS_PER_LAP } from "./constants.js";
import { TURN, add, cross, dot, mul, size, sub, unit } from "./maths.js";
import { meanAnomaly } from "./kepler.js";
import { inNodeFrame } from "./path.js";
import { stateAt } from "./relative.js";

// The gate is pinned down to this, s.
const GATE_SHARP = 0.01;

/** How fast the two vessels move against each other at a time, m/s. */
export function speedApart(a, b, t) {
  const apart = sub(stateAt(a, t).vel, stateAt(b, t).vel);
  return Math.hypot(apart[0], apart[1], apart[2]);
}

/**
 * The burn that turns the path of vessel a into the plane of orbit b. Speed and climb stay, so the shape of the orbit does.
 * @param {number} at  when a crosses the plane of b
 * @returns {{radial: number, normal: number, prograde: number}}
 */
export function planeBurn(a, b, at) {
  return planeTurn(stateAt(a, at), b.normal);
}

/**
 * The burn that turns a vessel's path into a plane, where the path crosses it. Speed and climb stay.
 * @param {{at: number[], vel: number[]}} here  the vessel as the burn begins
 * @param {number[]} normal  of the plane. The vessel then goes round counter-clockwise as seen from the side it points to
 * @returns {{radial: number, normal: number, prograde: number}}
 */
export function planeTurn(here, normal) {
  const out = unit(here.at);
  const climb = dot(here.vel, out);
  const level = sub(here.vel, mul(out, climb));
  // Level with the ground and in the plane.
  const along = unit(cross(normal, out));
  const wanted = add(mul(out, climb), mul(along, Math.hypot(level[0], level[1], level[2])));
  return inNodeFrame(here, sub(wanted, here.vel));
}

/**
 * The burn at an apsis that puts the other apsis at a distance from the centre. Its own distance for a round orbit.
 * @param {number} gm  of the body, m3/s2
 * @param {{at: number[], vel: number[]}} here  the vessel at the apsis
 * @param {number} other  m from the centre
 * @returns {{radial: number, normal: number, prograde: number}}
 */
export function apsisBurn(gm, here, other) {
  const r = size(here.at);
  // Vis-viva on the orbit with these two apsides. The vessel flies level at an apsis, so the burn is along its way.
  const speed = Math.sqrt(2 * gm * other / (r * (r + other)));
  return { radial: 0, normal: 0, prograde: speed - size(here.vel) };
}

/**
 * The burn that leaves vessel a with no speed against vessel b.
 * @param {number} at  when the two pass each other
 * @returns {{radial: number, normal: number, prograde: number}}
 */
export function brakeBurn(a, b, at) {
  const here = stateAt(a, at);
  return inNodeFrame(here, sub(stateAt(b, at).vel, here.vel));
}

// s from a time until the vessel of an orbit is at a true anomaly, before or after, whichever is nearer: -half a lap to +half.
function nearestTime(orbit, nu, from) {
  const lap = TURN / orbit.n;
  const ahead = (meanAnomaly(orbit.ecc, nu) - orbit.mean - orbit.n * from) / orbit.n;
  return ahead - lap * Math.round(ahead / lap);
}

/**
 * The first burn of vessel a that meets vessel b: at the gate, onto half an ellipse from where a is then to the point of
 * b's orbit straight across the body, timed so that b is there as a arrives. Exact for two orbits in one plane.
 * @param {number} until  no gate is looked for past it
 * @returns {{at: number, radial: number, normal: number, prograde: number}|undefined} undefined = no gate that soon
 */
export function transferBurn(a, b, until) {
  // The body's GM, from the vessel's own orbit.
  const mu = a.n * a.n * a.sma ** 3;
  const targetLap = TURN / b.n;
  // The transfer that starts at a time. late: s the target still needs to the meeting point when the vessel gets there.
  const plan = (t) => {
    const here = stateAt(a, t);
    const r1 = Math.hypot(here.at[0], here.at[1], here.at[2]);
    // The true anomaly on b's orbit straight across the body from the vessel, and how far out b is there.
    const nu = Math.atan2(-dot(here.at, b.across), -dot(here.at, b.toPe));
    const r2 = b.sma * (1 - b.ecc * b.ecc) / (1 + b.ecc * Math.cos(nu));
    const flight = Math.PI * Math.sqrt(((r1 + r2) / 2) ** 3 / mu);
    return { here, r1, r2, late: nearestTime(b, nu, t + flight) };
  };

  const look = Math.min(TURN / a.n, targetLap) / LOOKS_PER_LAP;
  let before = plan(0).late;
  for (let i = 1; (i - 1) * look < until; i += 1) {
    const here = plan(i * look).late;
    // A change of sign near 0 is the gate. One near half a lap is only the target coming round once more.
    const near = Math.abs(before) < targetLap / 4 && Math.abs(here) < targetLap / 4;
    if (near && (before > 0) !== (here > 0)) return burnAtGate(a, plan, (i - 1) * look, i * look, mu);
    before = here;
  }
  return undefined;
}

// Halves the stretch that holds the gate until it is sharp, then works out the burn there.
function burnAtGate(a, plan, from, to, mu) {
  let low = from;
  let high = to;
  const lateAtLow = plan(low).late > 0;
  while (high - low > GATE_SHARP) {
    const middle = (low + high) / 2;
    if ((plan(middle).late > 0) === lateAtLow) low = middle;
    else high = middle;
  }
  const at = (low + high) / 2;
  const { here, r1, r2 } = plan(at);
  // The speed that makes this place one end of the half ellipse, level with the ground, the way the vessel goes round.
  const speed = Math.sqrt(mu * (2 / r1 - 2 / (r1 + r2)));
  const wanted = mul(unit(cross(a.normal, here.at)), speed);
  return { at, ...inNodeFrame(here, sub(wanted, here.vel)) };
}
