// The maths of the XFER window: what a trip from an orbit to a low orbit round another body costs by rule of thumb, when
// the two bodies stand right for it, the node to a moon of the body the vessel goes round, and whether its plane has to be
// matched to that moon's first. Patched conics: a burn takes no time. m, m/s, rad and s on the game's clock.

import { GOLDEN, TURN, add, closeIn, cross, dot, mul, unit } from "./maths.js";
import { meanAnomaly } from "./kepler.js";
import { ascendingNode, orbitOf, planeAngle, stateAt, timeTo } from "./relative.js";
import { planeBurn } from "./burns.js";
import { pathFrom, stateAt as stateOn } from "./path.js";

// A low orbit stands this far over the top of the air, m.
const LOW_OVER_AIR_M = 10000;
// Without air it stands this share of the body's radius over the ground, and LOW_LEAST_M at the least: no key of the
// game gives a body's highest ground.
const LOW_SHARE = 0.05;
const LOW_LEAST_M = 10000;
// The climb through air costs the climb without it, plus the root of gravity times the height of the air, times 1 + the
// square of the sea level pressure over this, kPa. Kerbin, Eve, Duna and Laythe come out within 6 % of the known climbs.
const THICK_AIR_KPA = 316;
// Two mean motions this close, rad/s, keep step: the angle between the two closes once in 20,000 years or never.
const KEEP_STEP = 1e-11;
// The search for a window walks on in steps of this much turning of the two together, rad, and gives up after this many:
// a vessel that all but keeps step with a moon would take for ever.
const WALK_ANGLE = 0.25;
const WALK_MOST = 4000;
// A moon that is not on a circle is not at its mean distance when the vessel gets there, so the burn to it is worked out
// this many times, each for the moon's distance at the arrival before. 5 leave 15 km at an eccentricity of 0.2.
const AIM_PASSES = 5;
// A node passes a body this far over its ground, or over the top of its air, m: from a low orbit a burn to the Mun that
// is 0.2 m/s too strong still clears it.
const PASS_OVER_M = 30000;
// The nearest pass by a moon is looked for from the burn to this share of the flight to the end of the path, in this many
// looks, and is then closed in on to this, s. A path can come inside the moon's sphere before half of that flight.
const PASS_TO = 1.5;
const PASS_LOOKS = 48;
const PASS_SHARP_S = 1;
// Near the time a path close by came inside the moon's sphere, the first stride of the search is this share of the span.
const NEAR_STRIDE = 0.001;
// The cheapest pass is looked for from the burn that hits the moon, in steps of time that each move the moon this share
// of its sphere against the end of the path, and this many at the most. PROBE_S after the hit, s, shows how fast it moves.
const PASS_STEP = 0.25;
const PASS_STEPS_MOST = 16;
const PROBE_S = 1;
// At the time of the hit it is looked for in strides of the burn that each move the end of the path PASS_STEP of the
// sphere, this many spheres either way: stronger burns that cross the moon's orbit pass it too, and cost far more.
const START_REACH = 1.5;
// Each walk is done once more in steps this much finer.
const CHEAP_FINER = 8;
// A pass is closed in on to this share of the angular momentum its height takes: metres of height. The edge of the
// moon's sphere is not found sharper than that.
const PASS_SHARP = 1e-5;
// A second burn this much stronger than a first, m/s, shows how fast a pass moves with the burn.
const PROBE_PUSH = 0.01;
// The burn for a pass is closed in on in this many paths at the most. It takes 3 or 4 as a rule, and where there is no
// such pass all of them.
const PASS_TRIES = 10;
// With the moon's pull left out a pass lies this share of the moon's sphere from its centre at the most, or a burn a
// little too weak misses the moon. Under MEET_SHARE of ui/transfer.js, or the page asks for a plane match for nothing.
const EDGE_MOST = 0.8;
// A pass farther out counts this many m/s dearer per sphere: the search keeps off the edge, and finds back from it.
const EDGE_COST = 1e6;
// Where that pass lies is closed in on to this: the cosine of the angle at which the vessel then moves past the moon.
const EDGE_SHARP = 1e-3;
// The node to a moon is looked for at this many hits in a row at the most: the burn of the first two can be past.
const HITS_MOST = 3;
// The first axis of the frame the elements are given in, and the second for a plane that stands square to the first.
const FIRST_AXIS = [1, 0, 0];
const SECOND_AXIS = [0, 1, 0];
// A plane counts as square to the first axis when this little of the axis is left in it.
const SQUARE_TO_AXIS = 0.1;

/** An angle folded into 0 up to a full turn. */
export function wrap(angle) {
  return ((angle % TURN) + TURN) % TURN;
}

/** An angle folded into minus half a turn up to half a turn. */
export function signed(angle) {
  const folded = wrap(angle);
  return folded > Math.PI ? folded - TURN : folded;
}

/**
 * One body or vessel on its orbit, ready to be asked where it is.
 * @param {object} elements  sma in m, ecc, inc, lan, argPe and nu in rad, n = mean motion in rad/s
 * @param {number} epoch     the game time nu is the true anomaly of
 */
export function orbitAt(elements, epoch) {
  return { ...orbitOf(elements), epoch };
}

/** The radius of a low orbit round a body, m from its centre. */
export function lowOrbit(body) {
  return body.radius + (body.air ? body.atmo + LOW_OVER_AIR_M : Math.max(LOW_LEAST_M, LOW_SHARE * body.radius));
}

/** How far from a body's centre a node passes it, m. */
export function passOver(body) {
  return body.radius + (body.air ? body.atmo : 0) + PASS_OVER_M;
}

function circular(gm, r) {
  return Math.sqrt(gm / r);
}

// Half an ellipse round a body between two distances from it: the speed on it at each end, and the time it takes.
function halfEllipse(gm, from, to) {
  const sma = (from + to) / 2;
  const speed = (r) => Math.sqrt(gm * (2 / r - 1 / sma));
  return { leave: speed(from), arrive: speed(to), time: Math.PI * Math.sqrt(sma ** 3 / gm) };
}

// The speed at a distance r from a body that leaves `excess` at the edge of its sphere of influence. The same on the way in.
function speedWithin(body, r, excess) {
  // soi undefined = the body has no edge, and its pull is counted to the end.
  const edge = body.soi === undefined ? 0 : 1 / body.soi;
  return Math.sqrt(excess * excess + 2 * body.gm * (1 / r - edge));
}

// The change from one speed to another whose plane stands at an angle to the first.
function turned(a, b, angle) {
  return Math.sqrt(a * a + b * b - 2 * a * b * Math.cos(angle));
}

// The burn from a pass with a speed left over into a low orbit.
function captureInto(body, excess) {
  const low = lowOrbit(body);
  return speedWithin(body, low, excess) - circular(body.gm, low);
}

// The speed against a moon at the edge of its sphere that goes with a speed against its planet at the edge of the
// planet's sphere: of a vessel that meets the moon on the way in, or that left it along the moon's travel on the way out.
function pastMoon(planet, moon, excess) {
  const fall = speedWithin(planet, moon.orbit.sma, excess);
  const round = circular(planet.gm, moon.orbit.sma);
  return turned(fall, round, planeAngle(moon.orbit, planet.orbit));
}

/**
 * The burn into a low orbit round a moon that is met on the way in past its planet.
 * @param {number} excess  the speed against the planet at the edge of its sphere, m/s
 */
export function captureAtMoon(planet, moon, excess) {
  return captureInto(moon, pastMoon(planet, moon, excess));
}

// The speed against a moon at the edge of its sphere after a pass through the top of its planet's air that leaves the
// far end of the path at the moon's orbit. undefined = the planet has no air.
function afterAir(planet, moon) {
  if (!planet.air) return undefined;
  const way = halfEllipse(planet.gm, planet.radius + planet.atmo, moon.orbit.sma);
  return turned(way.arrive, circular(planet.gm, moon.orbit.sma), planeAngle(moon.orbit, planet.orbit));
}

// The landing from a low orbit and the climb back to it. Nothing for a body without ground, or with no word on its ground.
function groundLegs(body) {
  if (body.surface !== true) return {};
  const low = lowOrbit(body);
  // Without air: half an ellipse down to the ground and the speed there taken off, and the same back up.
  const way = halfEllipse(body.gm, low, body.radius);
  const landing = circular(body.gm, low) - way.leave + way.arrive;
  const gravity = body.gm / body.radius ** 2;
  const air = body.air ? Math.sqrt(gravity * body.atmo) * (1 + (body.pressure / THICK_AIR_KPA) ** 2) : 0;
  return { landing, climb: landing + air };
}

// What a trip carries of its two ends beyond the burns: whether each has air, and the ground legs at the far one.
function endsOf(there, home) {
  return { air: there.air, homeAir: home.air, ...groundLegs(there) };
}

// The angle between the plane of the vessel's orbit and the plane it leaves a body in. Either way round the body will do.
function leanOf(vessel, body) {
  const angle = planeAngle(vessel.orbit, body.orbit);
  return Math.min(angle, Math.PI - angle);
}

// 1 when the destination goes the same way round as the origin, -1 when against it.
function sameWay(origin, dest) {
  return dot(origin.normal, dest.normal) < 0 ? -1 : 1;
}

// The angle the destination has to stand ahead of the origin when the vessel leaves, so that both are at the far end
// of the half ellipse together.
function phaseFor(origin, dest, flight) {
  const along = sameWay(origin, dest);
  return { origin, dest, along, need: wrap(Math.PI - along * dest.n * flight) };
}

// From an orbit round a body to a moon of that body.
function toMoon(vessel, from, moon) {
  const way = halfEllipse(from.gm, vessel.peR, moon.orbit.sma);
  const round = circular(from.gm, moon.orbit.sma);
  const tilt = planeAngle(vessel.orbit, moon.orbit);
  const push = way.leave - vessel.speed;
  const level = captureInto(moon, Math.abs(round - way.arrive));
  // The plane is changed with the burn at one end of the way or at the other: marksOf() takes the cheaper.
  const ends = [
    { home: Math.abs(push), eject: turned(vessel.speed, way.leave, tilt), capture: level },
    { home: Math.abs(push), eject: Math.abs(push), capture: captureInto(moon, turned(round, way.arrive, tilt)) },
  ];
  // The end with the two planes as one, for withMatch().
  const flat = { home: Math.abs(push), eject: Math.abs(push), capture: level };
  // gm in the phase: the vessel leaves at any place on its orbit, so the burn and its timing are nodeToMoon()'s.
  // soi, pull, pass: the moon's sphere of influence, its GM, and how far from its centre the node passes it, m.
  const phase = {
    origin: vessel.orbit, dest: moon.orbit, along: sameWay(vessel.orbit, moon.orbit), gm: from.gm,
    soi: moon.soi, pull: moon.gm, pass: passOver(moon),
  };
  return { ends, flat, flight: way.time, phase, ...endsOf(moon, from) };
}

// From an orbit round a body to another body round the same parent, or to a moon of that other body. planet: the vessel
// goes round a moon of this planet, and the other body goes round the planet's parent.
function toSibling(bodies, vessel, from, there, moon, planet) {
  const origin = planet ?? from;
  const parent = bodies[origin.parent];
  const way = halfEllipse(parent.gm, origin.orbit.sma, there.orbit.sma);
  const own = circular(parent.gm, origin.orbit.sma);
  const its = circular(parent.gm, there.orbit.sma);
  const tilt = planeAngle(origin.orbit, there.orbit);
  const lean = leanOf(vessel, from);
  // excess: the speed left at the edge of the vessel's body, or from a moon of its planet. arrive: the speed left at the
  // edge of the other.
  const end = (excess, arrive) => {
    const out = speedWithin(from, vessel.peR, planet === undefined ? excess : pastMoon(planet, from, excess));
    return {
      home: Math.abs(out - vessel.speed),
      // The vessel's orbit is turned into the plane of the way out with the same burn.
      eject: turned(vessel.speed, out, lean),
      capture: moon === undefined ? captureInto(there, arrive) : captureAtMoon(there, moon, arrive),
    };
  };
  // The plane of the way is changed at one end or at the other, as for a moon.
  const ends = [
    end(turned(own, way.leave, tilt), Math.abs(its - way.arrive)),
    end(Math.abs(way.leave - own), turned(its, way.arrive, tilt)),
  ];
  // The air of a planet can brake a vessel on its way to a moon of that planet: at the far end, and back at the moon the
  // trip started from.
  const braked = moon === undefined ? undefined : afterAir(there, moon);
  const home = planet === undefined ? undefined : afterAir(planet, from);
  return {
    ends,
    viaAir: braked === undefined ? undefined : captureInto(moon, braked),
    homeViaAir: home === undefined ? undefined : Math.abs(speedWithin(from, vessel.peR, home) - vessel.speed),
    flight: way.time,
    phase: phaseFor(origin.orbit, there.orbit, way.time),
    ...endsOf(moon ?? there, from),
  };
}

// From an orbit round a moon to a low orbit round the body the moon goes round.
function toParent(vessel, from, parent) {
  const low = lowOrbit(parent);
  const way = halfEllipse(parent.gm, from.orbit.sma, low);
  const excess = Math.abs(circular(parent.gm, from.orbit.sma) - way.leave);
  const out = speedWithin(from, vessel.peR, excess);
  const end = {
    home: Math.abs(out - vessel.speed),
    eject: turned(vessel.speed, out, leanOf(vessel, from)),
    // The low orbit is the low end of the way, so this is a burn at that end and no capture from a pass.
    capture: way.arrive - circular(parent.gm, low),
  };
  return { ends: [end], flight: way.time, ...endsOf(parent, from) };
}

/**
 * The burns of a trip from the vessel's orbit to a low orbit round another body.
 * @param {object[]} bodies  the game's bodies by their number: gm, radius, soi, atmo, air, surface, pressure, parent (the
 *   number of the body it goes round, -1 for the star) and orbit (orbitAt() of its own orbit, undefined for the star)
 * @param {{body: number, peR: number, speed: number, orbit: object}} vessel  the body it goes round, the lowest point of
 *   its orbit, its speed there, and the orbit as orbitAt() gives it
 * @param {number} to  the number of the body to go to
 * @returns {object|undefined} ends: what the trip costs with the plane changed at either end, each { eject, capture,
 *   home }; flat: to a moon of the body the vessel goes round, the end for withMatch(); flight in s; phase for the
 *   timing; air, homeAir, landing and climb for marksOf(); viaAir and homeViaAir: the capture at a moon of another
 *   planet and the burn back into an orbit round a moon, each after a pass through the air of the moon's planet,
 *   undefined where there is no such pass. undefined = a trip this file does not work out: from an orbit round the
 *   star, or to the star itself
 */
export function tripTo(bodies, vessel, to) {
  const from = bodies[vessel.body];
  const there = bodies[to];
  if (from.orbit === undefined || there.orbit === undefined) return undefined;

  if (there.parent === from.index) return toMoon(vessel, from, there);
  if (from.parent === there.index) return toParent(vessel, from, there);
  if (there.parent === from.parent) return toSibling(bodies, vessel, from, there, undefined);
  const planet = bodies[there.parent];
  if (planet.orbit !== undefined && planet.parent === from.parent) return toSibling(bodies, vessel, from, planet, there);
  // From a moon: to the bodies that go round the same parent as its planet, and to their moons.
  const own = bodies[from.parent];
  if (own.orbit === undefined) return undefined;
  if (there.parent === own.parent) return toSibling(bodies, vessel, from, there, undefined, own);
  if (planet.orbit !== undefined && planet.parent === own.parent) return toSibling(bodies, vessel, from, planet, there, own);
  return undefined;
}

/**
 * A trip to a moon whose plane the vessel matches before it leaves: its one end, with the match counted to the leaving.
 * @param {number} cost  what the match burns, m/s
 */
export function withMatch(trip, cost) {
  return { ...trip, ends: [{ ...trip.flat, eject: trip.flat.eject + cost }] };
}

/**
 * Where the marks of a trip stand, m/s from the vessel's orbit, by what the trip is to be.
 * @param {{land: boolean, round: boolean, aero: boolean}} choice  land: the trip ends on the ground where there is some.
 *   round: it goes back to the orbit it started from. aero: where a body has air, the air does the capture and the
 *   landing, and the air of a moon's planet brakes the vessel on its way to the moon where that costs less
 * @returns {{end: object, orbit: number, land: number|undefined, back: number|undefined, cost: number}} end: the one of
 *   the trip's ends the marks are for, the cheaper. land undefined = no ground to land on. back undefined = no round trip
 */
export function marksOf(trip, { land, round, aero }) {
  const free = aero && trip.air;
  const cheaper = (burn, viaAir) => (aero && viaAir !== undefined ? Math.min(burn, viaAir) : burn);
  const marks = trip.ends.map((end) => {
    const orbit = end.eject + (free ? 0 : cheaper(end.capture, trip.viaAir));
    const down = trip.landing === undefined ? undefined : orbit + (free ? 0 : trip.landing);
    const landed = land && down !== undefined;
    const there = landed ? down : orbit;
    // Back: off the ground, out of the low orbit with the burn that leads into it without a planet's air, and into the
    // orbit the trip started from.
    const home = aero && trip.homeAir ? 0 : cheaper(end.home, trip.homeViaAir);
    const back = round ? there + (landed ? trip.climb : 0) + end.capture + home : undefined;
    return { end, orbit, land: down, back, cost: back ?? there };
  });
  // The plane is changed at the end of the way where the whole trip costs less.
  return marks.reduce((best, each) => (each.cost < best.cost ? each : best));
}

/**
 * The bodies to go to from an orbit round a body, the nearest first: the body's own moons, or the body it goes round with
 * that body's other moons, then the planets in the order of their orbits.
 * @param {number} from  the number of the body the vessel goes round
 * @returns {{body: number, moons: number[]}[]} moons: the moons a planet opens to, in the order of their orbits
 */
export function destinations(bodies, from) {
  const star = bodies.find((body) => body.parent < 0);
  if (star === undefined) return [];
  const outward = (a, b) => a.orbit.sma - b.orbit.sma;
  const round = (parent) => bodies.filter((body) => body.parent === parent.index && body.orbit !== undefined).sort(outward);

  const here = bodies[from];
  // The planet the vessel is at, or whose moon it is at. undefined round the star.
  let planet = here;
  while (planet !== undefined && planet !== star && planet.parent !== star.index) planet = bodies[planet.parent];
  if (planet === star) planet = undefined;

  let near = [];
  if (here === planet) near = round(here);
  else if (here !== star) near = [bodies[here.parent], ...round(bodies[here.parent]).filter((moon) => moon !== here)];
  const far = round(star).filter((body) => body !== planet);
  return [
    ...near.map((body) => ({ body: body.index, moons: [] })),
    ...far.map((body) => ({ body: body.index, moons: round(body).map((moon) => moon.index) })),
  ];
}

/** Where the body or vessel of an orbit is at a time: [x, y, z] from the centre of the body it goes round, m. */
export function placeAt(orbit, ut) {
  return stateAt(orbit, ut - orbit.epoch).at;
}

/**
 * How far round the destination stands ahead of the origin at a time: rad, 0 up to a full turn, in the plane of the
 * origin's orbit and the way the origin goes round.
 */
export function phaseAt(origin, dest, ut) {
  return phaseOf(origin, placeAt(origin, ut), placeAt(dest, ut));
}

function phaseOf(origin, from, to) {
  return wrap(Math.atan2(dot(to, cross(origin.normal, from)), dot(to, from)));
}

// rad/s a body or vessel turns at round the body it goes round, from its place and speed.
function turning({ at, vel }) {
  const swept = cross(at, vel);
  return Math.hypot(swept[0], swept[1], swept[2]) / dot(at, at);
}

// The orbit from a place with an end `reach` from the body: the speed at the place, and the turn and the time to that end.
// round, up: the shares of the travel round the body and away. undefined = not closed.
function wayToEnd(gm, r, round, up, reach) {
  // Energy and angular momentum are the same at the place and at the end, where all of the travel goes round.
  const squared = 2 * gm * reach * (reach - r) / (r * (reach * reach - r * r * round * round));
  const sma = 1 / (2 / r - squared / gm);
  if (!(squared > 0) || !(sma > 0)) return undefined;
  const speed = Math.sqrt(squared);
  // The eccentricity times the cosine and the sine of the place's true anomaly. atan2 of the two and not acos of the
  // first: next to an end of the orbit acos turns rounding into 1e-8 rad, which the search for a window cannot close in on.
  const momentum = r * speed * round;
  const eCos = momentum * momentum / (gm * r) - 1;
  const eSin = momentum * speed * up / gm;
  const nu = Math.atan2(eSin, eCos);
  // The end is the high end of the orbit, or its low end for a moon below the place.
  const end = reach > r ? Math.PI : TURN;
  const ecc = Math.hypot(eSin, eCos);
  const n = Math.sqrt(gm / sma ** 3);
  return { speed, turn: wrap(end - nu), time: wrap(end - meanAnomaly(ecc, nu)) / n };
}

// The way to a moon from the vessel's place at a time: wayToEnd() to `beside` m beyond the moon's distance at the arrival.
// out and side span the vessel's plane from the place of the burn, there is the moon's place then. undefined = no such way.
function wayToMoon(gm, vessel, moon, ut, beside) {
  const { at, vel } = stateAt(vessel, ut - vessel.epoch);
  const r = Math.hypot(at[0], at[1], at[2]);
  const speed = Math.hypot(vel[0], vel[1], vel[2]);
  const swept = cross(at, vel);
  const round = Math.hypot(swept[0], swept[1], swept[2]) / (r * speed);
  const up = dot(at, vel) / (r * speed);

  let reach = moon.sma;
  let way;
  let there;
  for (let pass = 0; pass < AIM_PASSES; pass += 1) {
    way = wayToEnd(gm, r, round, up, reach);
    if (way === undefined) return undefined;
    there = placeAt(moon, ut + way.time);
    reach = Math.hypot(there[0], there[1], there[2]) + beside;
  }
  const out = unit(at);
  return { way, speed, out, side: cross(vessel.normal, out), there };
}

/**
 * The burn along the vessel's travel at a time that puts an end of its orbit at a moon's distance, and how the moon
 * stands to that end when the vessel is there.
 * @param {number} gm      of the body both go round
 * @param {object} vessel  the vessel's orbit
 * @param {object} moon    the moon's orbit
 * @param {number} beside  m the end lies farther out than the moon. Left out: 0
 * @returns {{push: number, flight: number, miss: number}|undefined} push in m/s, under 0 against the travel. flight: s to
 *   that end. miss: how far round the moon is ahead of that end then, rad in the plane of the vessel's orbit, minus half
 *   a turn up to half a turn. undefined = no burn along the travel gets there from the vessel's place at that time
 */
function burnToMoon(gm, vessel, moon, ut, beside = 0) {
  const aim = wayToMoon(gm, vessel, moon, ut, beside);
  if (aim === undefined) return undefined;
  const { way, speed, out, side, there } = aim;
  // The end: the place of the burn turned on in the plane of the vessel's orbit, the way the vessel goes round.
  const end = add(mul(out, Math.cos(way.turn)), mul(side, Math.sin(way.turn)));
  return { push: way.speed - speed, flight: way.time, miss: signed(phaseOf(vessel, end, there)) };
}

// m between the vessel of a path and a moon at a time, the moon's own pull left out.
function gapTo(path, moon, ut) {
  const here = stateOn(path, ut).at;
  const there = placeAt(moon, ut);
  return Math.hypot(here[0] - there[0], here[1] - there[1], here[2] - there[2]);
}

/**
 * Where a path is nearest a moon from a time on, over a span: the time, the gap there in m, and out, a time before it.
 * A gap under `under` ends the search: it is the first one seen, and at the time out the gap is not under it.
 * @param {object} moon  the moon's orbit
 */
export function nearestTo(path, moon, from, span, under) {
  const step = span / PASS_LOOKS;
  let nearest = 0;
  let least = Infinity;
  for (let look = 0; look <= PASS_LOOKS; look += 1) {
    const ut = from + look * step;
    const gap = gapTo(path, moon, ut);
    if (gap < under) return { ut, gap, out: ut - step };
    if (gap < least) [nearest, least] = [look, gap];
  }
  // The nearest lies between the looks on either side of the nearest look.
  let low = from + Math.max(0, nearest - 1) * step;
  let high = from + (nearest + 1) * step;
  const out = low;
  while (high - low > PASS_SHARP_S) {
    const near = high - GOLDEN * (high - low);
    const far = low + GOLDEN * (high - low);
    const gap = gapTo(path, moon, near);
    if (gap < under) return { ut: near, gap, out };
    if (gap < gapTo(path, moon, far)) high = far;
    else low = near;
  }
  const ut = (low + high) / 2;
  return { ut, gap: gapTo(path, moon, ut), out };
}

// When a path comes inside a moon's sphere, looked for from a time near it in strides that double, until they leave the
// stretch between two times. outside: over 0 outside the sphere at a time. undefined = not found there.
function entryNear(outside, near, stride, from, to) {
  let [at, off] = [near, outside(near)];
  // Inside at that time: back to before it came in. Outside: on.
  const side = off > 0 ? 1 : -1;
  for (let by = stride; at >= from && at <= to; by *= 2) {
    const next = at + side * by;
    const offNext = outside(next);
    if (off * offNext <= 0) return closeIn(outside, at, off, next, offNext);
    [at, off] = [next, offNext];
  }
  return undefined;
}

/**
 * The path round a moon that a path round its body turns into where it first comes inside the moon's sphere of influence.
 * @param {{dest: object, soi: number, pull: number}} moon  its orbit, the radius of its sphere in m, and its GM
 * @param {number} span  s of the path that are looked at
 * @param {number} [near]  when a path close to it came inside
 * @returns {object|undefined} as pathFrom() of ui/path.js makes it. undefined = it stays outside
 */
export function pathRound(path, { dest, soi, pull }, span, near) {
  const outside = (ut) => gapTo(path, dest, ut) / soi - 1;
  let entry;
  if (near !== undefined) entry = entryNear(outside, near, span * NEAR_STRIDE, path.epoch, path.epoch + span);
  if (entry === undefined) {
    const found = nearestTo(path, dest, path.epoch, span, soi);
    if (!(found.gap < soi)) return undefined;
    entry = closeIn(outside, found.out, outside(found.out), found.ut, found.gap / soi - 1);
  }
  if (entry === undefined) return undefined;
  const here = stateOn(path, entry);
  const there = stateAt(dest, entry - dest.epoch);
  return pathFrom(pull, add(here.at, mul(there.at, -1)), add(here.vel, mul(there.vel, -1)), entry);
}

// How far the path round a moon is from the pass at `pass` from its centre that goes round it one way: 0 on it, under 0
// nearer the centre or the other way round. way: 1 the moon's own way, -1 against it. Ruled out by the plane: 0 over a pole.
function offPass(round, moon, pass, way) {
  // The angular momentum round the moon, the share of it along the moon's own, and what the pass takes.
  const swing = Math.sqrt(round.gm * round.sma * (1 - round.ecc * round.ecc));
  const along = way * dot(round.normal, moon.normal);
  const set = pass * Math.sqrt(round.gm * (2 / pass - 1 / round.sma));
  const across = swing * swing * (1 - along * along);
  return (swing * along - Math.sqrt(Math.max(0, set * set - across))) / set;
}

// m between the centres where a path that comes inside a moon's sphere passes the moon nearest, the moon's own pull left
// out: the pass that says how near the edge of the sphere it runs.
function gapOfPass({ path, round }, moon) {
  // The cosine of the angle between the line from the moon to the vessel and its travel against the moon: under 0 while
  // it closes in.
  const closing = (ut) => {
    const here = stateOn(path, ut);
    const there = stateAt(moon, ut - moon.epoch);
    const line = add(here.at, mul(there.at, -1));
    const travel = add(here.vel, mul(there.vel, -1));
    return dot(line, travel) / Math.sqrt(dot(line, line) * dot(travel, travel));
  };
  // It closes in as it comes inside. When it no longer does is looked for from the lowest point of the path round the
  // moon on, in strides of the time from the one to the other.
  const entry = round.epoch;
  const stride = -round.mean / round.n;
  let until = entry + stride;
  let off = closing(until);
  for (let strides = 1; off < 0 && strides < PASS_STEPS_MOST; strides += 1) {
    until += stride;
    off = closing(until);
  }
  // Not closed in on: the end of the last stride will do.
  return gapTo(path, moon, closeIn(closing, entry, closing(entry), until, off, EDGE_SHARP) ?? until);
}

// A pass with what it costs, m/s: its burn, and the burn at the lowest point of the path round the moon into a circle
// there. gap: gapOfPass(). edge: how far past EDGE_MOST that lies, in spheres, 0 for a pass that keeps off the edge.
function priced(pass, way, { dest, soi }) {
  const { push, round } = pass;
  const low = round.sma * (1 - round.ecc);
  const capture = Math.sqrt(round.gm * (2 / low - 1 / round.sma)) - Math.sqrt(round.gm / low);
  const gap = gapOfPass(pass, dest);
  const edge = Math.max(0, gap / soi - EDGE_MOST);
  // The edge is counted in.
  return { ...pass, way, gap, edge, cost: Math.abs(push) + capture + EDGE_COST * edge };
}

// The path a burn along the travel at a time leaves, with round: pathRound() of it. near: as pathRound() takes it.
function pathAfter(phase, ut, push, span, near) {
  const { at, vel } = stateAt(phase.origin, ut - phase.origin.epoch);
  const path = pathFrom(phase.gm, at, mul(vel, 1 + push / Math.hypot(vel[0], vel[1], vel[2])), ut);
  return { ut, push, path, span, round: pathRound(path, phase, span, near) };
}

/**
 * The burn at a time whose path passes the moon as offPass() sets it for a way round.
 * @param {{push: number, slope: number, near: number}} start  a burn near it whose path comes inside the moon's sphere,
 *   with slope and near of a pass close to it, where there is one
 * @returns {object|undefined} pathAfter() of it, with slope: what off changes by per m/s of burn. undefined = the first
 *   path stays outside the sphere, or it does not close in
 */
function burnForPass(phase, ut, way, span, start) {
  const off = ({ round }) => offPass(round, phase.dest, phase.pass, way);
  let before = pathAfter(phase, ut, start.push, span, start.near);
  if (before.round === undefined) return undefined;
  let { slope } = start;
  // The second burn: where the slope of the pass close by puts off at 0, or a little stronger to find a slope.
  let push = slope === undefined ? start.push + PROBE_PUSH : start.push - off(before) / slope;
  for (let tries = 2; tries <= PASS_TRIES && Number.isFinite(push); tries += 1) {
    const here = pathAfter(phase, ut, push, span, before.round.epoch);
    if (here.round === undefined) {
      // Outside the sphere: half the way back to the last burn whose path came inside.
      push = (before.push + push) / 2;
    } else {
      const [offBefore, offHere] = [off(before), off(here)];
      if (Math.abs(offHere) < PASS_SHARP) return { ...here, slope };
      // By the secant: off is all but a straight line in the burn.
      slope = (offHere - offBefore) / (here.push - before.push);
      push = here.push - offHere / slope;
      before = here;
    }
  }
  return undefined;
}

/**
 * The first burns either side of a hit whose paths pass the moon as offPass() sets it, either way round: found where off
 * changes its sign along a row of paths from the hit's, for as far as they come inside the moon's sphere.
 * @param {function} pathAt  (count, near): the path that many places along the row, undefined where there is none
 * @param {number} most      the places looked at on either side
 * @returns {object[]} priced() of each
 */
function passesBeside(phase, hit, pathAt, most) {
  const found = [];
  for (const side of [-1, 1]) {
    let before = hit;
    for (let count = 1; count <= most; count += 1) {
      const here = pathAt(side * count, before.round.epoch);
      if (here?.round === undefined) break;
      let changed = false;
      for (const way of [1, -1]) {
        const [offBefore, offHere] = [before, here].map(({ round }) => offPass(round, phase.dest, phase.pass, way));
        if (offBefore * offHere > 0) continue;
        changed = true;
        // Closed in on from the one of the two that is nearer the pass.
        const { ut, push, span, round } = Math.abs(offBefore) < Math.abs(offHere) ? before : here;
        const pass = burnForPass(phase, ut, way, span, { push, near: round.epoch });
        if (pass !== undefined) found.push(priced(pass, way, phase));
      }
      // The first passes on a side are enough: the walk goes on from them.
      if (changed) break;
      before = here;
    }
  }
  return found;
}

// The cheapest pass on from one, as priced() has it: the time of the burn is walked on by `step` for as long as the pass
// gets cheaper, then set at the lowest point of the parabola through the last three. Then once more in finer steps.
function cheapestFrom(phase, first, step) {
  const { way, span } = first;
  // The last two passes found give the next its start. lead: how much a burn differs from burnToMoon()'s. Lead and the
  // time the path came inside the moon's sphere are taken on the line through the two, the slope from the last.
  let last = { ...first, lead: first.push - burnToMoon(phase.gm, phase.origin, phase.dest, first.ut).push };
  let prior = last;
  const at = (ut) => {
    const burn = burnToMoon(phase.gm, phase.origin, phase.dest, ut);
    if (burn === undefined) return { ut, cost: Infinity };
    const on = prior.ut === last.ut ? 0 : (ut - last.ut) / (last.ut - prior.ut);
    const start = {
      push: burn.push + last.lead + on * (last.lead - prior.lead),
      near: last.round.epoch + on * (last.round.epoch - prior.round.epoch),
      slope: last.slope,
    };
    const pass = burnForPass(phase, ut, way, span, start);
    if (pass === undefined) return { ut, cost: Infinity };
    if (pass.ut !== last.ut) prior = last;
    last = { ...priced(pass, way, phase), lead: pass.push - burn.push };
    return last;
  };
  let here = first;
  for (const by of [step, step / CHEAP_FINER]) {
    let before = at(here.ut - by);
    let after = at(here.ut + by);
    // Toward the cheaper side: `after` is the next pass that way, `before` the last one.
    const side = after.cost < before.cost ? by : -by;
    if (side < 0) [before, after] = [after, before];
    for (let walked = 1; after.cost < here.cost && walked < PASS_STEPS_MOST; walked += 1) {
      [before, here] = [here, after];
      after = at(here.ut + side);
    }
    // No parabola where a pass is missing or the three do not bend upward: the middle one stands.
    const lowest = here.ut + side * (before.cost - after.cost) / (2 * (before.cost - 2 * here.cost + after.cost));
    const there = Math.abs(lowest - here.ut) < by ? at(lowest) : here;
    if (there.cost < here.cost) here = there;
  }
  return here;
}

// The node near a hit of burnToMoon(): of the burns whose paths pass the moon as offPass() sets it, either way round, the
// one that costs least, as priced() has it. flight: s to the lowest point of the pass. Without such a pass: the hit.
function cheapestNear(phase, hitAt) {
  const { gm, origin, dest, soi } = phase;
  const burn = burnToMoon(gm, origin, dest, hitAt);
  const probe = burnToMoon(gm, origin, dest, hitAt + PROBE_S);
  if (burn === undefined) return undefined;
  const span = PASS_TO * burn.flight;
  const hit = { ...pathAfter(phase, hitAt, burn.push, span), flight: burn.flight };
  const wide = PASS_STEP * soi;
  const beside = burnToMoon(gm, origin, dest, hitAt, wide) ?? burnToMoon(gm, origin, dest, hitAt, -wide);
  if (hit.round === undefined || beside === undefined || !(Math.abs(probe?.miss) > 0)) return hit;
  // The first passes: at the time of the hit, in a row of stronger and weaker burns, each stride moving the end of the
  // path PASS_STEP of the moon's sphere.
  const stride = Math.abs(beside.push - burn.push);
  const byBurn = (count, near) => pathAfter(phase, hitAt, burn.push + count * stride, span, near);
  const firsts = passesBeside(phase, hit, byBurn, START_REACH / PASS_STEP);
  // Without one each way round that keeps off the edge: more of them in a row of other times, with the burn to the
  // moon's distance at each.
  const step = PROBE_S * PASS_STEP * soi / (dest.sma * Math.abs(probe.miss));
  const byTime = (count, near) => {
    const then = burnToMoon(gm, origin, dest, hitAt + count * step);
    return then && pathAfter(phase, hitAt + count * step, then.push, span, near);
  };
  const clear = (way) => firsts.some((pass) => pass.way === way && pass.edge === 0);
  if (!clear(1) || !clear(-1)) firsts.push(...passesBeside(phase, hit, byTime, PASS_STEPS_MOST));
  if (firsts.length === 0) return hit;
  const best = firsts.map((first) => cheapestFrom(phase, first, step)).reduce((a, b) => (b.cost < a.cost ? b : a));
  return { ...best, flight: best.round.epoch - best.round.mean / best.round.n - best.ut };
}

/**
 * The burn that turns the vessel's orbit into the plane of another orbit where the two planes next cross. The vessel keeps
 * the way it goes round: against the other's travel its plane is turned the short way.
 * @param {object} vessel  the vessel's orbit
 * @param {object} other   the orbit whose plane it is turned into
 * @returns {{angle: number, ut: number, radial: number, normal: number, prograde: number, cost: number}|undefined}
 *   angle: between the two planes, rad, a quarter turn at the most. ut: the time of the burn. radial, normal and prograde
 *   as the game's node takes them, and cost, their sum: m/s. undefined = the two are one plane
 */
export function planeMatch(vessel, other) {
  const up = ascendingNode(vessel, other);
  if (up === undefined) return undefined;
  const apart = planeAngle(vessel, other);
  const against = sameWay(vessel, other) < 0;
  const wait = Math.min(timeTo(vessel, up), timeTo(vessel, up + Math.PI));
  const burn = planeBurn(vessel, against ? { normal: mul(other.normal, -1) } : other, wait);
  return {
    angle: against ? Math.PI - apart : apart,
    ut: vessel.epoch + wait,
    ...burn,
    cost: Math.hypot(burn.radial, burn.normal, burn.prograde),
  };
}

// How far round the destination stands from where a leave at a time needs it: rad, minus half a turn up to half a turn.
// NaN = no leave from the vessel's place at that time.
function missAt({ origin, dest, need, gm }, ut) {
  if (gm !== undefined) return burnToMoon(gm, origin, dest, ut)?.miss ?? NaN;
  return signed(phaseAt(origin, dest, ut) - need);
}

/**
 * When the destination next stands right for the origin to leave, at or after a time. For a moon of the body the vessel
 * goes round: the time of the burn that hits it.
 * @param {{origin: object, dest: object, along: number, need: number, gm: number}} phase  as a trip of tripTo() carries
 *   it: need, the angle the destination has to stand ahead, or gm for a moon of the body the vessel goes round
 * @returns {number|undefined} undefined = none is found: the two keep step, or all but
 */
export function nextWindow(phase, after) {
  const { origin, dest, along } = phase;
  if (Math.abs(along * dest.n - origin.n) < KEEP_STEP) return undefined;
  const miss = (ut) => missAt(phase, ut);
  // On an orbit that is not round or that is tilted the angle closes unevenly and can turn back, so the real places are
  // walked through. off: the miss at a time. step: the time to the next look, short where either of the two turns fast.
  const look = (ut) => {
    const from = stateAt(origin, ut - origin.epoch);
    const to = stateAt(dest, ut - dest.epoch);
    return { ut, off: miss(ut), step: WALK_ANGLE / (turning(from) + turning(to)) };
  };
  let here = look(after);
  for (let walked = 0; walked < WALK_MOST; walked += 1) {
    const there = look(here.ut + here.step);
    // The angle fits where the miss changes sign, and not where it jumps from half a turn to minus half a turn.
    if (here.off * there.off <= 0 && Math.abs(there.off - here.off) < Math.PI) {
      const at = closeIn(miss, here.ut, here.off, there.ut, there.off);
      if (at !== undefined) return at;
    }
    here = there;
  }
  return undefined;
}

/**
 * The node to a moon of the body the vessel goes round, at or after a time: the cheapest burn along the travel whose path
 * passes the moon phase.pass from its centre, or as near as the two planes allow. Without such a pass it hits the moon.
 * @param {object} phase  as a trip of tripTo() to such a moon carries it
 * @returns {{ut: number, push: number, flight: number, pass: number}|undefined} ut: the time of the burn. push: m/s, under
 *   0 against the travel. flight: s to the lowest point of the pass, or to the end of a path that stays outside the moon's
 *   sphere. pass: m between the two centres at the nearest, the moon's own pull left out. undefined = no window is found
 */
export function nodeToMoon(phase, after) {
  const { origin, dest, along, soi } = phase;
  // A burn lies this long after its hit at the most, s: the steps of cheapestFrom() at the mean motions of the two.
  let from = after - PASS_STEPS_MOST * PASS_STEP * soi / (dest.sma * Math.abs(origin.n - along * dest.n));
  for (let tried = 0; tried < HITS_MOST; tried += 1) {
    const hitAt = nextWindow(phase, from);
    const node = hitAt === undefined ? undefined : cheapestNear(phase, hitAt);
    if (node === undefined) return undefined;
    const { ut, push, flight, path, span } = node;
    if (ut >= after) return { ut, push, flight, pass: node.gap ?? nearestTo(path, dest, ut, span, 0).gap };
    // This burn is past: on to the next hit, which lies at least as far after this one as the burn lay before it.
    from = Math.max(after, 2 * hitAt - ut);
  }
  return undefined;
}

/** The time between two windows of a trip, s. Infinity when the two keep step, or all but. */
export function windowLap({ origin, dest, along }) {
  const closing = Math.abs(along * dest.n - origin.n);
  return closing < KEEP_STEP ? Infinity : TURN / closing;
}

/**
 * The direction of a place round a body as an angle in the plane of an orbit: rad, counted the way the orbit goes round,
 * from a line that stands still.
 * @param {object} plane     an orbit in that plane
 * @param {number[]} place   [x, y, z] from the body's centre
 */
export function bearingIn(plane, place) {
  const flatten = (axis) => add(axis, mul(plane.normal, -dot(axis, plane.normal)));
  let line = flatten(FIRST_AXIS);
  if (Math.hypot(line[0], line[1], line[2]) < SQUARE_TO_AXIS) line = flatten(SECOND_AXIS);
  line = unit(line);
  return wrap(Math.atan2(dot(place, cross(plane.normal, line)), dot(place, line)));
}
