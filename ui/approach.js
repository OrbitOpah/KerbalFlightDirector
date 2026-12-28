// The model of the RNDZ window: says whether there is a rendezvous to show, works out the passes, the time bar, the path as
// seen from the target and what to do next, and asks for the node of a button. No drawing.
// Needs the plugin's pack kfdp.rndz and its action kfdp.node: without the pack the window has no data.

import * as telemetry from "./telemetry.js";
import {
  ARRIVED_UNDER, BAR_PAST, BAR_SHORTEST, BODY_KEY, CAN_PLAN_KEY, GROUNDED, INTERCEPT_WITHIN, MASS_KEY, NODES_FROM_DEG, NODE_ACTION,
  TARGET_BODY_KEY, THRUST_MAX_KEY, UT_KEY,
} from "./constants.js";
import { DEG, TURN, clamp } from "./maths.js";
import { ascendingNode, comesRound, groundTimes, meetingPasses, orbitOf, planeAngle, seenFrom, timeTo } from "./relative.js";
import { brakeBurn, planeBurn, speedApart, transferBurn } from "./burns.js";

// Without a target tar.name reads "No Target Selected." and tar.type is empty (seen in the game). With one, tar.type is the
// game's class name: Vessel, ModuleDockingNode or CelestialBody (read in the Telemachus source).
const NAME_KEY = "tar.name";
const TYPE_KEY = "tar.type";
const BODY_TYPE = "CelestialBody";
// The target's v.situation word, out of the plugin's pack kfdp.rndz (packs.js). "" for a body. Telemachus has no key for it,
// and a vessel that sits on the ground still reports an orbit.
const TARGET_SITUATION_KEY = "kfdp.rndz.targetSituation";

// The vessel's plane. Its other elements come in with the orbit computed.js hands over.
const OWN_PLANE_KEYS = ["o.inclination", "o.lan", "o.argumentOfPeriapsis"];
// The target's orbit: m, degrees and s, the same properties of the game as the o. keys (read in the Telemachus source).
// tar.o.trueAnomaly counts -180 to 180 (seen in the game).
const TARGET_ORBIT_KEYS = [
  "tar.o.sma", "tar.o.eccentricity", "tar.o.inclination", "tar.o.lan", "tar.o.argumentOfPeriapsis", "tar.o.trueAnomaly",
  "tar.o.period",
];

// The game's own distance to the target, m, and speed against it, m/s: what the Range and Rel V boxes show.
const RANGE_KEY = "tar.distance";
const REL_SPEED_KEY = "tar.o.relativeVelocity";

/** The keys this file reads itself. The vessel's orbit is read in computed.js. */
export const KEYS = [
  NAME_KEY, TYPE_KEY, TARGET_BODY_KEY, BODY_KEY, TARGET_SITUATION_KEY, ...OWN_PLANE_KEYS, ...TARGET_ORBIT_KEYS,
  RANGE_KEY, REL_SPEED_KEY, THRUST_MAX_KEY, MASS_KEY, CAN_PLAN_KEY, UT_KEY,
];

// From this angle up, deg, the planes are worth a burn: the next node gets a dimension line, the cue and the PLANE button.
const NODE_LINE_FROM = 0.05;
// Points on a line of the Relmo per lap of the faster vessel, and the most one line gets.
const POINTS_PER_LAP = 180;
const POINTS_MOST = 900;

// What update() gives back when there is nothing to show. state is filled in by the caller.
const NOTHING = {
  name: undefined, relInc: undefined, ca: undefined, track: undefined, rows: [],
  cue: undefined, cueTime: undefined, laps: undefined, nodes: undefined,
};

/** The vessel's orbit as relative.js wants it, or undefined while a number is missing. */
function ownOrbit(own) {
  const [inc, lan, argPe] = OWN_PLANE_KEYS.map((key) => telemetry.number(key));
  if ([own.n, own.nu, inc, lan, argPe].includes(undefined)) return undefined;
  return orbitOf({ sma: own.sma, ecc: own.ecc, inc: inc * DEG, lan: lan * DEG, argPe: argPe * DEG, nu: own.nu, n: own.n });
}

/**
 * The target's orbit.
 * @param {number|undefined} soi  radius of the sphere of influence of the body, m. undefined = none known
 * @returns {object|string|undefined} "open" for a path that does not come round, undefined while a number is missing
 */
function targetOrbit(soi) {
  const [sma, ecc, inc, lan, argPe, nu, period] = TARGET_ORBIT_KEYS.map((key) => telemetry.number(key));
  // A hyperbola. Asked first: it has no period, and that key may then not come as a number.
  if (ecc >= 1) return "open";
  if ([sma, ecc, inc, lan, argPe, nu, period].includes(undefined)) return undefined;
  // An ellipse that leaves the sphere of influence before it comes round, or numbers that are no orbit at all.
  if (!(period > 0) || !comesRound(sma, ecc, soi)) return "open";
  return orbitOf({ sma, ecc, inc: inc * DEG, lan: lan * DEG, argPe: argPe * DEG, nu: nu * DEG, n: TURN / period });
}

/**
 * Where the rendezvous stands, what to do next, and the node each button would make now.
 * @param {{at: number, sep: number}|undefined} pass  the lit pass
 * @param {{at: number, what: string}|undefined} node  the next crossing of the target's plane, while the planes are worth a burn
 * @param {number} until  s from now: no gate for the transfer is looked for past it
 * @param {boolean} arrived  the vessel is at rest next to the target
 * @returns {object} cue (a word for the step), cueTime and laps for its line, brake for the bar, and nodes: one per button that can be used
 */
function guide(vessel, target, pass, node, until, arrived) {
  const intercept = !arrived && pass !== undefined && pass.sep <= INTERCEPT_WITHIN;
  // Looked for only while there is no intercept: the search costs as much as the one for the passes.
  const gate = arrived || intercept ? undefined : transferBurn(vessel, target, until);

  // kN / t = m/s2 at full throttle. The fuel burnt on the way is not counted, so the burn reads a little long.
  const push = telemetry.number(THRUST_MAX_KEY) / telemetry.number(MASS_KEY);
  // s. undefined = no engine ignited, or no numbers.
  const burn = intercept && push > 0 ? speedApart(vessel, target, pass.at) / push : undefined;
  const brake = burn === undefined ? undefined : [pass.at - burn / 2, pass.at + burn / 2];

  const next = { cue: "transfer", cueTime: gate?.at, laps: undefined, brake, nodes: {} };
  if (arrived) {
    next.cue = "arrived";
  } else if (brake !== undefined && brake[0] <= 0) {
    next.cue = "brake";
    next.cueTime = burn;
  } else if (intercept) {
    // Whole laps of the vessel before the lit pass.
    next.laps = Math.floor(pass.at * vessel.n / TURN);
    next.cue = next.laps === 0 ? "coast" : next.laps === 1 ? "coast-lap" : "coast-laps";
    next.cueTime = brake?.[0];
  } else if (node !== undefined) {
    next.cue = `plane-${node.what}`;
    next.cueTime = node.at;
  }

  const ut = telemetry.number(UT_KEY);
  if (telemetry.number(CAN_PLAN_KEY) !== 1 || ut === undefined) return next;
  const nodeAt = (at, burn) => ({ ut: ut + at, radial: burn.radial, normal: burn.normal, prograde: burn.prograde });
  if (node !== undefined) next.nodes.plane = nodeAt(node.at, planeBurn(vessel, target, node.at));
  if (gate !== undefined) next.nodes.xfer = nodeAt(gate.at, gate);
  if (intercept) next.nodes.brake = nodeAt(pass.at, brakeBurn(vessel, target, pass.at));
  return next;
}

/** The table: the lit pass with the one before and the one after. With no pass before it, the two after. */
function tableRows(passes, lit) {
  const first = Math.max(lit - 1, 0);
  return lit < 0 ? [] : passes.slice(first, first + 3).map((pass, i) => ({
    number: first + i + 1, in: pass.at, sep: pass.sep, lit: first + i === lit ? "lit" : "plain",
  }));
}

/**
 * The marks of the bar, and the next crossing of the target's plane.
 * @param {number} relInc  the angle between the two planes, deg
 * @param {number} end  s from now: a mark past the end of the bar is left out
 * @returns {{marks: object[], node: object|undefined}} node: { at, what } of the nearer crossing. undefined under NODES_FROM_DEG
 */
function barMarks(vessel, target, relInc, rows, end) {
  const marks = [];
  const mark = (at, what) => {
    if (at <= end) marks.push({ at, what });
  };
  const up = relInc >= NODES_FROM_DEG ? ascendingNode(vessel, target) : undefined;
  let node;
  if (up !== undefined) {
    // The game's map names this crossing AN: the one where the vessel goes to the side of the target's plane its orbit
    // normal points to. Seen in the game.
    const toAn = timeTo(vessel, up);
    const toDn = timeTo(vessel, up + Math.PI);
    mark(toAn, "an");
    mark(toDn, "dn");
    node = toAn < toDn ? { at: toAn, what: "an" } : { at: toDn, what: "dn" };
  }
  mark(timeTo(vessel, 0), "pe");
  mark(timeTo(vessel, Math.PI), "ap");
  rows.forEach((row, i) => mark(row.in, row.lit === "lit" ? "ca" : `pass-${i + 1}`));
  return { marks, node };
}

function dimLines(passes, lit, burnNode, end) {
  const dims = [];
  if (lit >= 0) dims.push({ at: passes[lit].at, what: "ca" });
  if (burnNode !== undefined && burnNode.at <= end) dims.push(burnNode);
  dims.sort((a, b) => a.at - b.at);
  return dims;
}

/**
 * A line of the Relmo between two times, s from now. Each point: [s from now, m behind the target, m below it].
 * @param {(t: number) => number[]} see  where the vessel is at a time, as seenFrom() gives it
 * @param {number} fast  s: the lap of the faster of the two
 */
function relmoLine(see, fast, from, to) {
  const count = clamp(Math.ceil((to - from) / fast * POINTS_PER_LAP), 1, POINTS_MOST);
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = from + (to - from) * i / count;
    return [t, ...see(t)];
  });
}

/**
 * What there is to show for two orbits that can meet.
 * @param {number} last  s from now: the search for passes and both lines of the Relmo end here, where a path meets the ground
 * @param {number} back  s: how far the line behind the vessel reaches back at most
 */
function meeting(vessel, target, last, back) {
  const lap = TURN / vessel.n;
  // Arrived: close to the target and slow against it. Without a number both tests fail: not arrived.
  const arrived = telemetry.number(RANGE_KEY) <= INTERCEPT_WITHIN && telemetry.number(REL_SPEED_KEY) < ARRIVED_UNDER;
  const { passes, lit, turn } = meetingPasses(vessel, target, last, arrived);
  const rows = tableRows(passes, lit);

  // The bar: from now to a bit past the lit pass, or one lap without one.
  const end = Math.max(Math.min(lit < 0 ? lap : (1 + BAR_PAST) * passes[lit].at, last), BAR_SHORTEST);
  const relInc = planeAngle(vessel, target) / DEG;
  const { marks, node } = barMarks(vessel, target, relInc, rows, end);

  // The dimension lines: to the lit pass, and to the next node while the planes are far enough apart to be worth a burn.
  const burnNode = node !== undefined && relInc >= NODE_LINE_FROM ? node : undefined;
  const dims = dimLines(passes, lit, burnNode, end);
  const next = guide(vessel, target, lit < 0 ? undefined : passes[lit], burnNode, Math.min(turn, last), arrived);

  // The Relmo: the lap behind, and the coast to the lit pass. Without one, one lap ahead.
  const coast = lit < 0 ? Math.min(lap, last) : passes[lit].at;
  const see = seenFrom(vessel, target, lit < 0 ? 0 : passes[lit].at);
  const fast = Math.min(lap, TURN / target.n);

  return {
    relInc,
    ca: lit < 0 ? undefined : passes[lit].sep,
    rows,
    cue: next.cue,
    cueTime: next.cueTime,
    laps: next.laps,
    nodes: next.nodes,
    track: {
      // Times in s from now, so the bar starts at 0 with the vessel on its left end.
      bar: { t0: 0, t1: end, now: 0 },
      marks,
      dims,
      // The brake burn, centred on the lit pass: [its start, its end]. undefined = no intercept, or no engine to brake with.
      brake: next.brake,
      behind: relmoLine(see, fast, -Math.min(lap, back), 0),
      ahead: relmoLine(see, fast, 0, coast),
      // Where the pass before the lit one and the lit pass are on the Relmo: [m behind, m below]. undefined = no such pass.
      beforeAt: lit >= 1 ? see(passes[lit - 1].at) : undefined,
      litAt: lit >= 0 ? see(passes[lit].at) : undefined,
    },
  };
}

/**
 * Everything the RNDZ window shows, one field per kfd.rndz name: state, name, relInc (deg), ca (m), track and rows.
 * @param {object|string|undefined} own  the vessel's orbit from computed.js: "none" on the ground, undefined without data
 * @returns {object} state: "ok", "none" (no target), "off" (a target, and no rendezvous to show), undefined (no data)
 */
export function update(own) {
  const name = telemetry.read(NAME_KEY);
  const type = telemetry.read(TYPE_KEY);
  if (typeof name !== "string" || typeof type !== "string") return { ...NOTHING, state: undefined };
  if (type === "") return { ...NOTHING, state: "none" };

  const off = { ...NOTHING, state: "off", name };
  const waiting = { ...NOTHING, state: undefined, name };
  // A body is not met, it is orbited or landed on.
  if (type === BODY_TYPE) return off;
  const situation = telemetry.read(TARGET_SITUATION_KEY);
  const targetBody = telemetry.read(TARGET_BODY_KEY);
  const body = telemetry.read(BODY_KEY);
  if (typeof situation !== "string" || typeof targetBody !== "string" || typeof body !== "string") return waiting;
  if (GROUNDED.includes(situation) || targetBody !== body || own === "none") return off;
  if (own === undefined) return waiting;
  if (own.open) return off;

  const vessel = ownOrbit(own);
  const target = targetOrbit(own.soi);
  if (vessel === undefined || target === undefined) return waiting;
  if (target === "open") return off;
  const vesselGround = groundTimes(vessel, own.bodyR);
  const targetGround = groundTimes(target, own.bodyR);
  if (vesselGround === undefined || targetGround === undefined) return off;

  const last = Math.min(vesselGround[1], targetGround[1]);
  const back = Math.min(vesselGround[0], targetGround[0]);
  return { state: "ok", name, ...meeting(vessel, target, last, back) };
}

/**
 * Asks the plugin for a manoeuvre node, in place of every node the vessel has.
 * @param {{ut: number, radial: number, normal: number, prograde: number}} node  one of kfd.rndz.nodes: s on the game's clock, m/s
 */
export function makeNode(node) {
  telemetry.run([`${NODE_ACTION}[${node.ut},${node.radial},${node.normal},${node.prograde}]`]);
}
