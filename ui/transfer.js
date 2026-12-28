// The model of the XFER window: reads the game's bodies once, and works out from the vessel's orbit and the delta-v on
// board what a trip to each of them costs, when it can leave, and what the two pages and the picked trip show. No drawing.
// Needs the plugin's pack kfdp.xfer and its actions kfdp.xfer.warp, .alarm and .target, and kfdp.node of the group Rndz.

import * as telemetry from "./telemetry.js";
import * as settings from "./settings.js";
import { BODY_KEY, CAN_PLAN_KEY, DV_READY_KEY, LENGTH_UNITS, NODE_ACTION, UT_KEY } from "./constants.js";
import { YEAR_S } from "./clock.js";
import { DEG, TURN, clamp, dot } from "./maths.js";
import { xferBodies } from "./packs.js";
import {
  bearingIn, captureAtMoon, destinations, marksOf, nextWindow, nodeToMoon, orbitAt, phaseAt, placeAt, planeMatch, signed,
  tripTo, windowLap, withMatch, wrap,
} from "./trips.js";
import { nodeDown, nodeToBody } from "./ejection.js";

// The vessel's plane. Its other elements come in with the orbit computed.js hands over.
const OWN_PLANE_KEYS = ["o.inclination", "o.lan", "o.argumentOfPeriapsis"];
// m over sea level.
const ALT_KEY = "v.altitude";
// The delta-v of the whole vessel, m/s, and of one stage: dv.stageDVActual[2]. Both read 0 until dv.ready is true.
const TOTAL_KEY = "dv.totalDVActual";
const STAGE_DV = "dv.stageDVActual";

/** The keys this file reads itself. The vessel's orbit, its situation and its stage number are read in computed.js. */
export const KEYS = [BODY_KEY, UT_KEY, ALT_KEY, ...OWN_PLANE_KEYS, DV_READY_KEY, TOTAL_KEY];

// How many bodies the game has. Every b. key but this one takes a body's number: b.name[2].
const COUNT_KEY = "b.number";
// What is asked of every body. As numbers: m3/s2, its radius and the radius of its sphere of influence in m, and the
// height of its air in m.
const NUMBER_FACTS = ["o.gravParameter", "radius", "soi", "maxAtmosphere"];
// The star answers its own name as the body it goes round (read in the Telemachus source).
const FACT_FIELDS = ["name", "referenceBody", "atmosphere", ...NUMBER_FACTS];
// A body's orbit: m, degrees and s. b.o.trueAnomaly is worked out for the moment of the ask. Not asked of the star: it
// has no orbit, and Telemachus fails on each of these keys for it at every update (all read in its source).
const ORBIT_FIELDS = ["o.sma", "o.eccentricity", "o.inclination", "o.lan", "o.argumentOfPeriapsis", "o.trueAnomaly", "o.period"];
// What Telemachus has no key for: each body's ground and the pressure of its air, out of the plugin's pack kfdp.xfer.
const PACK_KEY = "kfdp.xfer.bodies";
// The plugin sleeps until it is asked, so the pack is given this many updates before the bodies are taken without it.
// The orbits get as long: Telemachus answers in one.
const WAIT_UPDATES = 10;

// The plugin's actions: kfdp.xfer.warp[ut] warps to a game time, kfdp.xfer.alarm[ut,title] sets an alarm of this vessel, in
// place of one of the same title. Telemachus cuts a title at "[" and at every comma.
// kfdp.xfer.target[body] is there because the game refuses tar.setTargetBody of Telemachus after a click on this PC's page.
const TARGET_ACTION = "kfdp.xfer.target";
const WARP_ACTION = "kfdp.xfer.warp";
const ALARM_ACTION = "kfdp.xfer.alarm";
const NOT_IN_A_TITLE = /[[\],]/g;

// v.situation on a closed orbit clear of the ground and the air.
const ORBITING = "ORBITING";
// The height in the header goes to the next unit from this many of the one before: 7 characters hold "9999 km".
const ALT_FULL = 10000;
// The scale of REACH ends at a multiple of this, m/s, and the delta-v on board reaches over this share of it at the most.
const SCALE_STEP = 4000;
const SCALE_SHARE = 0.75;
/** The scale has a number at each end and at the marks between this many parts: the drawing has a place for each. */
export const SCALE_PARTS = 4;
// Left is a caution under this share of what the trip costs.
const TIGHT_SHARE = 0.1;
/** The rows each page has room for: the row places of the drawing. */
export const ROOM = { reach: 11, windows: 8 };
// A name is cut to what its column holds: a body of the list, and a moon under its planet.
const NAME_LENGTH = 8;
const MOON_NAME_LENGTH = 6;
// The calendar looks this far ahead, s: 3 years of the game's clock. Along it this many marks of windows have room
// side by side: windows that come faster than that are not all shown.
const SPAN_S = 3 * YEAR_S;
const WINDOWS_ABREAST = 30;
// A window is open while the angle is within this of the needed one, rad.
const OPEN_WITHIN = DEG;
// WARP TO and ALARM stop this long before the burn, s.
const LEAD_S = 600;
// MATCH PLANE is offered from this angle between the vessel's plane and a moon's up, rad: under it there is nothing to burn.
const MATCH_FROM = 0.05 * DEG;
// The node to a moon meets it when it passes inside this share of the moon's sphere of influence. A graze at the very edge
// does not count.
const MEET_SHARE = 0.9;
// A node that is worked out holds while the vessel's orbit is the one it was worked out for: the semi-major axis within
// this share, the eccentricity within this, and the plane within this angle, rad.
const SAME_SMA = 1e-3;
const SAME_ECC = 1e-3;
const SAME_PLANE = 0.1 * DEG;

// What the player has set: the page and round, which start as SETUP keeps them, the rest of what a trip is to be, the planet
// open to its moons and the body picked (both a body's number, null = none), and how many rows each page's list is scrolled.
let page = settings.atStart("xferPage");
const choice = { land: true, round: settings.atStart("xferTrip") === "round", aero: false };
let opened = null;
let picked = null;
const scrolled = { reach: 0, windows: 0 };
// true from the click that opens a planet until its rows are next worked out.
let revealing = false;
// The number of the body whose list the scroll was last held to. null = none yet.
let listedFrom = null;

// The game's bodies by their number, as trips.js takes them. null = not read yet.
let bodies = null;
// The read: step "none", "count", "facts", "orbits" or "done", the keys it holds, and how many updates a step has waited.
const lookup = { step: "none", keys: [], waited: 0, facts: null };
// The keys of the stages and of MAKE NODE, held while they are on the screen.
let stageKeys = [];
let planKeys = [];
// What a click on an action needs of the picked trip, as the last update had it. null = nothing to act on.
let acting = null;
// The nodes of ejection.js that are worked out, by the number of the body each is aimed at: { node, until } and the mark
// of the orbit it is for. node undefined = none was found. until: the game time from which it is worked out anew.
const aimed = new Map();
// The mark of the vessel's orbit as the last update had it. null = it had none.
let orbitBefore = null;

const NO_KEYS = { node: "gone", plane: "gone", warp: "gone", alarm: "gone", target: "gone" };

// Swaps the keys that are held for others, and hands the new list back.
function swap(held, keys) {
  // New ones first, so a key in both lists never drops to zero users.
  telemetry.want(keys);
  telemetry.drop(held);
  return keys;
}

function numbersOf(fields, index) {
  return fields.map((field) => telemetry.number(`b.${field}[${index}]`));
}

// The facts of every body, without the orbits. parent: -1 for the star, undefined for a body this page cannot place.
function factsOf(count, pack) {
  const names = Array.from({ length: count }, (_, index) => telemetry.read(`b.name[${index}]`));
  const ground = typeof pack === "string" ? xferBodies(pack) : [];
  return names.map((name, index) => {
    const [gm, radius, soi, atmo] = numbersOf(NUMBER_FACTS, index);
    const round = names.indexOf(telemetry.read(`b.referenceBody[${index}]`));
    const known = typeof name === "string" && gm > 0 && radius > 0;
    return {
      index, name, gm, radius, soi,
      parent: !known || round < 0 ? undefined : round === index ? -1 : round,
      air: telemetry.read(`b.atmosphere[${index}]`) === true,
      atmo: atmo ?? 0,
      // undefined without the pack: no word on the ground, and no landing is worked out.
      surface: ground[index]?.surface,
      pressure: ground[index]?.pressure ?? 0,
    };
  });
}

// A body's orbit as trips.js takes it, or undefined: the star, or a number is missing.
function orbitOfBody(body, epoch) {
  if (!(body.parent >= 0)) return undefined;
  const [sma, ecc, inc, lan, argPe, nu, period] = numbersOf(ORBIT_FIELDS, body.index);
  if ([sma, ecc, inc, lan, argPe, nu, period].includes(undefined) || !(ecc < 1) || !(period > 0)) return undefined;
  return orbitAt({ sma, ecc, inc: inc * DEG, lan: lan * DEG, argPe: argPe * DEG, nu: nu * DEG, n: TURN / period }, epoch);
}

// Reads the bodies in three asks, each dropped when it is answered: how many, their facts, then their orbits.
function readBodies() {
  const keysOf = (fields, list) => list.flatMap((body) => fields.map((field) => `b.${field}[${body}]`));
  if (lookup.step === "none") {
    lookup.keys = swap(lookup.keys, [COUNT_KEY]);
    lookup.step = "count";
  } else if (lookup.step === "count") {
    const count = telemetry.number(COUNT_KEY);
    if (count === undefined) return;
    lookup.keys = swap(lookup.keys, [PACK_KEY, COUNT_KEY, ...keysOf(FACT_FIELDS, Array.from({ length: count }, (_, i) => i))]);
    lookup.waited = 0;
    lookup.step = "facts";
  } else if (lookup.step === "facts") {
    // All of Telemachus's answers come in one update. The plugin's pack may come an update or two later.
    if (telemetry.read("b.name[0]") === undefined) return;
    lookup.waited += 1;
    const pack = telemetry.read(PACK_KEY);
    if (typeof pack !== "string" && lookup.waited < WAIT_UPDATES) return;
    lookup.facts = factsOf(telemetry.number(COUNT_KEY), pack);
    const moving = lookup.facts.filter((body) => body.parent >= 0).map((body) => body.index);
    lookup.keys = swap(lookup.keys, keysOf(ORBIT_FIELDS, moving));
    lookup.waited = 0;
    lookup.step = "orbits";
  } else if (lookup.step === "orbits") {
    const epoch = telemetry.number(UT_KEY);
    lookup.waited += 1;
    const answered = lookup.keys.length === 0 || lookup.keys.some((key) => telemetry.read(key) !== undefined);
    if ((epoch === undefined || !answered) && lookup.waited < WAIT_UPDATES) return;
    bodies = lookup.facts.map((body) => ({ ...body, orbit: epoch === undefined ? undefined : orbitOfBody(body, epoch) }));
    lookup.keys = swap(lookup.keys, []);
    lookup.step = "done";
  }
}

// The vessel as trips.js takes it, or undefined while a number is missing or the orbit does not come round.
function vesselOf(own, body, now) {
  if (typeof own !== "object" || own.open || own.n === undefined || own.nu === undefined) return undefined;
  const [inc, lan, argPe] = OWN_PLANE_KEYS.map((key) => telemetry.number(key));
  if ([inc, lan, argPe].includes(undefined)) return undefined;
  return {
    body: body.index,
    peR: own.peR,
    // The speed at the lowest point of the orbit: vis-viva.
    speed: Math.sqrt(body.gm * (2 / own.peR - 1 / own.sma)),
    orbit: orbitAt({ sma: own.sma, ecc: own.ecc, inc: inc * DEG, lan: lan * DEG, argPe: argPe * DEG, nu: own.nu, n: own.n }, now),
  };
}

// The height as the header writes it: whole km, or Mm or Gm.
function altText(metres) {
  if (metres === undefined) return undefined;
  let value = metres / 1000;
  let unit = 1;
  while (Math.round(Math.abs(value)) >= ALT_FULL && unit < LENGTH_UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${Math.round(value)} ${LENGTH_UNITS[unit]}`;
}

// Holds the keys of every stage that can have delta-v, and the key of MAKE NODE while its page shows.
// top: the number of the highest stage, undefined = none.
function followKeys(top) {
  // Both lists follow from one number, so another length is another list.
  const stages = top === undefined ? [] : Array.from({ length: top + 1 }, (_, below) => `${STAGE_DV}[${top - below}]`);
  if (stages.length !== stageKeys.length) stageKeys = swap(stageKeys, stages);
  const plan = page === "windows" ? [CAN_PLAN_KEY] : [];
  if (plan.length !== planKeys.length) planKeys = swap(planKeys, plan);
}

// The stages that have delta-v, in the order they burn: { name, dv }.
function stagesNow() {
  const stages = [];
  stageKeys.forEach((key, below) => {
    const dv = telemetry.number(key);
    if (dv > 0) stages.push({ name: `Stg ${stageKeys.length - 1 - below}`, dv });
  });
  return stages;
}

// What REACH shows of the delta-v on board and of the trip buttons, with or without a list.
function boardOf(onBoard) {
  const scale = SCALE_STEP * Math.max(1, Math.ceil((onBoard ?? 0) / (SCALE_SHARE * SCALE_STEP)));
  return {
    onBoard,
    scale,
    ticks: Array.from({ length: SCALE_PARTS + 1 }, (_, at) => scale * at / SCALE_PARTS),
    stages: onBoard === undefined ? [] : stagesNow(),
    ...choice,
  };
}

// Everything without a list: no data, no orbit, or the bodies are not read yet. message: the grey line in the list's place.
function blank(head, board, message) {
  acting = null;
  return { ...head, reach: { rows: [], message, ...board }, calendar: { rows: [], message }, trip: { keys: NO_KEYS } };
}

// The list keeps its pick and its open planet: a body that left the list gives way to the first row, and a moon whose
// planet is shut to its planet.
function keepPick(top) {
  if (!top.some((entry) => entry.body === opened && entry.moons.length > 0)) opened = null;
  const planet = top.find((entry) => entry.moons.includes(picked));
  if (planet !== undefined && planet.body !== opened) picked = planet.body;
  if (planet === undefined && !top.some((entry) => entry.body === picked)) picked = top[0]?.body ?? null;
}

// The rows of REACH before the scroll: the list, and the moons of the open planet under it.
function reachItems(top) {
  return top.flatMap((entry) => [
    { body: entry.body, moon: false, opens: entry.moons.length === 0 ? undefined : entry.body === opened ? "open" : "shut" },
    ...(entry.body === opened ? entry.moons.map((body) => ({ body, moon: true })) : []),
  ]);
}

// The rows of a page that are on the screen, with the scroll held inside the list, and what its counter and arrows show.
function inView(items, which) {
  const room = ROOM[which];
  const openAt = items.findIndex((item) => item.opens === "open");
  if (revealing && which === "reach" && openAt >= 0) {
    // A planet that was just opened comes into view with as many of its moons as fit under it.
    const end = openAt + 1 + items.filter((item) => item.moon).length;
    scrolled.reach = Math.min(openAt, Math.max(scrolled.reach, end - room));
    revealing = false;
  }
  scrolled[which] = clamp(scrolled[which], 0, Math.max(0, items.length - room));
  const first = scrolled[which];
  const shown = items.slice(first, first + room);
  if (items.length <= room) return { shown };
  return {
    shown,
    count: [`${first + 1} to ${first + shown.length}`, `of ${items.length}`],
    up: first > 0,
    down: first + room < items.length,
  };
}

// What is left of the delta-v on board after a trip, and how that reads: normal, caution or warning.
function leftOf(cost, onBoard) {
  if (cost === undefined || onBoard === undefined) return {};
  const left = onBoard - cost;
  return { left, leftState: left < 0 ? "warning" : left < TIGHT_SHARE * cost ? "caution" : "normal" };
}

// The plane of a trip to a moon: planeMatch(), and needed: a node that passes the moon's centre at `pass` m does not meet
// the moon without the match. undefined = the two planes are as good as one.
function planeTo(phase, pass) {
  const match = planeMatch(phase.origin, phase.dest);
  if (match === undefined || match.angle < MATCH_FROM) return undefined;
  // !(a <= b): a pass that is not a number counts as a miss too.
  return { ...match, needed: !(pass <= MEET_SHARE * phase.soi) };
}

// When a trip to a moon of the body the vessel goes round can leave: at every lap, where the vessel is when the moon
// stands right. The burn is worked out at that place, so need is the angle the moon is ahead by then. plane: planeTo().
function timingToMoon(phase, now) {
  const phaseNow = phaseAt(phase.origin, phase.dest, now);
  const node = nodeToMoon(phase, now);
  if (node === undefined) return { every: true, open: false, phaseNow };
  const { ut: burnAt, push, flight } = node;
  const need = phaseAt(phase.origin, phase.dest, burnAt);
  const open = Math.abs(signed(phaseNow - need)) <= OPEN_WITHIN;
  const plane = planeTo(phase, node.pass);
  return { every: true, open, opens: open ? now : burnAt, next: burnAt, burnAt, push, flight, phaseNow, need, plane };
}

// What of the vessel's orbit says whether a later one is still the same.
function markOf(vessel) {
  const { sma, ecc, normal } = vessel.orbit;
  return { from: vessel.body, sma, ecc, normal };
}

// Whether the vessel is on the orbit a mark was taken of.
function onOrbit(mark, vessel) {
  const { sma, ecc, normal } = vessel.orbit;
  return mark.from === vessel.body && Math.abs(sma / mark.sma - 1) < SAME_SMA && Math.abs(ecc - mark.ecc) < SAME_ECC
    && dot(normal, mark.normal) > Math.cos(SAME_PLANE);
}

// The body the node of a trip is aimed at: the body of the trip, or the planet of a moon. undefined = the node is
// nodeToMoon()'s, to a moon of the body the vessel goes round, or the trip is not worked out.
function aimOf(from, body) {
  const there = bodies[body];
  if (from.orbit === undefined || there.orbit === undefined || there.parent === from.index) return undefined;
  // A node leads to a body that goes round the same parent as the vessel's body, or from a moon as that moon's planet.
  const own = bodies[from.parent];
  const inReach = (other) => other.parent === from.parent || (own.orbit !== undefined && other.parent === own.parent);
  if (body === from.parent || inReach(there)) return body;
  const planet = bodies[there.parent];
  return planet.orbit !== undefined && inReach(planet) ? planet.index : undefined;
}

// What is kept of the node to a body, where it is for the orbit the vessel is on. undefined = nothing.
function keptFor(vessel, aim) {
  const kept = aimed.get(aim);
  return kept !== undefined && onOrbit(kept, vessel) ? kept : undefined;
}

// Works out the node to a body and keeps it. A body no node is found for is asked again a lap of the vessel on.
// shown: the node that is kept for it, where the new one is to leave at the same chance.
function aimAt(vessel, aim, now, shown) {
  const phase = tripTo(bodies, vessel, aim)?.phase;
  const down = bodies[vessel.body].parent === aim;
  const node = down ? nodeDown(bodies, vessel, now) : phase && nodeToBody(bodies, vessel, aim, phase, now, shown);
  aimed.set(aim, { node, until: node?.ut ?? now + TURN / vessel.orbit.n, ...markOf(vessel) });
  return node;
}

// Works out the node of one body: of one that has none for this orbit first, the picked body's before the others, then
// of the one whose burn is past the longest. One search at an update: a search is heavy.
function aimNext(vessel, top, now) {
  const before = orbitBefore;
  orbitBefore = vessel === undefined ? null : markOf(vessel);
  // Not while the orbit changes from one update to the next: the node would be for an orbit that is gone.
  if (vessel === undefined || before === null || !onOrbit(before, vessel)) return;
  const from = bodies[vessel.body];
  const listed = picked === null ? top : [{ body: picked }, ...top];
  const untilOf = (aim) => keptFor(vessel, aim)?.until ?? -Infinity;
  let next;
  for (const { body } of listed) {
    const aim = aimOf(from, body);
    if (aim !== undefined && (next === undefined || untilOf(aim) < untilOf(next))) next = aim;
  }
  if (next !== undefined && untilOf(next) <= now) aimAt(vessel, next, now);
}

// A node whose burn is past, as it stands until it is worked out anew: the same burn a whole number of laps on. Its
// place on the lap and what it costs hardly change from one lap to the next.
function onLap(node, lap, now) {
  if (node === undefined || node.ut > now) return node;
  return { ...node, ut: node.ut + (Math.floor((now - node.ut) / lap) + 1) * lap };
}

/**
 * When a trip can leave, and the burn it leaves with, from its node: every trip but the one timingToMoon() is for. Times
 * on the game's clock.
 * @param {object} node  as nodeToBody() and nodeDown() of ui/ejection.js give it
 * @param {number} lap   of the vessel's orbit, s
 * @returns {object} every: a window at every lap of the vessel. open: the burn is on the next lap. opens: when the window
 *   opens, now for an open one. burnAt: the time of the burn. burn: its three parts, m/s. eject: its size. flight: s.
 *   place: where the trip arrives. leave: the angle and the path of the ejection picture
 */
function timingOf(trip, node, lap, now) {
  const open = node.ut - now <= lap;
  const timing = {
    // To the body a moon goes round: no angle to wait for.
    every: trip.phase === undefined,
    open,
    opens: open ? now : node.ut,
    next: node.ut,
    burnAt: node.ut,
    burn: node.burn,
    eject: node.eject,
    flight: node.flight,
    place: node.place,
    leave: { angle: node.angle, ecc: node.ecc },
  };
  if (trip.phase === undefined) return timing;
  const { origin, dest } = trip.phase;
  return { ...timing, phaseNow: phaseAt(origin, dest, now), need: phaseAt(origin, dest, node.ut) };
}

// The windows of a trip inside the span of the calendar, s from now: the next one, and those after it that have room.
// None when the next one is past the span.
function windowsAhead(way, timing, now) {
  if (timing.opens === undefined || timing.opens - now > SPAN_S) return [];
  // Half the time between two windows on: past an open window whose angle fits a little later, which is the same one.
  const apart = Math.max(windowLap(way.phase) / 2, SPAN_S / WINDOWS_ABREAST);
  const starts = [timing.opens - now];
  let at = nextWindow(way.phase, (timing.open ? now : timing.next) + apart);
  while (at !== undefined && at - now <= SPAN_S) {
    starts.push(at - now);
    at = nextWindow(way.phase, at + apart);
  }
  return starts;
}

// The phase picture: where the two bodies stand now and when the vessel leaves, and where it arrives, as angles in the
// plane of the origin's orbit. outward: the destination's orbit is the larger. A part that is not there is left out.
function phasePicture(way, timing, from, now) {
  const then = timing.burnAt;
  const origin = way.phase?.origin ?? from.orbit;
  const picture = { outward: false, origin: bearingIn(origin, placeAt(origin, now)) };
  if (way.phase !== undefined) {
    picture.outward = way.phase.dest.sma > origin.sma;
    picture.dest = picture.origin + timing.phaseNow;
  }
  if (then === undefined) return picture;
  const originThen = bearingIn(origin, placeAt(origin, then));
  const leaving = { ...picture, originThen, arrive: originThen + Math.PI };
  if (way.phase !== undefined) leaving.destThen = originThen + phaseAt(origin, way.phase.dest, then);
  if (timing.place === undefined) return leaving;
  // sweep: the angle the trip goes round the centre by, where its node says where it arrives.
  const sweep = wrap(bearingIn(origin, timing.place) - originThen);
  return { ...leaving, arrive: originThen + sweep, sweep };
}

// What the block under the calendar shows of the picked trip, and what the clicks on its actions need.
function pickedTrip(cost, timing, from, now) {
  const name = bodies[picked].name.slice(0, NAME_LENGTH);
  const block = { to: `To ${name}` };
  if (cost === undefined) {
    acting = { body: picked, keys: { ...NO_KEYS, target: "off" } };
    return { ...block, trip: { keys: acting.keys } };
  }

  const { burnAt, leave, plane } = timing;
  const ahead = burnAt !== undefined && burnAt > now;
  const early = ahead && burnAt - LEAD_S > now;
  const canPlan = telemetry.number(CAN_PLAN_KEY) === 1;
  const keys = {
    node: ahead && canPlan ? "off" : "gone",
    plane: plane !== undefined && canPlan ? "off" : "gone",
    warp: early ? "off" : "gone",
    alarm: early ? "off" : "gone",
    target: "off",
  };
  const title = `${bodies[picked].name} window`.replace(NOT_IN_A_TITLE, "");
  const burn = timing.burn ?? { radial: 0, normal: 0, prograde: timing.push };
  acting = { body: picked, keys, burnAt, burn, title, plane, fresh: cost.fresh };
  return {
    ...block,
    windowState: timing.open ? "window" : "waiting",
    // The third row: "none" = the ejection angle, else the plane with MATCH PLANE, a caution where the node needs the match.
    planeState: plane === undefined ? "none" : plane.needed ? "caution" : "normal",
    planeText: plane === undefined ? undefined : `Plane off ${(plane.angle / DEG).toFixed(1)}°`,
    phaseNow: timing.phaseNow === undefined ? undefined : timing.phaseNow / DEG,
    phaseNeed: timing.need === undefined ? undefined : timing.need / DEG,
    ejectAngle: leave === undefined ? undefined : leave.angle / DEG,
    ejectText: leave === undefined ? undefined : `Eject ${(leave.angle / DEG).toFixed(1)}°`,
    windowIn: burnAt === undefined ? undefined : burnAt - now,
    // What the node burns. Without a burn to time: what the trip counts for leaving.
    ejectDv: timing.eject ?? (timing.push === undefined ? cost.marks.end.eject : Math.abs(timing.push)),
    flight: timing.flight ?? cost.way.flight,
    trip: { keys, phase: phasePicture(cost.way, timing, from, now), eject: leave },
  };
}

// What a trip to a body costs and when it leaves: { way, marks, timing }. undefined = the trip is not worked out, or its
// node is not yet. fresh: what makeNode() works the node out anew from. vessel undefined = no trip.
function costTo(vessel, body, now) {
  const trip = vessel === undefined ? undefined : tripTo(bodies, vessel, body);
  if (trip === undefined) return undefined;
  // To a moon of the body the vessel goes round: a plane match the node needs is part of the cost.
  if (trip.phase?.origin === vessel.orbit) {
    const timing = timingToMoon(trip.phase, now);
    const way = timing.plane?.needed ? withMatch(trip, timing.plane.cost) : trip;
    return { way, marks: marksOf(way, choice), timing };
  }
  const aim = aimOf(bodies[vessel.body], body);
  const lap = TURN / vessel.orbit.n;
  const node = onLap(keptFor(vessel, aim)?.node, lap, now);
  if (node === undefined) return undefined;
  // Every other trip counts the burns of its node. A moon of another planet is met on the way in past that planet, and
  // the way home of a round trip stays the trip's own.
  const capture = aim === body ? node.capture : captureAtMoon(bodies[aim], bodies[body], node.into);
  const way = { ...trip, ends: [{ eject: node.eject, capture, home: marksOf(trip, choice).end.home }] };
  return { way, marks: marksOf(way, choice), timing: timingOf(trip, node, lap, now), fresh: { vessel, aim, now } };
}

// costTo() once per update, however many rows ask for a body.
function costsFor(vessel, now) {
  const costs = new Map();
  return (body) => {
    if (!costs.has(body)) costs.set(body, costTo(vessel, body, now));
    return costs.get(body);
  };
}

// REACH: the rows of the list that are on the screen, each with its marks and what is left.
function reachPage({ top, costOf, onBoard }, board) {
  const { shown, ...scroll } = inView(reachItems(top), "reach");
  const rows = shown.map((item) => {
    const marks = costOf(item.body)?.marks;
    return {
      ...item,
      name: bodies[item.body].name.slice(0, item.moon ? MOON_NAME_LENGTH : NAME_LENGTH),
      picked: item.body === picked,
      orbit: marks?.orbit,
      land: marks?.land,
      back: marks?.back,
      ...leftOf(marks?.cost, onBoard),
    };
  });
  acting = null;
  return { reach: { ...scroll, rows, ...board }, calendar: { rows: [] }, trip: { keys: NO_KEYS } };
}

// WINDOWS: the rows of the calendar that are on the screen, and the block of the picked trip under it.
function windowsPage({ top, costOf, onBoard, from, now }) {
  const { shown, count, ...scroll } = inView(top, "windows");
  const rows = shown.map((entry) => {
    const picks = entry.body === picked || entry.moons.includes(picked);
    const row = { body: entry.body, name: bodies[entry.body].name.slice(0, NAME_LENGTH), picked: picks };
    const cost = costOf(entry.body);
    if (cost === undefined) return row;
    const { timing } = cost;
    const left = leftOf(cost.marks.cost, onBoard);
    // The marks of the calendar. A trip with a window at every lap has none.
    const starts = timing.every ? undefined : windowsAhead(cost.way, timing, now);
    return {
      ...row,
      ...left,
      every: timing.every,
      // The plane has to be matched before the node of this row meets its moon.
      match: timing.plane?.needed,
      windowIn: timing.burnAt === undefined ? undefined : timing.burnAt - now,
      flight: timing.flight ?? cost.way.flight,
      marks: starts && { starts, flight: timing.flight ?? cost.way.flight, short: left.leftState === "warning" },
    };
  });

  const calendar = { ...scroll, rows, count: count?.join(" "), span: SPAN_S };
  if (picked === null) {
    acting = null;
    return { calendar, trip: { keys: NO_KEYS } };
  }
  const cost = costOf(picked);
  return { calendar, ...pickedTrip(cost, cost?.timing, from, now) };
}

/**
 * Everything the XFER window shows, one field per kfd.xfer name. A field without a value is left out: no data.
 * @param {{orbit: object|string|undefined, situation: string|undefined, stage: number|undefined}} seen  the vessel's orbit,
 *   its v.situation and the number of the stage it is on, as computed.js reads them
 */
export function update({ orbit, situation, stage }) {
  followKeys(stage);
  const onBoard = telemetry.read(DV_READY_KEY) === true ? telemetry.number(TOTAL_KEY) : undefined;
  const head = { page, alt: altText(telemetry.number(ALT_KEY)), onBoard };
  const board = boardOf(onBoard);

  const name = telemetry.read(BODY_KEY);
  if (typeof situation !== "string" || typeof name !== "string") return blank(head, board, undefined);
  if (situation !== ORBITING) return blank({ ...head, title: "NO ORBIT" }, board, "Needs an orbit");
  head.title = `FROM ${name.toUpperCase()} ORBIT`;

  if (bodies === null) readBodies();
  const now = telemetry.number(UT_KEY);
  // A body the page cannot place has no list.
  const from = bodies?.find((body) => body.name === name && body.parent !== undefined);
  if (from === undefined || now === undefined) return blank(head, board, undefined);

  const top = destinations(bodies, from.index);
  // Round another body the lists are other lists: they start at their top.
  if (from.index !== listedFrom) {
    listedFrom = from.index;
    scrolled.reach = 0;
    scrolled.windows = 0;
  }
  keepPick(top);
  const vessel = vesselOf(orbit, from, now);
  aimNext(vessel, top, now);
  const flight = { top, costOf: costsFor(vessel, now), onBoard, from, now };
  if (page === "reach") return { ...head, ...reachPage(flight, board) };
  return { ...head, reach: { rows: [], ...board }, ...windowsPage(flight) };
}

/** Shows a page: "reach" or "windows". */
export function show(name) {
  page = name;
}

/** Picks a body of the list, by its number. */
export function pick(body) {
  picked = body;
}

/** Opens a planet to its moons, or shuts it when it is the open one. One planet is open at a time. */
export function open(body) {
  opened = opened === body ? null : body;
  revealing = opened !== null;
}

/** Scrolls the list of the page that is shown by a count of rows, down with a positive one. update() holds it to the list. */
export function scroll(rows) {
  scrolled[page] += rows;
}

/**
 * Sets what a trip is to be.
 * @param {string} what  "land", "round" or "aero"
 * @param {boolean} [on]  left out: the other of the two
 */
export function choose(what, on = !choice[what]) {
  choice[what] = on;
}

// One node at the burn, in place of every node the vessel has. The node of the plane match takes that place too.
// A node of ejection.js is worked out anew first: the one that is kept may be for an orbit a little off the vessel's own.
function makeNode() {
  const { fresh } = acting;
  const shown = fresh && keptFor(fresh.vessel, fresh.aim)?.node;
  const node = fresh === undefined ? undefined : aimAt(fresh.vessel, fresh.aim, fresh.now, shown);
  if (fresh !== undefined && node === undefined) return;
  const { burnAt, burn } = node === undefined ? acting : { burnAt: node.ut, burn: node.burn };
  telemetry.run([`${NODE_ACTION}[${burnAt},${burn.radial},${burn.normal},${burn.prograde}]`]);
}

/**
 * A click on an action of the picked trip: "node", "plane", "warp", "alarm" or "target". One that cannot be used now does
 * nothing.
 */
export function act(name) {
  if (acting === null || acting.keys[name] !== "off") return;
  const { plane } = acting;
  if (name === "target") telemetry.run([`${TARGET_ACTION}[${acting.body}]`]);
  else if (name === "node") makeNode();
  else if (name === "plane") telemetry.run([`${NODE_ACTION}[${plane.ut},${plane.radial},${plane.normal},${plane.prograde}]`]);
  else if (name === "warp") telemetry.run([`${WARP_ACTION}[${acting.burnAt - LEAD_S}]`]);
  else telemetry.run([`${ALARM_ACTION}[${acting.burnAt - LEAD_S},${acting.title}]`]);
}

/** The window left the screen: its keys go back. The bodies are kept, and a read that was not done starts over. */
export function sleep() {
  stageKeys = swap(stageKeys, []);
  planKeys = swap(planKeys, []);
  if (lookup.step !== "done") {
    lookup.keys = swap(lookup.keys, []);
    lookup.step = "none";
  }
  acting = null;
}
