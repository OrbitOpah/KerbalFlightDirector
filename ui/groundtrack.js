// Where a flight path runs over the ground of a turning body: the place under the vessel at a time, its laps from one
// crossing of the equator going north to the next, where it meets the ground and passes a place, and when the ground is dark.
// Numbers in, numbers out. No page, no telemetry. Degrees: a longitude counts east, a latitude north. A path is one of path.js.

import { DEG, GOLDEN, TURN, clamp, dot } from "./maths.js";
import { stateAt, timeAt } from "./path.js";

// Two places of a track lie at most this far apart on the ground, degrees: a line through them reads as a curve.
const STEP_DEG = 3;
// A track has at most this many places. On a lap of many days they then stand further apart than STEP_DEG.
const PLACES_MOST = 720;
// The night is worked out at every so many degrees of latitude, and closer where its edge bends at the end of the polar day.
const NIGHT_STEP_DEG = 2;
const NIGHT_FINEST_DEG = 0.01;
// The search for the ground looks at the path every so many degrees over the ground: half a cell of a grid of 2 degrees.
const SEARCH_STEP_DEG = 1;
// It closes in on the place where the path goes under until two looks are this many s apart.
const SEARCH_SHARP_S = 0.05;
// A pass of a place is pinned down to this, s: its time is written in whole seconds.
const PASS_SHARP_S = 0.1;
// Passes are looked for over this many turns of the body at most. On an orbit that takes many days a place that sees the
// vessel at all sees it once a turn, and the looks of a longer search would stand too far apart to find a pass.
const PASS_TURNS_MOST = 12;
// The ends of the stretch on which a place sees the vessel are pinned down to this, s: a fraction of a px on a map.
const VIEW_SHARP_S = 1;
// A ring round a place is drawn through a place at every so many degrees of bearing.
const RING_STEP_DEG = 4;

/** A longitude as -180 to 180. */
export function fold(lon) {
  return ((lon + 180) % 360 + 360) % 360 - 180;
}

/**
 * The place on the ground under a place in the frame of the orbit numbers, m from the body's centre, at a time.
 * @returns {number[]} [longitude, latitude]. The longitude is not folded
 */
export function under(at, spin, ut) {
  const turn = spin.turn - 360 * (ut - spin.at) / spin.period;
  return [turn + Math.atan2(at[1], at[0]) / DEG, Math.asin(at[2] / Math.hypot(at[0], at[1], at[2])) / DEG];
}

/**
 * Where the vessel of a path is over the ground at a time.
 * @param {{turn: number, at: number, period: number}} spin  the longitude under the direction the orbit numbers count
 *   from at the game time at, and the s the body takes to turn once
 * @returns {number[]} [longitude, latitude]. The longitude is not folded
 */
export function overGround(path, spin, ut) {
  return under(stateAt(path, ut).at, spin, ut);
}

/** The game time at which the vessel of a closed path last crossed the equator going north, at or before a time. */
export function lapStart(path, ut) {
  // The place at a true anomaly nu is toPe cos nu + across sin nu: it is on the equator going north at this one.
  const nu = Math.atan2(-path.toPe[2], path.across[2]);
  return timeAt(path, nu, ut - TURN / path.n);
}

/**
 * The track of a path over the ground between two times, as places to draw a line through.
 * @param {number} [near]  the longitude the first place is to be written next to. Left out: folded
 * @returns {number[][]} [longitude, latitude, game time, m from the body's centre] per place. The longitudes run on past
 *   180 and -180, so the line has no jump in it
 */
export function trackOf(path, spin, from, to, near) {
  // r x v of the path, m2/s: divided by the square of the distance it is how fast the vessel goes round, rad/s.
  const swing = Math.sqrt(path.gm * path.sma * (1 - path.ecc * path.ecc));
  const turning = 360 / Math.abs(spin.period);
  const shortest = (to - from) / PLACES_MOST;
  const places = [];
  let ut = from;
  let last = near;
  for (;;) {
    const { at } = stateAt(path, ut);
    const [lon, lat] = under(at, spin, ut);
    last = last === undefined ? fold(lon) : lon + 360 * Math.round((last - lon) / 360);
    places.push([last, lat, ut, Math.hypot(at[0], at[1], at[2])]);
    if (ut >= to) return places;
    const round = swing / (at[0] * at[0] + at[1] * at[1] + at[2] * at[2]) / DEG;
    // The body turns under the vessel as it goes round: both count, whichever way the two run.
    ut = Math.min(ut + Math.max(STEP_DEG / (round + turning), shortest), to);
  }
}

/**
 * The laps a vessel on a closed path flies over the ground, the one it is on first.
 * @param {number} [from]  the first lap is drawn from this game time on, when that is after its start
 * @param {number} [until]  the laps end at this game time: one that begins after it is left out
 * @returns {{start: number, lap: number, laps: number[][][]}} when the first lap began, the s a lap takes, and the
 *   places of each lap as trackOf() gives them, one line through all of them
 */
export function lapsOf(path, spin, ut, count, from = -Infinity, until = Infinity) {
  const start = lapStart(path, ut);
  const lap = TURN / path.n;
  const laps = [];
  let near;
  for (let i = 0; i < count; i += 1) {
    const begin = Math.max(start + i * lap, from);
    const end = Math.min(start + (i + 1) * lap, until);
    if (!(end > begin)) break;
    const places = trackOf(path, spin, begin, end, near);
    near = places[places.length - 1][0];
    laps.push(places);
  }
  return { start, lap, laps };
}

/** The game time at which the vessel of a path that does not close crosses the equator going north. undefined = never. */
export function northCrossing(path) {
  return timeAt(path, Math.atan2(-path.toPe[2], path.across[2]), -Infinity);
}

/**
 * When the vessel of a path is first under the ground on a stretch of it. With from after to the stretch is searched
 * backwards: the last time before from.
 * @param {(lon: number, lat: number) => number} groundAt  m from the body's centre to the ground at a place
 * @returns {number|undefined} game time. undefined = over the ground all the way
 */
export function meetsGround(path, spin, from, to, groundAt) {
  const swing = Math.sqrt(path.gm * path.sma * (1 - path.ecc * path.ecc));
  const turning = 360 / Math.abs(spin.period);
  const look = (ut) => {
    const { at } = stateAt(path, ut);
    const [lon, lat] = under(at, spin, ut);
    const far = Math.hypot(at[0], at[1], at[2]);
    return { below: far < groundAt(lon, lat), far };
  };
  let ut = from;
  let here = look(ut);
  while (!here.below) {
    if (ut === to) return undefined;
    const step = SEARCH_STEP_DEG / (swing / (here.far * here.far) / DEG + turning);
    const next = to >= from ? Math.min(ut + step, to) : Math.max(ut - step, to);
    const there = look(next);
    if (there.below) return goesUnder(look, ut, next);
    ut = next;
    here = there;
  }
  return from;
}

/** The time between one over the ground and one under it at which the path goes under, by halving. */
function goesUnder(look, over, below) {
  while (Math.abs(below - over) > SEARCH_SHARP_S) {
    const middle = (over + below) / 2;
    if (look(middle).below) below = middle;
    else over = middle;
  }
  return below;
}

/** The way from the body's centre to a place on its ground, as a vector of length 1. */
export function toward({ lat, lon }) {
  return [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG)];
}

/**
 * The time on a stretch of a path at which its vessel is closest to a place over the ground. Golden section search: the
 * stretch brackets one such time.
 * @param {number[]} way  toward() the place
 * @returns {{ut: number, near: number, far: number}} near: the cosine of the angle over the ground between the place and
 *   the vessel then. far: m from the body's centre to the vessel then
 */
function closestOver(path, spin, way, low, high) {
  const near = (ut) => {
    const [lon, lat] = overGround(path, spin, ut);
    return dot(toward({ lon, lat }), way);
  };
  let left = high - GOLDEN * (high - low);
  let right = low + GOLDEN * (high - low);
  let atLeft = near(left);
  let atRight = near(right);
  while (high - low > PASS_SHARP_S) {
    if (atLeft > atRight) {
      high = right;
      right = left;
      atRight = atLeft;
      left = high - GOLDEN * (high - low);
      atLeft = near(left);
    } else {
      low = left;
      left = right;
      atLeft = atRight;
      right = low + GOLDEN * (high - low);
      atRight = near(right);
    }
  }
  const ut = (low + high) / 2;
  const { at } = stateAt(path, ut);
  return { ut, near: near(ut), far: Math.hypot(at[0], at[1], at[2]) };
}

/**
 * The looks along a flight that its passes are found from: where its vessel is over the ground at a row of game times.
 * @param {{path: object, from: number, to: number}[]} legs  the flight: stretches of paths, each between two game times,
 *   in the order they are flown. Nothing is looked at later than PASS_TURNS_MOST turns of the body after the first
 * @returns {{looks: object[], soon: number[]}|null} per look way (toward() the place under the vessel), ut, far (m from
 *   the body's centre to the vessel), its leg and the game time that leg is looked at up to. soon: toward() where the
 *   vessel is a moment after the first look. null = the flight is too short to look along
 */
function looksAlong(legs, spin) {
  const until = legs.length === 0 ? 0 : legs[0].from + PASS_TURNS_MOST * Math.abs(spin.period);
  const looks = [];
  for (const leg of legs) {
    const to = Math.min(leg.to, until);
    if (!(to > leg.from)) continue;
    for (const [lon, lat, ut, far] of trackOf(leg.path, spin, leg.from, to)) {
      // A leg starts where the one before it ended: that place is looked at once.
      if (looks.length === 0 || ut > looks[looks.length - 1].ut) looks.push({ way: toward({ lon, lat }), ut, far, leg, to });
    }
  }
  if (looks.length < 2) return null;
  // Where the vessel is a moment after the first look: it says whether the vessel is closing in on a place at the start.
  const [first, second] = looks;
  const [soonLon, soonLat] = overGround(first.leg.path, spin, first.ut + Math.min(1, (second.ut - first.ut) / 2));
  return { looks, soon: toward({ lon: soonLon, lat: soonLat }) };
}

/**
 * The passes of one place along the looks of a flight, in the order they come: each time the vessel is closest to the
 * place over the ground while the place has it over its horizon. The body counts as a smooth ball.
 * @param {number[]} nears  per look the cosine of the angle over the ground between the place and the vessel
 * @param {number} most  no more passes than this are looked for
 * @returns {{ut: number, off: number, far: number, look: number}[]} the game time of a pass, how far the path runs past
 *   the place there (rad over the ground), m from the body's centre to the vessel then, and the look it was found at
 */
function passesAlong({ looks, soon }, spin, way, nears, radius, most) {
  const passes = [];
  for (let i = 0; i < looks.length - 1 && passes.length < most; i += 1) {
    // Closer than the look before and no further than the look after: the closest point lies between those two.
    const closing = i === 0 ? dot(soon, way) > nears[0] : nears[i] > nears[i - 1];
    if (!closing || nears[i] < nears[i + 1]) continue;
    const here = looks[i];
    const next = looks[i + 1];
    const low = i === 0 ? here.ut : Math.max(looks[i - 1].ut, here.leg.from);
    let pass = closestOver(here.leg.path, spin, way, low, Math.min(next.ut, here.to));
    if (next.leg !== here.leg) {
      // The look is the last of its leg: the closest point can lie on the leg after it as well.
      const after = closestOver(next.leg.path, spin, way, next.leg.from, next.ut);
      if (after.near > pass.near) pass = after;
    }
    // Over the horizon of the place: the angle between the two is under the one whose cosine is radius / far.
    if (pass.near > radius / pass.far) passes.push({ ut: pass.ut, off: Math.acos(clamp(pass.near, -1, 1)), far: pass.far, look: i });
  }
  return passes;
}

/**
 * The next pass of each of some places on the ground: the time the vessel of a flight is closest to the place over the
 * ground while the place has it over its horizon.
 * @param {{path: object, from: number, to: number}[]} legs  the flight, as looksAlong() takes it
 * @param {{lon: number, lat: number}[]} places
 * @param {number} radius  of the body, m
 * @returns {({ut: number, off: number}|null)[]} per place the game time of its pass and how far the path runs past the
 *   place there, rad over the ground. null = it has no pass on this flight
 */
export function nextPasses(legs, spin, places, radius) {
  const along = looksAlong(legs, spin);
  if (along === null) return places.map(() => null);
  return places.map((place) => {
    const way = toward(place);
    const [pass] = passesAlong(along, spin, way, along.looks.map((look) => dot(look.way, way)), radius, 1);
    return pass === undefined ? null : { ut: pass.ut, off: pass.off };
  });
}

/**
 * The game time at which a place gets the vessel of a flight over its horizon, or loses it, next to a pass.
 * @param {(ut: number) => boolean} sees  whether the place has the vessel over its horizon at a game time
 * @param {object} pass  one of passesAlong()
 * @param {number} way  -1 = before the pass, 1 = after it
 * @returns {number} game time: that of the first or the last look where the place sees the vessel all the way to it
 */
function edgeOfView(sees, looks, nears, radius, pass, way) {
  let inside = pass.ut;
  const before = looks[pass.look].ut <= pass.ut ? pass.look : pass.look - 1;
  for (let i = way < 0 ? before : before + 1; i >= 0 && i < looks.length; i += way) {
    if (nears[i] > radius / looks[i].far) {
      inside = looks[i].ut;
      continue;
    }
    let outside = looks[i].ut;
    while (Math.abs(outside - inside) > VIEW_SHARP_S) {
      const middle = (inside + outside) / 2;
      if (sees(middle)) inside = middle;
      else outside = middle;
    }
    return inside;
  }
  return inside;
}

/**
 * The next passes of one place on the ground, each with the stretch of the flight on which the place has the vessel over
 * its horizon.
 * @param {{path: object, from: number, to: number}[]} legs  the flight, as looksAlong() takes it
 * @param {number} most  how many passes at the most
 * @returns {{passes: object[], far: number|undefined}} per pass ut and off as nextPasses() has them, and from and to,
 *   the game times of its stretch. far: m from the body's centre to the vessel at the first pass, or without a pass
 *   where the flight comes closest to the place over the ground. undefined = no flight to look along
 */
export function passesOf(legs, spin, place, radius, most) {
  const along = looksAlong(legs, spin);
  if (along === null) return { passes: [], far: undefined };
  const { looks } = along;
  const way = toward(place);
  const nears = looks.map((look) => dot(look.way, way));
  const sees = (ut) => {
    const leg = legs.reduce((last, one) => (one.from <= ut ? one : last), legs[0]);
    const { at } = stateAt(leg.path, ut);
    const [lon, lat] = under(at, spin, ut);
    return dot(toward({ lon, lat }), way) > radius / Math.hypot(at[0], at[1], at[2]);
  };
  const passes = passesAlong(along, spin, way, nears, radius, most).map((pass) => ({
    ut: pass.ut,
    off: pass.off,
    far: pass.far,
    from: edgeOfView(sees, looks, nears, radius, pass, -1),
    to: edgeOfView(sees, looks, nears, radius, pass, 1),
  }));
  const closest = nears.indexOf(Math.max(...nears));
  return { passes, far: passes[0]?.far ?? looks[closest].far };
}

/**
 * Everything one reach over the ground away from a place, as places to draw a line through.
 * @param {number} reach  rad over the ground
 * @returns {number[][]} [longitude, latitude] per place. The longitudes run on past 180 and -180, so the line has no
 *   jump in it: round a pole it ends a whole turn from where it began
 */
export function ringRound({ lat, lon }, reach) {
  const north = lat * DEG;
  const places = [];
  let last;
  for (let bearing = 0; bearing <= 360; bearing += RING_STEP_DEG) {
    const way = bearing * DEG;
    const there = Math.asin(clamp(Math.sin(north) * Math.cos(reach) + Math.cos(north) * Math.sin(reach) * Math.cos(way), -1, 1));
    const east = Math.atan2(Math.sin(way) * Math.sin(reach) * Math.cos(north), Math.cos(reach) - Math.sin(north) * Math.sin(there));
    const at = lon + east / DEG;
    last = last === undefined ? at : at + 360 * Math.round((last - at) / 360);
    places.push([last, there / DEG]);
  }
  return places;
}

/**
 * The direction to the Sun in the frame of the orbit numbers, a unit vector, from the place it stands over.
 * @param {{turn: number, at: number}} spin  as overGround() takes it: sunLon is read at the same game time
 */
export function sunDirection(spin, sunLon, sunLat) {
  const east = (sunLon - spin.turn) * DEG;
  const north = sunLat * DEG;
  return [Math.cos(north) * Math.cos(east), Math.cos(north) * Math.sin(east), Math.sin(north)];
}

/** True while the ground under the vessel of a path has the Sun over its horizon. */
export function isLit(path, sun, ut) {
  return dot(stateAt(path, ut).at, sun) > 0;
}

/**
 * When the ground under the vessel of a path goes dark or light on a stretch of it: the first time each way. The Sun
 * counts as standing still in the frame of the orbit numbers, which holds for a few laps.
 * @param {number[]} sun  sunDirection()
 * @returns {{ut: number, lit: boolean}[]} in the order they come. lit: the light comes
 */
export function lightChanges(path, sun, from, to) {
  // The place at a true anomaly nu is toPe cos nu + across sin nu: it has the Sun on its horizon where this is 0.
  const along = dot(path.toPe, sun);
  const beside = dot(path.across, sun);
  if (Math.hypot(along, beside) < 1e-9) return [];
  const dawn = Math.atan2(-along, beside);
  return [{ nu: dawn, lit: true }, { nu: dawn + Math.PI, lit: false }]
    .map(({ nu, lit }) => ({ ut: timeAt(path, nu, from), lit }))
    .filter((change) => change.ut !== undefined && change.ut <= to)
    .sort((a, b) => a.ut - b.ut);
}

/**
 * Whether it is day at a place that stands still on the ground, and how long until that changes.
 * @param {number} period  the s the body takes to turn once: the Sun's longitude falls by 360 in that time
 * @returns {{lit: boolean, wait: number|undefined}} wait in s. undefined = the Sun does not set or rise there
 */
export function lightAt(lon, lat, sunLon, sunLat, period) {
  const reach = dayReach(lat, sunLat);
  // How far the place is east of the Sun, counted the way the body turns: it grows as time passes.
  const ahead = Math.sign(period) * fold(lon - sunLon);
  const lit = Math.abs(ahead) < reach;
  if (reach <= 0 || reach >= 180) return { lit, wait: undefined };
  const until = lit ? reach - ahead : (ahead > 0 ? 360 : 0) - reach - ahead;
  return { lit, wait: until / 360 * Math.abs(period) };
}

/**
 * How far east and west of the Sun's longitude it is day at a latitude, degrees. 90 everywhere while the Sun stands over
 * the equator. 180 = the Sun does not set at that latitude, 0 = it does not rise.
 */
export function dayReach(lat, sunLat) {
  return Math.acos(clamp(-Math.tan(lat * DEG) * Math.tan(sunLat * DEG), -1, 1)) / DEG;
}

/**
 * The latitudes the night is drawn at, from north to south, each with its dayReach().
 * @param {number[]} [close]  [south, north, step]: more rows between two latitudes, for a map that shows only that part
 * @returns {number[][]} [latitude, reach] per row
 */
export function nightRows(sunLat, close) {
  const lats = [];
  for (let lat = 90; lat >= -90; lat -= NIGHT_STEP_DEG) lats.push(lat);
  if (close !== undefined) {
    for (let lat = Math.max(close[0], -90); lat <= Math.min(close[1], 90); lat += close[2]) lats.push(lat);
  }
  // Past this latitude the Sun does not set, or not rise. Close to it the reach bends away fast: more rows there.
  const cap = 90 - Math.abs(sunLat);
  for (let under = NIGHT_STEP_DEG; under > NIGHT_FINEST_DEG; under /= 2) lats.push(cap - under, under - cap);
  lats.push(cap, -cap);
  const sorted = [...new Set(lats)].sort((a, b) => b - a);
  return sorted.map((lat) => [lat, dayReach(lat, sunLat)]);
}
