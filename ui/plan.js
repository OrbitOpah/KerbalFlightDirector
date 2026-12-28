// The model of the NODE window: reads the flight plan the plugin sends, keeps the page's own copy of it from a click until the
// plugin has taken that click, and works out the rows, the handles and what each control can do now. No drawing.
// Needs the plugin's pack kfdp.plan and its actions kfdp.plan.set and kfdp.plan.warp.

import * as telemetry from "./telemetry.js";
import * as settings from "./settings.js";
import { BAR_PAST, BAR_SHORTEST, NODES_FROM_DEG, TARGET_BODY_KEY, UT_KEY, VESSEL_NAME_KEY } from "./constants.js";
import { madeNodes } from "./makes.js";
import { DEG, TURN, add, clamp, logPlace, mul } from "./maths.js";
import { planNodes, planPatches } from "./packs.js";
import { EQUATOR, inNodeFrame, lapFrom, outOfNodeFrame, pathOf, planeNormal, stateAt, timeAt } from "./path.js";
import { ascendingNode, planeAngle } from "./relative.js";

// 1 when the game lets the player place manoeuvre nodes, 0 when not.
const CAN_PLAN_KEY = "kfdp.plan.canPlan";
// The counter of the last kfdp.plan.set the plugin took. No data before the first one of a flight.
const DONE_KEY = "kfdp.plan.done";
const NODES_KEY = "kfdp.plan.nodes";
const PATCHES_KEY = "kfdp.plan.patches";
// The target's plane in degrees. As the body the target goes round (TARGET_BODY_KEY), the game's own values, as the
// patches carry them (read in the Telemachus source).
const TARGET_PLANE_KEYS = ["tar.o.inclination", "tar.o.lan"];
// kfdp.plan.set[counter,count,ut,radial,normal,prograde,...] makes the vessel's nodes what the list says. kfdp.plan.warp[index]
// warps to a node.
const SET_ACTION = "kfdp.plan.set";
const WARP_ACTION = "kfdp.plan.warp";

export const KEYS = [
  CAN_PLAN_KEY, DONE_KEY, NODES_KEY, PATCHES_KEY, UT_KEY, VESSEL_NAME_KEY, TARGET_BODY_KEY, ...TARGET_PLANE_KEYS,
];

// How a patch ends at an encounter: the game's PatchTransitionType as a number (read in Assembly-CSharp.dll).
const ENDS_AT_ENCOUNTER = 2;
// A patch with one of these ends stops there: at an encounter, at the edge of the sphere of influence (3), on the ground (5).
const ENDS_THERE = [ENDS_AT_ENCOUNTER, 3, 5];
// A node this near a place, s, is there, and the button for that place has nothing to do: the window shows times to the second.
const THERE_WITHIN_S = 1;
// Where the log scale of the three handle tapes ends, m/s.
const TAPE_FULL = 1000;
// NEW puts its node this long after the last node, or after now without one, s.
const NEW_AFTER_S = 600;
// UNDO goes back this many steps at most.
const UNDO_MOST = 50;
// The page's own copy of the plan is given up after this many updates without an answer. The plugin takes a request at its
// next sum, 0.1 s at most (KfdFlight.cs): 20 updates leave two seconds for a slow frame.
const UPDATES_MOST = 20;

// The handles of a node by the name their controls carry in the drawing.
const HANDLES = { pro: "prograde", nrm: "normal", rad: "radial" };
// The controls that only need a picked node.
const NODE_CONTROLS = [
  "clear", "del", "warp", "pro-minus", "pro-plus", "pro-zero", "pro-value", "nrm-minus", "nrm-plus", "nrm-zero", "nrm-value",
  "rad-minus", "rad-plus", "rad-zero", "rad-value",
];
// The buttons of Make node. Each adds a node at the end of the plan.
const MAKES = ["circ-ap", "circ-pe", "set-ap", "set-pe", "inc-0", "plane"];

// The page's own plan after a click: { nodes, counter, waited, seenAt, steady }. null = the plan is the one in the pack.
// waited counts updates, seenAt is the game time of the last one. steady: the nodes before this index are as the pack has them.
let own = null;
// The counter of the last request sent.
let counter = 0;
// Index of the picked node in the plan.
let picked = 0;
// The step: m/s on the handles, s on the node's time. One of the four presets in the drawing. It starts as SETUP keeps it.
let step = settings.atStart("nodeStep");
// The typed height of Make node, km over the ground. It starts as SETUP keeps it.
let height = settings.atStart("nodeHeight");
// Earlier plans for UNDO, the newest last.
const undo = [];
// v.name when the undo steps were made. undefined = no vessel seen yet.
let vessel;
// The two texts of the pack as last split, and what came out. The pack repeats the same text for many updates.
let nodesText;
let patchesText;
let gameNodes = [];
let patches = [];

// What update() hands back without a plan to read. The step presets work without one.
const NOTHING = { rows: [], keys: "step" };

/** The pack as the model reads it, or null without data: { now, canPlan, done, game, patches }. */
function readPack() {
  const nodes = telemetry.read(NODES_KEY);
  const patchList = telemetry.read(PATCHES_KEY);
  const now = telemetry.number(UT_KEY);
  if (typeof nodes !== "string" || typeof patchList !== "string" || now === undefined) return null;

  if (nodes !== nodesText) {
    nodesText = nodes;
    gameNodes = planNodes(nodes);
  }
  if (patchList !== patchesText) {
    patchesText = patchList;
    patches = planPatches(patchList);
  }
  return { now, canPlan: telemetry.number(CAN_PLAN_KEY) === 1, done: telemetry.number(DONE_KEY), game: gameNodes, patches };
}

/** The plan as the window shows it: the page's own, or the one in the pack. Each node as a request carries it. */
function planOf(pack) {
  return own?.nodes ?? pack.game.map(({ ut, radial, normal, prograde }) => ({ ut, radial, normal, prograde }));
}

/** Gives the page's own plan up once the plugin has taken it, or has not answered for too long. */
function follow(pack) {
  // Another vessel has another plan, and the undo steps belong to the vessel they were made on.
  const name = telemetry.read(VESSEL_NAME_KEY);
  if (name !== vessel) {
    vessel = name;
    undo.length = 0;
    own = null;
    picked = 0;
  }
  if (own === null) return;
  if (pack.done !== undefined && pack.done >= own.counter) {
    own = null;
    return;
  }
  // Counted in updates, by the game clock: a click repaints without an update, and in a pause no answer can come.
  if (pack.now === own.seenAt) return;
  own.seenAt = pack.now;
  own.waited += 1;
  if (own.waited > UPDATES_MOST) own = null;
}

/** Height of the apsides over the surface in m, and the rest of what a row shows of an orbit. */
function shapeOf(patch) {
  if (patch === undefined) return {};
  // An escape path has no apoapsis and no period. Its sma is below 0, so the periapsis comes out right as it stands.
  const closed = patch.ecc < 1;
  return {
    ap: closed ? patch.sma * (1 + patch.ecc) - patch.radius : undefined,
    pe: patch.sma * (1 - patch.ecc) - patch.radius,
    inc: patch.inc,
    ecc: patch.ecc,
    period: closed ? TURN * Math.sqrt(patch.sma ** 3 / patch.gm) : undefined,
  };
}

/** The body the coast after a node enters the sphere of, and the periapsis there in m. Empty without an encounter. */
function meetingAfter(index) {
  const at = patches.findIndex((patch) => patch.node === index);
  if (at < 0) return {};
  // The coast runs on to the next patch that begins at a node.
  for (let i = at; i < patches.length - 1 && (i === at || patches[i].node === undefined); i += 1) {
    if (patches[i].ends === ENDS_AT_ENCOUNTER) return { meets: patches[i + 1].body, peThere: shapeOf(patches[i + 1]).pe };
  }
  return {};
}

/** Index of the node in the upper row: the picked one, or the one before it when the picked one is the last. */
function topRow(count) {
  return clamp(picked, 0, Math.max(0, count - 2));
}

function speedOf(node) {
  return Math.hypot(node.radial, node.normal, node.prograde);
}

/** True when a node may sit at that time: ahead of now, and between the nodes before and after it. */
function timeFits(nodes, index, ut, now) {
  return ut > now && ut > (nodes[index - 1]?.ut ?? -Infinity) && ut < (nodes[index + 1]?.ut ?? Infinity);
}

/** The normal of the target's plane. undefined = no target that goes round that body. */
function targetNormal(body) {
  const [inc, lan] = TARGET_PLANE_KEYS.map((key) => telemetry.number(key));
  // Telemachus sends CelestialBody.name, which hands out the bodyName the plugin sends (read in Assembly-CSharp.dll).
  if (telemetry.read(TARGET_BODY_KEY) !== body || inc === undefined || lan === undefined) return undefined;
  return planeNormal(inc * DEG, lan * DEG);
}

/** The normal of the plane AT AN and AT DN go by: the target's when the target goes round that body, else the equator's. */
function referenceNormal(body) {
  return targetNormal(body) ?? EQUATOR;
}

/**
 * What the controls that go by the orbit would do now, by the name of the control. One that has nothing to do is left out.
 * A number is the picked node's new time on the game's clock. copy and a button of Make node: the new node. split: two halves.
 */
function movesOf(pack, nodes) {
  return { ...pickedMoves(pack, nodes), ...madeNodes(coastOf(pack, nodes), height * 1000, targetNormal) };
}

/** The part of movesOf() for the picked node. */
function pickedMoves(pack, nodes) {
  const node = nodes[picked];
  const at = patches.findIndex((patch) => patch.node === picked);
  // The orbit a node sits on is the patch before the one that begins at it. After a click the pack still holds the orbits
  // of the plan before, which are right only for the nodes up to the one that changed.
  if (node === undefined || at < 1 || (own !== null && picked >= own.steady)) return {};
  const patch = patches[at - 1];
  const path = pathOf(patch);

  // The node stays on this stretch of the path, ahead of now and between its neighbours.
  const from = Math.max(pack.now, patch.start, nodes[picked - 1]?.ut ?? -Infinity);
  const next = nodes[picked + 1]?.ut ?? Infinity;
  const until = Math.min(next, ENDS_THERE.includes(patch.ends) ? patch.end ?? Infinity : Infinity);
  const moves = {};
  const moveTo = (name, ut) => {
    if (ut > from && ut < until && Math.abs(ut - node.ut) >= THERE_WITHIN_S) moves[name] = ut;
  };
  moveTo("at-pe", timeAt(path, 0, from));
  if (patch.ecc < 1) {
    const lap = TURN / path.n;
    moveTo("at-ap", timeAt(path, Math.PI, from));
    moveTo("orbit-minus", node.ut - lap);
    moveTo("orbit-plus", node.ut + lap);
  }
  const plane = { normal: referenceNormal(patch.body) };
  const apart = planeAngle(path, plane) / DEG;
  if (apart >= NODES_FROM_DEG && apart <= 180 - NODES_FROM_DEG) {
    const up = ascendingNode(path, plane);
    moveTo("at-an", timeAt(path, up, from));
    moveTo("at-dn", timeAt(path, up + Math.PI, from));
  }

  // COPY and SPLIT put a node one lap on, on the orbit a burn here makes: that lap has to close, clear the ground and end
  // before the next node. The air is not looked at: the pack does not say how high it reaches.
  const here = stateAt(path, node.ut);
  const lapAfter = (burn) => {
    const { period, peR } = lapFrom(patch.gm, here.at, add(here.vel, burn));
    return period !== undefined && peR > patch.radius && node.ut + period < next ? period : undefined;
  };
  const burn = outOfNodeFrame(here, node);
  const whole = lapAfter(burn);
  if (whole !== undefined) moves.copy = { ...node, ut: node.ut + whole };
  const half = mul(burn, 0.5);
  const first = speedOf(node) > 0 ? lapAfter(half) : undefined;
  if (first !== undefined) {
    // The second half is the same push from a new velocity, so its three parts are counted from that one.
    moves.split = [
      { ut: node.ut, radial: node.radial / 2, normal: node.normal / 2, prograde: node.prograde / 2 },
      { ut: node.ut + first, ...inNodeFrame({ at: here.at, vel: add(here.vel, half) }, half) },
    ];
  }
  return moves;
}

/**
 * The flight after the last node of the plan, or from now without a node: its patches in the order they are flown, each
 * { patch, from, until } with the stretch of game time a new node may sit on it.
 */
function coastOf(pack, nodes) {
  const last = nodes.length - 1;
  const at = last < 0 ? 0 : patches.findIndex((patch) => patch.node === last);
  // After a click the pack still holds the orbits of the plan before.
  if (at < 0 || own !== null) return [];
  return patches.slice(at).map((patch) => ({
    patch,
    // A place the vessel is at already is not ahead of it: the node would sit on the last node, or on now.
    from: Math.max(pack.now, patch.start, nodes[last]?.ut ?? -Infinity) + THERE_WITHIN_S,
    until: ENDS_THERE.includes(patch.ends) ? patch.end ?? Infinity : Infinity,
  }));
}

/**
 * The names of the controls that do something now, as they stand in data-plan.
 * @param {object} moves  what movesOf() found
 */
function usable(pack, nodes, moves) {
  const names = ["step"];
  if (!pack.canPlan) return names;
  if (undo.length > 0) names.push("undo");
  // A node sits on an orbit. A landed vessel has none: the pack is without patches then.
  if (pack.patches.length > 0) names.push("new");
  names.push("height", ...MAKES.filter((name) => name in moves));

  const node = nodes[picked];
  if (node === undefined) return names;
  names.push(...NODE_CONTROLS, "row-1", ...Object.keys(moves).filter((name) => !MAKES.includes(name)));
  if (nodes.length > 1) names.push("row-2");
  if (speedOf(node) > 0) names.push("flip");
  if (timeFits(nodes, picked, node.ut - step, pack.now)) names.push("time-minus");
  if (timeFits(nodes, picked, node.ut + step, pack.now)) names.push("time-plus");
  return names;
}

/**
 * Sends a plan to the plugin and makes it the page's own until the plugin has taken it.
 * @param {number} steady  the nodes before this index are as they were, in time and in burn
 */
function send(pack, nodes, steady) {
  // Above every counter the plugin has seen: it keeps counting over a reload of the page.
  counter = Math.max(counter, pack.done ?? 0) + 1;
  // A change the plugin has not taken yet may have left fewer nodes as they were.
  own = { nodes, counter, waited: 0, seenAt: pack.now, steady: Math.min(steady, own?.steady ?? Infinity) };
  const numbers = nodes.flatMap((node) => [node.ut, node.radial, node.normal, node.prograde]);
  telemetry.run([`${SET_ACTION}[${[counter, nodes.length, ...numbers].join(",")}]`]);
}

/** One step of this window: the plan before it is kept for UNDO. steady: as send() takes it. */
function change(pack, before, after, steady) {
  undo.push(before);
  if (undo.length > UNDO_MOST) undo.shift();
  send(pack, after, steady);
}

/**
 * Everything the NODE window shows, one field per kfd.node name. A field without a value is left out: no data.
 * rows: the two rows of the plan, each { number, lit, in, dv, burn, ap, pe, inc, ecc, period }. s, m/s, m and degrees.
 */
export function update() {
  const pack = readPack();
  if (pack === null) return { ...NOTHING, step, height };
  follow(pack);

  const nodes = planOf(pack);
  picked = clamp(picked, 0, Math.max(0, nodes.length - 1));
  const keys = usable(pack, nodes, movesOf(pack, nodes)).join(" ");
  if (nodes.length === 0) return { title: "NO NODE", rows: [], keys, step, height };

  const top = topRow(nodes.length);
  const rows = [top, top + 1].filter((index) => index < nodes.length).map((index) => ({
    number: index + 1,
    lit: index === picked ? "lit" : "plain",
    in: nodes[index].ut - pack.now,
    dv: speedOf(nodes[index]),
    // The burn time and the orbit come from the pack: for an update or two after a click they are those of the plan before.
    burn: pack.game[index]?.burn,
    ...shapeOf(patches.find((patch) => patch.node === index)),
  }));

  const node = nodes[picked];
  const until = node.ut - pack.now;
  const burn = pack.game[picked]?.burn;
  return {
    title: `NODE ${picked + 1} OF ${nodes.length}`,
    rows,
    total: nodes.reduce((sum, each) => sum + speedOf(each), 0),
    // stages counts the stage that burns first as 1, and is 0 when the delta-v on board does not reach.
    stage: pack.game.some((each) => each.stages >= 2) ? "next" : "ok",
    ...meetingAfter(picked),
    pro: node.prograde,
    nrm: node.normal,
    rad: node.radial,
    proPlace: logPlace(node.prograde, TAPE_FULL),
    nrmPlace: logPlace(node.normal, TAPE_FULL),
    radPlace: logPlace(node.radial, TAPE_FULL),
    time: until,
    // The bar counts from now: its left end is 0 s. burn: start and end of the burn, centred on the node.
    track: until < BAR_SHORTEST ? undefined : {
      bar: { t0: 0, t1: until * (1 + BAR_PAST), now: 0 },
      node: until,
      burn: burn === undefined ? undefined : [until - burn / 2, until + burn / 2],
    },
    keys,
    step,
    height,
  };
}

/**
 * A click on a control of the window.
 * @param {string} name   the control's data-plan
 * @param {number} value  for "step": the step its preset stands for
 */
export function press(name, value) {
  if (name === "step") {
    step = value;
    return;
  }
  const pack = readPack();
  if (pack === null) return;
  const nodes = planOf(pack);
  const moves = movesOf(pack, nodes);
  // A control that cannot be used does nothing.
  if (!usable(pack, nodes, moves).includes(name)) return;

  const node = nodes[picked];
  const top = topRow(nodes.length);
  const [what, how] = name.split("-");
  const withNode = (changed) => nodes.map((each, index) => (index === picked ? { ...each, ...changed } : each));
  // 0 stays 0: a minus in front of it would go to the game and come back as "-0.0".
  const turned = (speed) => (speed === 0 ? 0 : -speed);

  if (name === "row-1") {
    // The upper row walks up the plan when it is the picked one already.
    picked = top === picked ? Math.max(0, picked - 1) : top;
  } else if (name === "row-2") {
    picked = top + 1;
  } else if (name === "new") {
    const last = nodes[nodes.length - 1];
    const ut = Math.max(pack.now, last?.ut ?? pack.now) + NEW_AFTER_S;
    picked = nodes.length;
    change(pack, nodes, [...nodes, { ut, radial: 0, normal: 0, prograde: 0 }], nodes.length);
  } else if (name === "del") {
    change(pack, nodes, nodes.filter((each, index) => index !== picked), picked);
  } else if (name === "clear") {
    change(pack, nodes, [], 0);
  } else if (name === "undo") {
    send(pack, undo.pop(), 0);
  } else if (name === "warp") {
    telemetry.run([`${WARP_ACTION}[${picked}]`]);
  } else if (name === "copy") {
    // The copy is the picked node from here on, as a node made by NEW is.
    picked += 1;
    change(pack, nodes, [...nodes.slice(0, picked), moves.copy, ...nodes.slice(picked)], picked);
  } else if (name === "split") {
    change(pack, nodes, [...nodes.slice(0, picked), ...moves.split, ...nodes.slice(picked + 1)], picked + 1);
  } else if (MAKES.includes(name)) {
    // The made node is the picked one from here on, as a node made by NEW is.
    picked = nodes.length;
    change(pack, nodes, [...nodes, moves[name]], nodes.length);
  } else if (name === "flip") {
    const flipped = { radial: turned(node.radial), normal: turned(node.normal), prograde: turned(node.prograde) };
    change(pack, nodes, withNode(flipped), picked + 1);
  } else if (what === "at" || what === "orbit") {
    change(pack, nodes, withNode({ ut: moves[name] }), picked + 1);
  } else if (what === "time") {
    change(pack, nodes, withNode({ ut: node.ut + (how === "minus" ? -step : step) }), picked + 1);
  } else if (how === "minus" || how === "plus" || how === "zero") {
    const handle = HANDLES[what];
    const speed = how === "zero" ? 0 : node[handle] + (how === "minus" ? -step : step);
    // "0" on a handle that stands at 0 is no step.
    if (speed !== node[handle]) change(pack, nodes, withNode({ [handle]: speed }), picked + 1);
  }
}

/**
 * A number typed into the value box of a handle, or into the height of Make node.
 * @param {string} name   the box's data-plan
 * @param {number} value  m/s, or km for the height
 */
export function enter(name, value) {
  const pack = readPack();
  if (pack === null) return;
  const nodes = planOf(pack);
  if (!usable(pack, nodes, movesOf(pack, nodes)).includes(name)) return;
  if (name === "height") {
    height = value;
    return;
  }
  const handle = HANDLES[name.split("-")[0]];
  // The number that stands there already is no step.
  if (value === nodes[picked][handle]) return;
  const after = nodes.map((each, index) => (index === picked ? { ...each, [handle]: value } : each));
  change(pack, nodes, after, picked + 1);
}

/** The window left the screen. With it went the keys that say whether the plan is still the one the steps were made on. */
export function sleep() {
  own = null;
  undo.length = 0;
}
