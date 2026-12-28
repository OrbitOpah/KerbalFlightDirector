// The ejection burn of the XFER window where the vessel leaves the sphere of the body it goes round: the cheapest node of
// the next window to a body round the same parent, or from a moon round its planet's parent, aimed at that body's real
// place and flown on the patched path, and the node from a moon down to its planet. m, m/s, rad and s on the game's clock.

import { TURN, add, clamp, closeIn, cross, dot, lowest, mul, size, sub, unit } from "./maths.js";
import { meanAnomaly } from "./kepler.js";
import { stateAt, timeTo } from "./relative.js";
import { inNodeFrame, stateAt as stateOn, timeAt } from "./path.js";
import { burnTo, exitsAt, exitsOf, leaveVelocity, leavingPath, pathOut, wayOut } from "./leave.js";
import { sizeBurn } from "./shooting.js";
import { lowOrbit, nearestTo, passOver, pathRound, placeAt, signed, windowLap, wrap } from "./trips.js";

// The search looks at this many times to leave, spread over the time between two windows, each with this many flight
// times from FLIGHT_LEAST to FLIGHT_MOST of half an ellipse between the two orbits. Cheap windows lie inside that.
const GRID_LEAVES = 48;
const GRID_FLIGHTS = 20;
const FLIGHT_LEAST = 0.45;
const FLIGHT_MOST = 1.9;
// The way out lies in the plane of the vessel's orbit where the sine of its lean is under this. Between two places of
// the grid such a place is looked for in this many tries.
const LEAN_FLAT = 1e-4;
const LEAN_TRIES = 8;
// Where the way turns half round the parent the lean jumps from one sign to the other with no flat place between: a
// place that is found counts only with the sine of its lean under this.
const LEAN_NEAR = 0.02;
// This many of the best places of the rough model are flown, the ones that lie this many steps of the grid apart.
const FLOWN = 16;
const APART = 1;
// The search of one chance to leave has one column of the grid to look at: it flies fewer.
const LAP_FLOWN = 4;
// The place of a burn along the travel is closed in on in this many tries. On a round orbit the first one has it.
const LEVEL_TRIES = 4;
// The burn's place on a lap is looked for at this many places round it, then closed in on to this, rad.
const PLACE_LOOKS = 12;
const PLACE_SHARP = 1e-3;
// What the vessel leaves the sphere with moves the place of the burn, and the place moves that: the place is looked
// for again in this many passes at the most, and has settled where it moves by less than this, rad.
const PLACE_PASSES = 3;
const PLACE_SAME = 0.02;
// A node of the search is flown to the target's centre to this share of the radius of the target's sphere: the pass is
// set afterwards, and a finer aim is lost in the rounding of a slow way out of a large sphere.
const AIM_SHARE = 1e-3;
// The flown search halves its steps until the one in the time to leave is under this share of a step of the grid and the
// one in the arrival under this share of the half ellipse, in this many rounds at the most.
const LEAVE_SHARP = 1 / 32;
const ARRIVE_SHARP = 1 / 4000;
const ROUNDS_MOST = 40;
// From a moon the time to leave is stepped by whole laps of the moon, then inside one lap from this share of it down to
// LEAVE_SHARP of it: a step between the two would put the moon on the wrong side of its planet.
const IN_CHANCE = 1 / 8;
// A step that made the node cheaper is taken again this many times at the most.
const AGAIN_MOST = 8;
// The burn's own time is closed in on within this share of a lap either way, to this share of a lap.
const IN_LAP = 1 / 40;
const IN_LAP_SHARP = 1 / 4000;
// The path round the target is looked for to this share of the flight, and its swing is set to this share of the swing
// of the pass: metres of height.
const PAST_ARRIVAL = 1.2;
const PASS_SHARP = 1e-6;
// A node whose way runs through the sphere of a moon is moved on chance by chance, for as long as the slowest of the
// moons takes to go this many times the width of its own sphere: two spheres can lie in the way one after the other.
const CLEAR_WIDTHS = 2;
// Leaving at the next chance is the node while it costs this share of the best node ahead at the most.
const OPEN_SHARE = 1.05;
// The speed the vessel leaves a moon's sphere with on its way down is looked for in this many strides up to the moon's
// own speed, and the lowest point of the way is set to this share of its distance from the centre.
const DOWN_STRIDES = 16;
const DOWN_SHARP = 1e-7;
// The burn's place and the way out of a node down are worked out in this many passes, and the way out is closed in on
// to this share of the turn from the plane of the orbit to the moon's travel.
const DOWN_PASSES = 2;
const DOWN_LEAN_SHARP = 0.02;

const NONE = { cost: Infinity };

// The bodies round a parent that have an orbit of their own, without the ones named.
function roundParent(bodies, parent, ...without) {
  return bodies.filter((body) => body.parent === parent.index && body.orbit !== undefined && !without.includes(body));
}

// How many laps a burn is moved on at the most to get its way clear of the moons of a body.
function lapsToClear(moons, gm, lap) {
  const widest = Math.max(0, ...moons.map((moon) => 2 * moon.soi / Math.sqrt(gm / moon.orbit.sma)));
  return Math.ceil(CLEAR_WIDTHS * widest / lap);
}

// What the search needs of a trip from the vessel's orbit to a body round the same parent, or from a moon to a body
// round the parent of the moon's planet.
function tripOf(bodies, vessel, to, now) {
  const from = bodies[vessel.body];
  const there = bodies[to];
  // The spheres the vessel leaves: the body's own, and from a moon to a body past its planet that planet's too.
  const withMoon = from.parent !== there.parent;
  const spheres = withMoon ? [from, bodies[from.parent]] : [from];
  const outer = spheres[spheres.length - 1];
  const parent = bodies[outer.parent];
  const lap = TURN / vessel.orbit.n;
  return {
    from, there, parent, now, spheres, withMoon, outer, lap,
    orbit: vessel.orbit,
    // The time after which the chance to leave comes again: a lap of the vessel, or the longer lap of the moon it leaves.
    chance: withMoon ? Math.max(lap, TURN / from.orbit.n) : lap,
    low: vessel.peR,
    lowSpeed: vessel.speed,
    half: Math.PI * Math.sqrt(((outer.orbit.sma + there.orbit.sma) / 2) ** 3 / parent.gm),
    pass: passOver(there),
    // The bodies whose spheres can lie in the way: for each sphere those inside it, and those on the way on.
    inWay: spheres.map((body, index) => roundParent(bodies, body, ...spheres.slice(0, index))),
    others: roundParent(bodies, parent, outer, there),
  };
}

// The burn at the pass from a speed against the target at the edge of its sphere into a circle there.
function captureAt({ there, pass }, speed) {
  return Math.sqrt(speed * speed + 2 * there.gm * (1 / pass - 1 / there.soi)) - Math.sqrt(there.gm / pass);
}

// The vessel's place and velocity at a true anomaly of its orbit.
function onOrbit(gm, orbit, nu) {
  const wide = orbit.sma * (1 - orbit.ecc * orbit.ecc);
  const r = wide / (1 + orbit.ecc * Math.cos(nu));
  const speed = Math.sqrt(gm / wide);
  return {
    at: add(mul(orbit.toPe, r * Math.cos(nu)), mul(orbit.across, r * Math.sin(nu))),
    vel: add(mul(orbit.toPe, -speed * Math.sin(nu)), mul(orbit.across, speed * (orbit.ecc + Math.cos(nu)))),
  };
}

// The true anomaly where a burn along the vessel's travel leaves the body's sphere in the direction of a way out, as near
// as the plane of the orbit lets it. undefined = no burn along the travel leaves with that speed.
function levelPlace({ from, orbit }, over) {
  const bearing = Math.atan2(dot(over, orbit.across), dot(over, orbit.toPe));
  const wide = orbit.sma * (1 - orbit.ecc * orbit.ecc);
  let nu = bearing - Math.PI;
  for (let tries = 0; tries < LEVEL_TRIES; tries += 1) {
    const round = 1 + orbit.ecc * Math.cos(nu);
    const path = leavingPath(from, wide / round, size(over), Math.atan2(orbit.ecc * Math.sin(nu), round));
    if (path === undefined) return undefined;
    nu = bearing - path.turn;
  }
  return nu;
}

// From a moon: the time nearest a time to leave at which the moon stands where its own travel leads out of its planet's
// sphere the way a trip to a place at a time asks for, never before now. Else the time itself. undefined = none.
function standsRight(trip, leaveAt, aim, arrive) {
  const { from, outer, parent, withMoon, now } = trip;
  if (!withMoon) return leaveAt;
  const way = wayOut([outer], parent.gm, exitsAt([outer], leaveAt), aim, arrive);
  const nu = way && levelPlace({ from: outer, orbit: from.orbit }, way.over);
  if (nu === undefined) return undefined;
  const at = timeNear(from.orbit, nu, leaveAt);
  return at < now ? at + TURN / from.orbit.n : at;
}

// The rough model of a node that leaves at a time and arrives at a time: the burn at the lowest point of the orbit to the
// speed the way out asks for, a plane burn for the lean of that way, and the capture. sinLean: the sine of the lean.
function rough(trip, leaveAt, arrive) {
  const { from, there, parent, spheres, orbit, low, lowSpeed } = trip;
  const dest = stateAt(there.orbit, arrive - there.orbit.epoch);
  const at = standsRight(trip, leaveAt, dest.at, arrive);
  // The way out: a burn along the travel is flown to the edge of the spheres, and the way asked for again from there.
  const first = at === undefined ? undefined : wayOut(spheres, parent.gm, exitsAt(spheres, at), dest.at, arrive);
  const nu = first && levelPlace(trip, first.over);
  if (nu === undefined) return NONE;
  const here = onOrbit(from.gm, orbit, nu);
  const toEdge = 2 * from.gm * (1 / size(here.at) - 1 / from.soi);
  const level = mul(here.vel, Math.sqrt(dot(first.over, first.over) + toEdge) / size(here.vel));
  const path = pathOut(spheres, parent.gm, here.at, level, at);
  const need = path && wayOut(spheres, parent.gm, exitsOf(path), dest.at, arrive);
  if (need === undefined) return NONE;
  const edgeSpeed = size(need.over);
  const speed = Math.sqrt(edgeSpeed * edgeSpeed + 2 * from.gm * (1 / low - 1 / from.soi));
  const sinLean = dot(orbit.normal, need.over) / edgeSpeed;
  // Twice the speed times the sine of half the lean.
  const turn = 2 * lowSpeed * Math.sqrt((1 - Math.sqrt(Math.max(0, 1 - sinLean * sinLean))) / 2);
  const capture = captureAt(trip, size(sub(need.arriving, dest.vel)));
  return { cost: Math.abs(speed - lowSpeed) + turn + capture, sinLean, leaveAt: at, arrive };
}

// The place between two of the rough model where the way out lies in the plane of the vessel's orbit: by false position
// on the sine of the lean. undefined = there is none between them.
function flatBetween(trip, a, b) {
  if (!(a.sinLean * b.sinLean < 0)) return undefined;
  let [low, high] = [a, b];
  let here = NONE;
  for (let tries = 0; tries < LEAN_TRIES; tries += 1) {
    const share = low.sinLean / (low.sinLean - high.sinLean);
    here = rough(trip, low.leaveAt + (high.leaveAt - low.leaveAt) * share, low.arrive + (high.arrive - low.arrive) * share);
    if (!(Math.abs(here.sinLean) > LEAN_FLAT)) break;
    if (here.sinLean * low.sinLean > 0) low = here;
    else high = here;
  }
  return Math.abs(here.sinLean) < LEAN_NEAR ? here : undefined;
}

// Where the flown search starts, each start the node of flownAt() with its place: of a grid of times to leave and
// flight times in the rough model, with the places flatBetween() finds on its lines. leaves: the steps of the time to leave.
function startsOf(trip, first, span, leaves) {
  const stepLeave = leaves > 0 ? span / leaves : 0;
  const stepFlight = trip.half * (FLIGHT_MOST - FLIGHT_LEAST) / GRID_FLIGHTS;
  const grid = Array.from({ length: leaves + 1 }, (_, i) => {
    const leaveAt = first + stepLeave * i;
    return Array.from({ length: GRID_FLIGHTS + 1 }, (__, j) => rough(trip, leaveAt, leaveAt + trip.half * FLIGHT_LEAST + stepFlight * j));
  });
  const found = grid.flat();
  grid.forEach((column, i) => column.forEach((here, j) => {
    found.push(i < leaves ? flatBetween(trip, here, grid[i + 1][j]) : undefined, flatBetween(trip, here, column[j + 1] ?? NONE));
  }));
  const sorted = found.filter((place) => place?.cost < Infinity).sort((a, b) => a.cost - b.cost);
  // From a moon the places of one column leave at times up to half a lap of the moon apart.
  const slack = trip.withMoon ? trip.chance / 2 : 0;
  const apart = [];
  for (const place of sorted) {
    const near = (other) => Math.abs(other.leaveAt - place.leaveAt) <= APART * Math.max(stepLeave, slack)
      && Math.abs(other.arrive - place.arrive) <= APART * stepFlight;
    if (apart.length < (leaves > 0 ? FLOWN : LAP_FLOWN) && !apart.some(near)) apart.push(place);
  }
  const flown = apart.map(({ leaveAt, arrive }) => ({ ...flownAt(trip, leaveAt, arrive), leaveAt, arrive }));
  // The two best of the rough model, and the two of its next best that are cheapest flown. The rough model is off where
  // the vessel is slow to leave a large sphere, and the flown cost is high a little beside a narrow valley.
  const others = flown.slice(2).sort((a, b) => a.cost - b.cost).slice(0, 2);
  return { starts: [...flown.slice(0, 2), ...others], stepLeave, stepFlight };
}

// The true anomaly on the vessel's orbit where the burn for a way out costs least. undefined = no place leaves that way.
function burnPlace({ from, orbit }, over) {
  const costAt = (nu) => {
    const here = onOrbit(from.gm, orbit, nu);
    const vel = leaveVelocity(from, here.at, over, orbit.normal);
    return { nu, cost: vel === undefined ? Infinity : size(sub(vel, here.vel)) };
  };
  const step = TURN / PLACE_LOOKS;
  let best = NONE;
  for (let look = 0; look < PLACE_LOOKS; look += 1) {
    const here = costAt(look * step);
    if (here.cost < best.cost) best = here;
  }
  return best === NONE ? undefined : lowest(costAt, best.nu - step, best.nu + step, PLACE_SHARP).nu;
}

// When the vessel is at a true anomaly, of all its laps the time nearest a given one.
function timeNear(orbit, nu, ut) {
  const lap = TURN / orbit.n;
  const at = orbit.epoch + (meanAnomaly(orbit.ecc, nu) - orbit.mean) / orbit.n;
  return at + lap * Math.round((ut - at) / lap);
}

// The node at a time whose path is at the target's own place at a time, the target's pull left out. NONE = none is found.
// over: a first guess of what the vessel leaves the sphere with. into: its velocity against the target as it arrives.
function nodeAt(trip, ut, arrive, over) {
  const { there, parent, spheres, orbit } = trip;
  const here = stateAt(orbit, ut - orbit.epoch);
  const dest = stateAt(there.orbit, arrive - there.orbit.epoch);
  const found = burnTo(spheres, parent.gm, here, ut, dest.at, arrive, AIM_SHARE * there.soi, over);
  if (found === undefined) return NONE;
  const into = sub(stateOn(found.path.on, arrive).vel, dest.vel);
  const eject = size(sub(found.vel, here.vel));
  const capture = captureAt(trip, size(into));
  return { cost: eject + capture, eject, capture, ut, arrive, here, vel: found.vel, path: found.path, into };
}

// The node of the lap nearest a time to leave that arrives at a time, with the burn at the place of that lap where it
// costs least. Never before now.
function flownAt(trip, leaveAt, arrive) {
  const { there, parent, spheres, orbit, now, lap } = trip;
  const at = (nu, over) => {
    const ut = timeNear(orbit, nu, leaveAt);
    return nodeAt(trip, ut < now ? ut + lap : ut, arrive, over);
  };
  // A first way out: what is asked for at each body's own place.
  const first = wayOut(spheres, parent.gm, exitsAt(spheres, leaveAt), placeAt(there.orbit, arrive), arrive);
  let nu = first && burnPlace(trip, first.over);
  let node = nu === undefined ? NONE : at(nu, first.over);
  // The place follows from what the vessel leaves the sphere with, and that from the place: so the place is looked
  // for again from the node's own way out.
  for (let pass = 1; pass < PLACE_PASSES && node !== NONE; pass += 1) {
    const over = stateOn(node.path.out, node.path.exitAt).vel;
    const next = burnPlace(trip, over);
    if (next === undefined || Math.abs(signed(next - nu)) < PLACE_SAME) break;
    const again = at(next, over);
    if (!(again.cost < node.cost)) break;
    [nu, node] = [next, again];
  }
  return node;
}

// The node of flownAt() a step in the time to leave and in the arrival on from another one. The time to leave stays
// between the two ends of the search.
function stepFrom(trip, from, later, longer, [first, last]) {
  const leaveAt = clamp(from.leaveAt + later, first, last);
  const arrive = from.arrive + longer;
  return { ...flownAt(trip, leaveAt, arrive), leaveAt, arrive };
}

// The first step of the flown search in the time to leave. From a moon: whole laps of the moon, after which the moon
// stands as it stood, or IN_CHANCE of a lap where the search has one chance only.
function firstStep({ lap, chance, withMoon }, stepLeave) {
  if (!withMoon) return stepLeave > 0 ? Math.max(stepLeave / 2, lap) : 0;
  return stepLeave > 0 ? Math.max(1, Math.round(stepLeave / 2 / chance)) * chance : chance * IN_CHANCE;
}

// The next smaller step in the time to leave: half. From a moon: fewer whole laps of the moon down to one, then
// IN_CHANCE of a lap, then half.
function smallerStep({ chance, withMoon }, byLeave) {
  if (!withMoon || byLeave < chance) return byLeave / 2;
  return byLeave > chance ? Math.max(1, Math.round(byLeave / 2 / chance)) * chance : chance * IN_CHANCE;
}

// The cheapest node near a start: the time to leave and the arrival are stepped either way, a step that is cheaper is
// taken again while it is, and the steps are made smaller where none is. ends: the first and the last time to leave.
function closedIn(trip, start, stepLeave, stepFlight, ends) {
  let best = start;
  let byLeave = firstStep(trip, stepLeave);
  let byArrive = stepFlight / 2;
  // A step in the time to leave under one lap would leave the burn on its lap.
  const fine = Math.max(trip.lap, LEAVE_SHARP * (trip.withMoon ? trip.chance : stepLeave));
  for (let round = 0; round < ROUNDS_MOST; round += 1) {
    const moves = [];
    if (byLeave > 0 && byLeave >= fine) moves.push([byLeave, 0], [-byLeave, 0]);
    if (byArrive >= ARRIVE_SHARP * trip.half) moves.push([0, byArrive], [0, -byArrive]);
    if (moves.length === 0) break;
    let better = best;
    let helped;
    for (const move of moves) {
      const here = stepFrom(trip, best, ...move, ends);
      if (here.cost < better.cost) [better, helped] = [here, move];
    }
    if (helped === undefined) {
      byLeave = smallerStep(trip, byLeave);
      byArrive /= 2;
    }
    for (let again = 0; helped !== undefined && again < AGAIN_MOST; again += 1) {
      const here = stepFrom(trip, better, ...helped, ends);
      if (!(here.cost < better.cost)) break;
      better = here;
    }
    best = better;
  }
  return best;
}

// The nodes that leave between a first time and `span` after it, one near each of the best places of the grid, the
// cheapest first. leaves: as startsOf() takes it, 0 = one chance to leave only, from the first time on.
function searched(trip, first, span, leaves) {
  const { starts, stepLeave, stepFlight } = startsOf(trip, first, span, leaves);
  return starts.map((start) => closedIn(trip, start, stepLeave, stepFlight, [first, first + span]))
    .filter((node) => node.cost < Infinity)
    .sort((a, b) => a.cost - b.cost);
}

// A node aimed at the target's centre, with its burn changed by the least that puts the lowest point of its path round
// the target at the pass, or as near it as the vessel gets. round: that path. undefined = it never comes inside the sphere.
function onPass(trip, node) {
  const { there, parent, spheres, pass } = trip;
  const { ut, here, arrive } = node;
  const target = { dest: there.orbit, soi: there.soi, pull: there.gm };
  const near = arrive - there.soi / size(node.into);
  // A velocity flown to the target. swing: of its path round the target, as a share of the swing of the pass: of the
  // size of 1 where the lowest point is at the pass.
  const flown = (vel) => {
    const path = pathOut(spheres, parent.gm, here.at, vel, ut);
    const round = path && pathRound(path.on, target, PAST_ARRIVAL * (arrive - path.leftAt), near);
    if (round === undefined) return undefined;
    const share = Math.sqrt(round.sma * (1 - round.ecc * round.ecc) / (pass * pass * (2 / pass - 1 / round.sma)));
    return { vel, path, round, swing: mul(round.normal, share) };
  };
  const start = flown(node.vel);
  if (start === undefined) return undefined;
  // The way the target itself goes round first. A slow vessel can be out of reach of that pass: then the other way.
  const off = (flight) => Math.abs(size(flight.swing) - 1);
  let found = sizeBurn(here.at, start, flown, there.orbit.normal, PASS_SHARP);
  if (off(found) >= PASS_SHARP) {
    const other = sizeBurn(here.at, start, flown, mul(there.orbit.normal, -1), PASS_SHARP);
    if (off(other) < off(found)) found = other;
  }
  // A burn deep in a moon's sphere can move a far pass all but one way only. Where that way leads over the poles neither
  // way round is reached: the pass then goes where the burn moves it.
  if (off(found) >= PASS_SHARP) {
    const either = sizeBurn(here.at, start, flown, undefined, PASS_SHARP);
    if (off(either) < off(found)) found = either;
  }
  const { sma, ecc } = found.round;
  const low = sma * (1 - ecc);
  const eject = size(sub(found.vel, here.vel));
  // The burn at the lowest point into a circle there.
  const capture = Math.sqrt(there.gm * (2 / low - 1 / sma)) - Math.sqrt(there.gm / low);
  return { ...node, vel: found.vel, path: found.path, round: found.round, eject, capture, cost: eject + capture };
}

// Whether a path stays out of the spheres of some bodies from a time until a time.
function clearOf(path, bodies, from, until) {
  return bodies.every((body) => !(nearestTo(path, body.orbit, from, until - from, body.soi).gap < body.soi));
}

// From the body's direction of travel back along the vessel's orbit to the place of a burn: rad, 0 up to a full turn.
function ejectAngle(orbit, body, at, ut) {
  const travel = stateAt(body, ut - body.epoch).vel;
  // The direction of travel laid into the plane of the vessel's orbit.
  const flat = unit(sub(travel, mul(orbit.normal, dot(travel, orbit.normal))));
  return wrap(Math.atan2(-dot(at, cross(orbit.normal, flat)), dot(at, flat)));
}

// A node of the search made ready: its burn closed in on within its lap, its path set on the pass, and the burn moved on
// chance by chance while its way out runs through the sphere of a moon. undefined = no node comes of it.
function finished(trip, found) {
  const { from, there, orbit, now, lap, chance, spheres, inWay, others } = trip;
  const within = IN_LAP * lap;
  const over = stateOn(found.path.out, found.path.exitAt).vel;
  const inLap = (ut) => (ut < now ? NONE : nodeAt(trip, ut, found.arrive, over));
  const fine = lowest(inLap, found.ut - within, found.ut + within, IN_LAP_SHARP * lap);
  let node = fine.cost < found.cost ? fine : found;
  // Whether a way out stays clear, inside each of its spheres, of the spheres that can lie in the way there.
  const clear = ({ legs, exits }) => exits.every((until, index) => clearOf(legs[index], inWay[index], legs[index].epoch, until));
  const laps = Math.max(...spheres.map((body, index) => lapsToClear(inWay[index], body.gm, chance)));
  for (let moved = 0; moved <= laps && node !== NONE; moved += 1, node = flownAt(trip, node.ut + chance, node.arrive)) {
    // The pass moves the way out by little: a way that is not clear before it is not flown to the pass.
    if (!clear(node.path)) continue;
    const passing = onPass(trip, node);
    if (passing === undefined) return undefined;
    const { ut, here, path, round } = passing;
    // A later chance hardly moves the way on round the parent: through another body's sphere there, the node is given up.
    if (!clearOf(path.on, others, path.leftAt, round.epoch)) return undefined;
    if (clear(path)) {
      // The lowest point of the pass: the path round the target starts where the vessel comes inside its sphere.
      const passAt = round.epoch - round.mean / round.n;
      return {
        ut,
        burn: inNodeFrame(here, sub(passing.vel, here.vel)),
        eject: passing.eject,
        capture: passing.capture,
        arrive: passAt,
        flight: passAt - ut,
        place: placeAt(there.orbit, passAt),
        into: size(passing.into),
        angle: ejectAngle(orbit, from.orbit, here.at, ut),
        ecc: path.out.ecc,
      };
    }
  }
  return undefined;
}

// The node at the chance of one that was worked out before, closed in on anew for the orbit as it is. undefined = none.
function atChanceOf(trip, shown) {
  const { chance, half } = trip;
  const start = { ...flownAt(trip, shown.ut, shown.arrive), leaveAt: shown.ut, arrive: shown.arrive };
  const stepFlight = half * (FLIGHT_MOST - FLIGHT_LEAST) / GRID_FLIGHTS;
  const node = closedIn(trip, start, 0, stepFlight, [shown.ut - chance / 2, shown.ut + chance / 2]);
  return node.cost < Infinity ? finished(trip, node) : undefined;
}

/**
 * The node to a body that goes round the same parent as the body the vessel goes round, or from a moon the same parent
 * as the moon's planet: the cheapest burn that leaves before the bodies stand the same way again, on a path that passes
 * the body passOver() from its centre.
 * @param {object[]} bodies  as tripTo() of ui/trips.js takes them
 * @param {object} vessel    as tripTo() takes it
 * @param {object} phase     the phase of the trip of tripTo() to that body
 * @param {object} [shown]   a node this gave before for all but the same orbit, whose chance to leave is to be kept
 * @returns {object|undefined} ut: the time of the burn. burn: { radial, normal, prograde } as the game's node takes it,
 *   m/s. eject: its size. capture: the burn at the pass into a circle. arrive: the time of the pass. flight: s from the
 *   burn to it. place: where the body is then, from the parent's centre. into: m/s against the body as the vessel comes
 *   to its sphere. angle: from the direction of travel of the body the vessel leaves back along its orbit to the burn,
 *   rad. ecc: the eccentricity of the path out. undefined = no node is found, or the two bodies keep step
 */
export function nodeToBody(bodies, vessel, to, phase, now, shown) {
  const span = windowLap(phase);
  if (!(span < Infinity)) return undefined;
  const trip = tripOf(bodies, vessel, to, now);
  // From a moon two chances days apart can cost all but the same, and a search made anew could land on the other one.
  const kept = trip.withMoon && shown?.ut > now ? atChanceOf(trip, shown) : undefined;
  if (kept !== undefined) return kept;
  // Cheapest: the burn and the capture into a circle at the pass together.
  const ahead = searched(trip, now, span, Math.max(1, Math.min(GRID_LEAVES, Math.round(span / trip.chance))));
  // The next chance to leave: the next lap, or from a moon the next lap of the moon.
  const soon = searched(trip, now + trip.lap / 2, trip.chance - trip.lap, 0);
  const [best = NONE] = ahead;
  const [next = NONE] = soon;
  // Before the best moment of a window the node waits for it. After it the node leaves at the next chance, for as long
  // as that costs OPEN_SHARE of the best node ahead at the most.
  const past = (best.ut - now) * 2 > span;
  const open = next.cost <= best.cost || (past && next.cost <= OPEN_SHARE * best.cost);
  // The other nodes of the search stand in for one whose way runs through the sphere of another body.
  for (const found of open ? [...soon, ...ahead] : [...ahead, ...soon]) {
    const node = finished(trip, found);
    if (node !== undefined) return node;
  }
  return undefined;
}

// The way out of a moon's sphere on the way down to its planet, a unit vector: from the plane of the vessel's orbit a
// share of the way up to straight against the moon's travel at a time. 0 = in that plane, 1 = against the travel.
function wayDown({ from, orbit }, at, upright) {
  const against = mul(unit(stateAt(from.orbit, at - from.orbit.epoch).vel), -1);
  const flat = sub(against, mul(orbit.normal, dot(against, orbit.normal)));
  return unit(add(flat, mul(sub(against, flat), upright)));
}

// The burn at a time whose path leaves the moon's sphere a set way, with the least speed there that puts the lowest
// point of the path round the parent `low` from its centre. NONE = no burn there does it.
function dropAt({ from, parent, orbit, low }, ut, way) {
  const here = stateAt(orbit, ut - orbit.epoch);
  const most = size(stateAt(from.orbit, ut - from.orbit.epoch).vel);
  const droppedBy = (speed) => {
    const vel = leaveVelocity(from, here.at, mul(way, speed), orbit.normal);
    const path = vel && pathOut([from], parent.gm, here.at, vel, ut);
    return path && { speed, vel, path, off: path.on.sma * (1 - path.on.ecc) / low - 1 };
  };
  // From all but no speed left at the edge to the moon's own speed, which would let the vessel fall straight down.
  let before;
  for (let stride = 1; stride <= DOWN_STRIDES; stride += 1) {
    const there = droppedBy(most * stride / DOWN_STRIDES);
    if (before?.off > 0 && there?.off <= 0) {
      const speed = closeIn((by) => droppedBy(by)?.off ?? NaN, before.speed, before.off, there.speed, there.off, DOWN_SHARP);
      const at = speed === undefined ? undefined : droppedBy(speed);
      if (at !== undefined) return { cost: size(sub(at.vel, here.vel)), ut, here, ...at };
    }
    before = there ?? before;
  }
  return NONE;
}

// The node down whose way out is that of wayDown() for a share, with the burn on the next lap where it costs least. The
// burn's place and the way out are worked out in passes, each from the way out of the one before.
function leanedDown(trip, upright) {
  const { from, parent, orbit, now, lap, low } = trip;
  // A first guess of the speed at the edge: what a half ellipse from the moon's distance down to the low orbit leaves
  // of the moon's own speed.
  const moon = stateAt(from.orbit, now + lap / 2 - from.orbit.epoch);
  const distance = size(moon.at);
  const left = size(moon.vel) - Math.sqrt(parent.gm * (2 / distance - 2 / (distance + low)));
  let exitAt = now + lap / 2;
  let speed = left;
  let node = NONE;
  for (let pass = 0; pass < DOWN_PASSES; pass += 1) {
    const way = wayDown(trip, exitAt, upright);
    const nu = burnPlace(trip, mul(way, speed));
    if (nu === undefined) break;
    const ut = orbit.epoch + timeTo(orbit, nu);
    const next = dropAt(trip, ut < now ? ut + lap : ut, way);
    // A pass that finds no burn leaves the node of the pass before: its lowest point is right all the same.
    if (next === NONE) break;
    node = next;
    ({ speed, path: { exitAt } } = node);
  }
  return node === NONE ? NONE : { ...node, upright };
}

/**
 * The node from an orbit round a moon down to the body the moon goes round: the burn on the next lap whose path has its
 * lowest point round that body at the height of a low orbit there, the smallest of the burns wayDown() leads to.
 * @param {object[]} bodies  as tripTo() of ui/trips.js takes them
 * @param {object} vessel    as tripTo() takes it
 * @returns {object|undefined} as nodeToBody() gives it, without into: arrive is the time of the lowest point, place the
 *   direction to it, capture the burn there into the low orbit. undefined = no such burn is found
 */
export function nodeDown(bodies, vessel, now) {
  const from = bodies[vessel.body];
  const parent = bodies[from.parent];
  const { orbit } = vessel;
  const lap = TURN / orbit.n;
  const low = lowOrbit(parent);
  const trip = { from, parent, orbit, now, lap, low };
  // In the plane of the orbit the burn turns nothing, but the vessel has to leave faster: the cheapest lies between.
  // Where the plane lies too far off the travel there is no node near it, and the search goes on toward the travel.
  let node = lowest((upright) => leanedDown(trip, upright), 0, 1, DOWN_LEAN_SHARP);
  const { upright } = node;
  // The burn is moved on by a lap for as long as the way down runs through the sphere of another moon.
  const others = roundParent(bodies, parent, from);
  const laps = lapsToClear(others, parent.gm, lap);
  for (let moved = 0; moved <= laps && node !== NONE; moved += 1) {
    const { ut, here, vel, path } = node;
    const lowAt = timeAt(path.on, 0, path.exitAt);
    if (clearOf(path.on, others, path.exitAt, lowAt)) {
      return {
        ut,
        burn: inNodeFrame(here, sub(vel, here.vel)),
        eject: node.cost,
        capture: Math.sqrt(parent.gm * (2 / low - 1 / path.on.sma)) - Math.sqrt(parent.gm / low),
        arrive: lowAt,
        flight: lowAt - ut,
        place: path.on.toPe,
        angle: ejectAngle(orbit, from.orbit, here.at, ut),
        ecc: path.out.ecc,
      };
    }
    node = dropAt(trip, ut + lap, wayDown(trip, path.exitAt + lap, upright));
  }
  return undefined;
}
