// Works out the kfd. values Telemachus does not send ready-made.

import * as telemetry from "./telemetry.js";
import {
  BODY_KEY, DV_CAUTION, DV_READY_KEY, G0, GROUNDED, PAUSED_KEY, THRUST_MAX_KEY, THRUST_RUNNING_KN, VESSEL_NAME_KEY,
} from "./constants.js";
import { TURN, clamp } from "./maths.js";
import { anomalyAtRadius, meanAnomaly } from "./kepler.js";
import * as flight from "./flight.js";
import * as aim from "./aim.js";
import * as approach from "./approach.js";
import * as alignment from "./alignment.js";
import * as plan from "./plan.js";
import * as charge from "./charge.js";
import * as touchdown from "./touchdown.js";
import * as transfer from "./transfer.js";
import * as reentry from "./reentry.js";
import * as staging from "./staging.js";
import * as report from "./report.js";
import * as tracking from "./tracking.js";
import * as science from "./science.js";
import * as settings from "./settings.js";
import * as address from "./address.js";

// Limits. First values, not tuned. Tank: caution under 20 %, warning under 10 %.
const TANK_CAUTION_PERCENT = 20;
const TANK_WARNING_PERCENT = 10;

const STAGE_KEY = "v.currentStage";
const STAGE_COUNT_KEY = "dv.stageCount";

// Per-stage fields: each becomes a key like dv.stageDVActual[2]. Delta-v m/s, TWR ratio, Isp s, burn time s, masses t,
// thrust kN. Actual = in the air around the vessel now, ASL = at sea level, Vac = in vacuum.
const STAGE_FIELDS = [
  "DVActual", "DVASL", "DVVac", "TWRActual", "ISPActual", "ISPASL", "ISPVac",
  "BurnTime", "StartMass", "EndMass", "ThrustActual",
];

// Propellants the drawing has a tank for, spelled as the game spells them.
// New tank in the drawing = new name in this list.
const TANKS = ["LiquidFuel", "Oxidizer", "MonoPropellant", "SolidFuel", "XenonGas"];

// Engine names out of the plugin's pack kfdp.prop (packs.js). The thrust in kN, the other two are counts.
// Without the plugin the pack is unknown to Telemachus and the engine pieces show no data.
const ENGINE_THRUST_KEY = "kfdp.engine.thrust";
const ENGINE_IGNITED_KEY = "kfdp.engine.ignited";
const ENGINE_FLAMEOUT_KEY = "kfdp.engine.flameout";
// What the engines that count burn, as resource names: "LiquidFuel,Oxidizer". "" = no engine.
// The ignited engines, or with none ignited the ones that fire next (plugin/KfdFlight.Prop.cs).
const PROPELLANTS_KEY = "kfdp.engine.propellants";

// Main tank look per propellant, in the order they win when the engines burn several. LiquidFuel and Oxidizer
// together are the split tank ("fuox") and beat all of these. New tank look in the drawing = new pair in this list.
const TANK_LOOKS = new Map([["LiquidFuel", "fu"], ["SolidFuel", "sf"], ["XenonGas", "xe"], ["MonoPropellant", "mp"]]);

// The propellants with a row of their own next to the main tank.
const ROW_TANKS = ["MonoPropellant", "SolidFuel", "XenonGas"];
// A row is "used up" when its amount reads 0.0 on the page. 0.05 would round up to 0.1.
const SPENT_BELOW = 0.05;

// Every b.* key wants a body number, and v.body only gives a name. So every body name is asked for once
// per change of body, and then only the numbers of the one found.
const BODY_COUNT_KEY = "b.number";

// What the vessel is doing, as one of the game's words: PRELAUNCH, LANDED, SPLASHED, FLYING, SUB_ORBITAL, ORBITING,
// ESCAPING, DOCKED (Telemachus key list).
const SITUATION_KEY = "v.situation";

// Change of sphere of influence ahead: 1 = into another body, -1 = out to the parent, 0 = none. And the s until it,
// -1 = none ahead (Telemachus key list).
const ENCOUNTER_KEY = "o.encounterExists";
const ENCOUNTER_TIME_KEY = "o.encounterTime";
// The body on the other side of that change. Empty text = no change ahead.
const ENCOUNTER_BODY_KEY = "o.encounterBody";

/** How full a tank is, 0 to 100. undefined without a tank or without data. */
function tankPercent(amountKey, capacityKey) {
  const amount = telemetry.number(amountKey);
  const capacity = telemetry.number(capacityKey);
  if (amount === undefined || capacity === undefined) return undefined;
  if (capacity <= 0 || amount < 0) return undefined;
  return 100 * amount / capacity;
}

/**
 * Tank state: normal, caution, warning, none (no such tank) or nodata (data lost).
 * The drawing shows the last two differently, so they stay apart.
 */
function tankState(amountKey, capacityKey) {
  const amount = telemetry.number(amountKey);
  const capacity = telemetry.number(capacityKey);
  if (amount === undefined || capacity === undefined) return "nodata";

  // Capacity -1 = no part holds the propellant (packs.js). 0 is no tank either.
  if (capacity <= 0) return "none";

  // A negative amount next to a real capacity should not happen. If it does: no data, not a wrong level.
  if (amount < 0) return "nodata";

  // The limits use the real percent, the text is rounded. A tank at 19.6 % reads 20 and is already in caution.
  const percent = 100 * amount / capacity;
  if (percent < TANK_WARNING_PERCENT) return "warning";
  if (percent < TANK_CAUTION_PERCENT) return "caution";
  return "normal";
}

/**
 * Which look the main tank shows: fuox, fu, sf, xe or mp.
 * @returns {string|undefined} undefined = nothing to go by. The drawing then shows the split tank.
 */
function mainTank() {
  const text = telemetry.read(PROPELLANTS_KEY);
  // Not a text: no plugin, no vessel, or the plugin has no numbers yet.
  if (typeof text !== "string") return undefined;

  const burning = text.split(",");
  // Boosters next to a liquid core: the core wins, the boosters have their own row.
  if (burning.includes("LiquidFuel") && burning.includes("Oxidizer")) return "fuox";
  for (const [propellant, look] of TANK_LOOKS) {
    if (burning.includes(propellant)) return look;
  }
  // No engine, or one that burns something the drawing has no tank for (mods).
  return undefined;
}

// Tanks seen on this vessel, and the vessel they were seen on: a dropped tank reads "no such tank", exactly like one that
// was never there. The memory lives in the page: a reload forgets it, and the row of a dropped tank is then not drawn.
const seenTanks = new Set();
let seenOnVessel;

/**
 * How a propellant row shows: normal, caution, warning, spent (grey), hidden (not drawn) or nodata.
 * @param {string} tank  resource name, one of ROW_TANKS
 */
function tankRow(tank, amountKey, capacityKey) {
  // Another vessel, or none: what the last one carried says nothing about this one.
  // FIXME: two vessels with the same name share the memory.
  const vessel = telemetry.read(VESSEL_NAME_KEY);
  if (vessel !== seenOnVessel) {
    seenOnVessel = vessel;
    seenTanks.clear();
  }

  const state = tankState(amountKey, capacityKey);
  if (state === "nodata") return "nodata";
  if (state !== "none") seenTanks.add(tank);

  // Already shown as the main tank.
  if (mainTank() === TANK_LOOKS.get(tank)) return "hidden";

  if (state === "none") return seenTanks.has(tank) ? "spent" : "hidden";
  // Empty but still bolted on: grey, with or without the memory.
  return telemetry.number(amountKey) < SPENT_BELOW ? "spent" : state;
}

function dvReady() {
  return telemetry.read(DV_READY_KEY) === true;
}

/** State of the total delta-v: normal, caution, warning or nodata. */
function dvState() {
  if (!dvReady()) return "nodata";
  const total = telemetry.number("dv.totalDVActual");
  if (total === undefined) return "nodata";
  if (total <= 0) return "warning";
  if (total < DV_CAUTION) return "caution";
  return "normal";
}

/** Engine state from real engine data: off, idle, running, flameout or nodata. */
function engineStatus() {
  const thrust = telemetry.number(ENGINE_THRUST_KEY);
  const ignited = telemetry.number(ENGINE_IGNITED_KEY);
  const flameout = telemetry.number(ENGINE_FLAMEOUT_KEY);
  if (thrust === undefined || ignited === undefined || flameout === undefined) return "nodata";

  // The order matters. One flamed-out engine beats the ones still burning, so a spent
  // booster that is still bolted on reads flameout until it is dropped.
  if (ignited < 1) return "off";
  if (flameout > 0) return "flameout";
  if (thrust > THRUST_RUNNING_KN) return "running";
  return "idle";
}

/** Thrust as a percent of what the ignited engines can give right now, 0 to 100. */
function engineThrustPercent() {
  const thrust = telemetry.number(ENGINE_THRUST_KEY);
  const max = telemetry.number(THRUST_MAX_KEY);
  if (thrust === undefined || max === undefined) return undefined;
  // thrustMax is 0 with no engine ignited. That is 0 %, not a division by zero.
  if (max <= 0) return 0;
  return 100 * thrust / max;
}

// The stage the current-stage values read now. undefined = none.
let stageNumber;

function stageKey(field) {
  return `dv.stage${field}[${stageNumber}]`;
}

function stageKeys() {
  return STAGE_FIELDS.map(stageKey);
}

/** The stage to read: the game's stage number, capped at the highest stage that has delta-v numbers. */
function stageNumberNow() {
  // Before the first staging v.currentStage is one above the highest stage, and the delta-v stages are numbered 0 to count-1
  // without gaps (both seen in the game). Telemachus answers 0 for a stage that has no delta-v numbers, hence the cap.
  const current = telemetry.number(STAGE_KEY);
  const count = telemetry.number(STAGE_COUNT_KEY);
  if (current === undefined || count === undefined || count < 1) return undefined;
  return Math.min(current, count - 1);
}

/** Subscribes to the keys of the current stage and swaps them when the stage changes. */
function followStage() {
  const now = stageNumberNow();
  if (now === stageNumber) return;
  stopStage();
  stageNumber = now;
  if (stageNumber !== undefined) {
    telemetry.want(stageKeys());
    console.info(`KFD: the current-stage values read stage ${stageNumber}.`);
  }
}

/** Gives the keys of the current stage back. */
function stopStage() {
  if (stageNumber !== undefined) telemetry.drop(stageKeys());
  stageNumber = undefined;
}

/**
 * One number of the current stage, or undefined.
 * Right after a staging the new keys have not arrived yet: no data for one update.
 */
function stageValue(field) {
  if (stageNumber === undefined || !dvReady()) return undefined;
  return telemetry.number(stageKey(field));
}

/** Burn time of the current stage in s. */
function stageBurnTime() {
  const burn = stageValue("BurnTime");
  const dv = stageValue("DVActual");
  if (burn === undefined || dv === undefined) return undefined;
  // HACK: with no delta-v left the game reports 5 s of burn time and stays there (seen in the game). 0 s is shown.
  return dv <= 0 ? 0 : burn;
}

/** Burn time of the whole vessel in s. The same 5 s fault as in stageBurnTime(). */
function totalBurnTime() {
  if (!dvReady()) return undefined;
  const burn = telemetry.number("dv.totalBurnTime");
  const dv = telemetry.number("dv.totalDVActual");
  if (burn === undefined || dv === undefined) return undefined;
  return dv <= 0 ? 0 : burn;
}

/** Start mass / end mass of the current stage. */
function stageMassRatio() {
  const start = stageValue("StartMass");
  const end = stageValue("EndMass");
  if (start === undefined || end === undefined || end <= 0) return undefined;
  return start / end;
}

/** Mass flow of the current stage at full throttle, kg/s. */
function stageMassFlow() {
  const thrust = stageValue("ThrustActual");
  const isp = stageValue("ISPActual");
  if (thrust === undefined || isp === undefined || isp <= 0) return undefined;
  // kN / (s x m/s2) = t/s. Times 1000 for kg/s.
  return 1000 * thrust / (isp * G0);
}

/** Escape path or not: advisory when there is no apoapsis. */
function apState() {
  const ap = telemetry.number("o.ApA");
  const ecc = telemetry.number("o.eccentricity");
  if (ap === undefined || ecc === undefined) return "nodata";
  // Eccentricity 1 or more is an escape path, and there KSP gives a negative apoapsis.
  return ecc >= 1 || ap < 0 ? "advisory" : "normal";
}

/** Radius of the body the orbit goes around, m. */
function bodyRadius() {
  // PeR counts from the body centre, PeA from sea level: the difference is the radius (Telemachus key list).
  // b.radius[i] would need the body number first, and the plot would sit empty for a second.
  const peR = telemetry.number("o.PeR");
  const peA = telemetry.number("o.PeA");
  if (peR === undefined || peA === undefined || peR - peA <= 0) return undefined;
  return peR - peA;
}

// The body lookup. step: "none", "count" (b.number asked), "names" (all b.name asked) or "found".
let bodyName;
let bodyStep = "none";
let bodyIndex;
let bodyKeys = [];

/** Swaps the keys of the lookup. New ones first, so a key in both lists never drops to zero users. */
function askBody(keys) {
  telemetry.want(keys);
  telemetry.drop(bodyKeys);
  bodyKeys = keys;
}

/** Finds the body number of v.body: b.number first, then every b.name, then only the atmosphere and the sphere of influence. */
function followBody() {
  const name = telemetry.read(BODY_KEY);
  // New body, or none (space centre, lost link). Start over.
  if (name !== bodyName) {
    bodyName = name;
    bodyStep = typeof name === "string" ? "count" : "none";
    askBody(bodyStep === "count" ? [BODY_COUNT_KEY] : []);
  }

  if (bodyStep === "count") {
    const count = telemetry.number(BODY_COUNT_KEY);
    if (count === undefined) return;
    // 17 in stock KSP, more with planet packs. Asked for one update, then dropped again.
    askBody(Array.from({ length: count }, (_, i) => `b.name[${i}]`));
    bodyStep = "names";
    return;
  }

  if (bodyStep === "names") {
    const names = bodyKeys.map((key) => telemetry.read(key));
    // All the names come in one update. None yet: the request is still on its way.
    if (names.every((value) => value === undefined)) return;
    bodyIndex = names.indexOf(name);
    if (bodyIndex < 0) {
      // A planet pack that names a body differently in v.body and in b.name lands here.
      console.warn(`KFD: no b.name is "${name}", so its atmosphere is not known.`);
      askBody([]);
      bodyStep = "none";
      return;
    }
    askBody([`b.maxAtmosphere[${bodyIndex}]`, `b.soi[${bodyIndex}]`]);
    bodyStep = "found";
  }
}

/** Gives the keys of the lookup back. The next use starts it over. */
function stopBody() {
  askBody([]);
  bodyName = undefined;
  bodyStep = "none";
}

/** Height of the atmosphere of the body the vessel is at, m. 0 = no atmosphere. */
function bodyAtmo() {
  if (bodyStep !== "found") return undefined;
  return telemetry.number(`b.maxAtmosphere[${bodyIndex}]`);
}

/** atmo, none or nodata. */
function bodyAtmoState() {
  const atmo = bodyAtmo();
  if (atmo === undefined) return "nodata";
  return atmo > 0 ? "atmo" : "none";
}

/** Radius of the sphere of influence of the body the vessel is at, m. undefined when it has none. */
function bodySoi() {
  if (bodyStep !== "found") return undefined;
  return telemetry.number(`b.soi[${bodyIndex}]`);
}

/** true on the ground or in the water, false in flight. */
function grounded() {
  const situation = telemetry.read(SITUATION_KEY);
  return typeof situation === "string" ? GROUNDED.includes(situation) : undefined;
}

let refreshCount = 0;

/** Wraps work so that it runs once per refresh, however many values ask for what it gives back. */
function oncePerRefresh(work) {
  let doneAt = -1;
  let result;
  return () => {
    if (doneAt !== refreshCount) {
      doneAt = refreshCount;
      result = work();
    }
    return result;
  };
}

/** True anomaly in rad. Closed: 0 to 2 pi, counted from the last Pe. Open: -pi to pi, negative before Pe. */
function trueAnomaly(open) {
  // The key sends degrees. 0..360 and -180..180 both land in the same place here.
  const nuDeg = telemetry.number("o.trueAnomaly");
  if (nuDeg === undefined) return undefined;
  const nu = ((nuDeg * Math.PI / 180) % TURN + TURN) % TURN;
  return open && nu > Math.PI ? nu - TURN : nu;
}

/**
 * Mean motion n, rad/s: a mean anomaly divided by it is a time. An ellipse gets it from the game's own period.
 * A hyperbola has no period, so GM comes from the speed right now (vis-viva) and n from GM.
 */
function meanMotion(ecc, peR, sma, nu) {
  let n;
  const period = telemetry.number("o.period");
  if (ecc < 1 && period > 0) {
    n = TURN / period;
  } else {
    const speed = telemetry.number("v.obtSpeed");
    if (speed !== undefined && nu !== undefined) {
      const r = peR * (1 + ecc) / (1 + ecc * Math.cos(nu));
      n = Math.sqrt(speed * speed / (2 / r - 1 / sma) / Math.abs(sma) ** 3);
    }
  }
  return n > 0 && Number.isFinite(n) ? n : undefined;
}

const orbitNow = oncePerRefresh(readOrbit);

/**
 * The orbit the vessel is on. Lengths in m from the body centre, times in s, angles in rad.
 * @returns {object|string|undefined} "none" on the ground, undefined without data
 */
function readOrbit() {
  if (grounded() === true) return "none";

  const peR = telemetry.number("o.PeR");
  const ecc = telemetry.number("o.eccentricity");
  const bodyR = bodyRadius();
  if (peR === undefined || ecc === undefined || bodyR === undefined) return undefined;
  // peR 0 is a fall straight at the centre. Eccentricity 1 on the dot is a parabola: no size, and the
  // maths below divides by zero. An escape burn passes through it for one update at most.
  if (peR <= 0 || ecc < 0 || Math.abs(1 - ecc) < 1e-9) return undefined;

  // Open = the vessel is gone before it comes round again: a hyperbola, or an ellipse with its Ap
  // outside the sphere of influence.
  const apR = telemetry.number("o.ApR");
  const soi = bodySoi();
  let open = ecc > 1;
  if (!open) {
    if (apR === undefined || apR < peR) return undefined;
    open = soi !== undefined && apR > soi;
  }

  // Semi-major axis. Negative on a hyperbola: that is the convention, and the formulas count on it.
  const sma = peR / (1 - ecc);

  const nu = trueAnomaly(open);
  const n = meanMotion(ecc, peR, sma, nu);

  return {
    open, ecc, peR, sma, nu, n, bodyR, soi,
    // No Ap on a hyperbola. The game sends a negative number there.
    apR: ecc < 1 ? apR : undefined,
    // GM of the body, m3/s2, back out of n: n2 a3 = GM.
    gm: n === undefined ? undefined : n * n * Math.abs(sma) ** 3,
    atmo: bodyAtmo(),
  };
}

/** closed, open (leaves the sphere of influence) or none (on the ground). undefined without data. */
function orbitPath() {
  const orbit = orbitNow();
  if (typeof orbit !== "object") return orbit;
  return orbit.open ? "open" : "closed";
}

/**
 * One number worked out from the orbit, or undefined: on the ground, without data, or where
 * the rule itself says the number does not exist.
 * @param {(orbit: object) => number|undefined} work
 */
function orbitValue(work) {
  const orbit = orbitNow();
  if (typeof orbit !== "object" || orbit.gm === undefined) return undefined;
  const value = work(orbit);
  return Number.isFinite(value) ? value : undefined;
}

/** Speed at a distance r from the body centre, m/s. Vis-viva. */
function speedAt(orbit, r) {
  return Math.sqrt(orbit.gm * (2 / r - 1 / orbit.sma));
}

/** Delta-v that makes the orbit a circle at distance r, m/s. Plus = prograde, minus = retrograde. */
function circularise(orbit, r) {
  return Math.sqrt(orbit.gm / r) - speedAt(orbit, r);
}

/** normal, caution (Pe in the air or in the ground) or nodata. */
function peState() {
  const orbit = orbitNow();
  const peA = telemetry.number("o.PeA");
  if (typeof orbit !== "object" || peA === undefined) return "nodata";
  // No atmosphere, or its height not looked up yet: sea level is the floor.
  // There is no warning level: every launch has its Pe underground, and red on every launch is noise.
  return peA < (orbit.atmo ?? 0) ? "caution" : "normal";
}

/** Pe altitude minus the height of the atmosphere, m. undefined on a body without one. */
function peMargin() {
  const orbit = orbitNow();
  const peA = telemetry.number("o.PeA");
  if (typeof orbit !== "object" || peA === undefined || !(orbit.atmo > 0)) return undefined;
  return peA - orbit.atmo;
}

/** ahead when the game names the body the vessel is heading for, in or out. Else none. */
function soiState() {
  const next = telemetry.read(ENCOUNTER_BODY_KEY);
  return typeof orbitNow() === "object" && typeof next === "string" && next !== "" ? "ahead" : "none";
}

/**
 * Ends the flown part of a bar where the game says the sphere of influence changes.
 * @param {object} bar      from closedBar or openBar
 */
function cutAtEncounter(bar, closed) {
  const change = telemetry.number(ENCOUNTER_KEY);
  const wait = telemetry.number(ENCOUNTER_TIME_KEY);
  // On an open path -1 (out to the parent) is the end of the bar already. Only another body cuts it short.
  const counts = closed ? change !== undefined && change !== 0 : change === 1;
  if (!counts || !(wait > 0)) return bar;

  const cut = bar.now + wait;
  // Past the end of this lap, or within 1 % of it: the end mark says it already.
  if (cut > bar.t1 - 0.01 * (bar.t1 - bar.t0)) return bar;
  bar.cut = cut;
  bar.marks = bar.marks.filter((mark) => mark.at < cut);
  bar.marks.push({ at: cut, what: "soi", role: "mid" });
  return bar;
}

/**
 * The time bar of a closed orbit: one lap, from the apsis last passed round to the same one again.
 * Pe underground: from the ground back to the ground.
 */
function closedBar(orbit, track) {
  const { ecc, n } = orbit;
  const lap = TURN / n;
  // Time since Pe at a true anomaly.
  const at = (nu) => meanAnomaly(ecc, nu) / n;
  const sincePe = at(orbit.nu);
  const out = track.nuAtmo === undefined ? undefined : at(track.nuAtmo);

  if (track.nuSurface !== undefined) {
    const t0 = at(track.nuSurface);
    const t1 = lap - t0;
    const marks = [{ at: t0, what: "surface", role: "start" }];
    if (out !== undefined) marks.push({ at: out, what: "exit", role: "mid" });
    marks.push({ at: lap / 2, what: "ap", role: "mid" });
    if (out !== undefined) marks.push({ at: lap - out, what: "entry", role: "mid" });
    marks.push({ at: t1, what: "surface", role: "end" });
    // zones = the stretches of the bar inside the atmosphere.
    const zones = out === undefined ? [[t0, t1]] : [[t0, out], [lap - out, t1]];
    // A vessel under sea level (a deep valley, the sea floor) stays on the end of the bar.
    const now = clamp(sincePe, t0, t1);
    return cutAtEncounter({ t0, t1, now, marks, zones }, true);
  }

  // Pe to Ap to Pe until Ap is passed, then Ap to Pe to Ap. Ap and Pe are both ahead of the vessel
  // at all times that way, and so are both their numbers. The price: the bar flips at every apsis.
  const t0 = sincePe < lap / 2 ? 0 : lap / 2;
  const t1 = t0 + lap;
  // Two laps of events on one time line, counted from the last Pe. Those on the bar are kept.
  const events = [[0, "pe"], [lap / 2, "ap"], [lap, "pe"], [1.5 * lap, "ap"]];
  let zones = [[t0, t1]];
  if (out !== undefined) {
    events.push([out, "exit"], [lap - out, "entry"], [lap + out, "exit"]);
    zones = [[-out, out], [lap - out, lap + out]]
      .map(([from, to]) => [Math.max(from, t0), Math.min(to, t1)])
      .filter(([from, to]) => to > from);
  } else if (!track.allAtmo) {
    zones = [];
  }
  const marks = events
    .filter(([time]) => time >= t0 && time <= t1)
    .sort((a, b) => a[0] - b[0])
    .map(([time, what]) => ({ at: time, what, role: time === t0 ? "start" : time === t1 ? "end" : "mid" }));
  return cutAtEncounter({ t0, t1, now: sincePe, marks, zones }, true);
}

/** The time bar of an open path: out to the edge of the sphere of influence. null = no edge known. */
function openBar(orbit, track) {
  const { ecc, n } = orbit;
  const at = (nu) => meanAnomaly(ecc, nu) / n;

  if (track.nuEdge === undefined) return null;
  const edge = at(track.nuEdge);
  const ground = track.nuSurface === undefined ? undefined : at(track.nuSurface);
  const air = track.nuAtmo === undefined ? undefined : at(track.nuAtmo);

  const marks = [];
  const zones = [];
  let t0;
  let t1;
  if (track.inbound) {
    // On the way in: from the edge through Pe and back out to the edge. Or into the ground.
    t0 = -edge;
    t1 = ground === undefined ? edge : -ground;
    marks.push({ at: t0, what: "soi", role: "start" });
    if (air !== undefined) marks.push({ at: -air, what: "entry", role: "mid" });
    if (ground === undefined) {
      marks.push({ at: 0, what: "pe", role: "mid" });
      if (air !== undefined) marks.push({ at: air, what: "exit", role: "mid" });
      marks.push({ at: t1, what: "soi", role: "end" });
    } else {
      marks.push({ at: t1, what: "surface", role: "end" });
    }
    if (air !== undefined) zones.push([-air, Math.min(air, t1)]);
  } else {
    // On the way out: from Pe, or from the ground, to the edge.
    t0 = ground ?? 0;
    t1 = edge;
    marks.push({ at: t0, what: ground === undefined ? "pe" : "surface", role: "start" });
    if (air !== undefined) {
      marks.push({ at: air, what: "exit", role: "mid" });
      zones.push([t0, air]);
    }
    marks.push({ at: t1, what: "soi", role: "end" });
  }

  const now = clamp(at(orbit.nu), t0, t1);
  return cutAtEncounter({ t0, t1, now, marks, zones }, false);
}

/**
 * What the two pictures of the ORBIT window draw from. Times in s since Pe, angles in rad.
 * A new object on every refresh, so the pictures are repainted on every update. They move on every update anyway.
 * @returns {object|undefined} undefined = nothing to draw: on the ground, or no data
 */
function orbitTrack() {
  const orbit = orbitNow();
  if (typeof orbit !== "object" || orbit.nu === undefined) return undefined;
  const { open, ecc, peR, bodyR, atmo, nu } = orbit;

  // Where the path meets the ground and the top of the air: true anomalies on the way out. undefined = never.
  const nuSurface = peR < bodyR ? anomalyAtRadius(peR, ecc, bodyR) : undefined;
  // Pe underground and no way out of the ground: the whole orbit is inside the body. Not a flight.
  if (peR < bodyR && nuSurface === undefined) return undefined;
  const top = atmo > 0 ? bodyR + atmo : undefined;
  const nuAtmo = top !== undefined && peR < top ? anomalyAtRadius(peR, ecc, top) : undefined;
  // Pe under the top of the air and no crossing: Ap is under it too. The whole lap is in the air.
  const allAtmo = top !== undefined && peR < top && nuAtmo === undefined;

  // Open: where the path leaves the sphere of influence. undefined = no edge known (the Sun has none).
  const nuEdge = open && orbit.soi !== undefined ? anomalyAtRadius(peR, ecc, orbit.soi) : undefined;

  // Retrograde = against the spin of the body: inclination over 90 degrees. No number: drawn as prograde.
  const retro = telemetry.number("o.inclination") > 90;
  const track = { open, ecc, nu, retro, nuSurface, nuAtmo, nuEdge, allAtmo, inbound: open && nu < 0, bar: null };
  // No mean motion, no times, no bar. The shape still shows.
  if (orbit.n !== undefined) track.bar = open ? openBar(orbit, track) : closedBar(orbit, track);
  // A bar without a length, or with NaN in it, is dropped: no bar is better than a wrong one.
  const bar = track.bar;
  if (bar !== null && !(bar.t1 > bar.t0 && Number.isFinite(bar.now))) track.bar = null;
  return track;
}

// Everything the ASCENT window shows, from flight.js. null without a vessel or without data.
const ascentNow = oncePerRefresh(() => {
  const orbit = orbitNow();
  return flight.update({
    // m, or undefined until the body is looked up.
    atmo: bodyAtmo(),
    soi: bodySoi(),
    bodyIndex: bodyStep === "found" ? bodyIndex : undefined,
    orbit: typeof orbit === "object" ? orbit : null,
    // What a burn at Ap would cost to make the orbit round, m/s.
    circ: orbitValue((path) => (path.open ? undefined : circularise(path, path.apR))),
    stage: {
      number: stageNumber,
      dv: stageValue("DVActual"),
      thrust: stageValue("ThrustActual"),
      isp: stageValue("ISPActual"),
      twr: stageValue("TWRActual"),
    },
  });
});

// Everything the FLIGHT window shows, from aim.js.
const attNow = oncePerRefresh(aim.update);

// Everything the RNDZ window shows, from approach.js.
const rndzNow = oncePerRefresh(() => approach.update(orbitNow()));

// Everything the DOCK window shows, from alignment.js.
const dockNow = oncePerRefresh(alignment.update);

// Everything the NODE window shows, from plan.js.
const nodeNow = oncePerRefresh(plan.update);

// Everything the POWER window shows, from charge.js.
const powerNow = oncePerRefresh(charge.update);

/** The lowest tank among the propellants the engines burn, 0 to 100. undefined: they burn none the drawing has a tank for. */
function lowestPropellant() {
  const burnt = telemetry.read(PROPELLANTS_KEY);
  if (typeof burnt !== "string") return undefined;
  let lowest;
  for (const tank of burnt.split(",")) {
    if (!TANKS.includes(tank)) continue;
    const percent = tankPercent(`kfdp.res.${tank}.amount`, `kfdp.res.${tank}.max`);
    // !(a >= b): the first tank lands in here too, against the undefined.
    if (percent !== undefined && !(percent >= lowest)) lowest = percent;
  }
  return lowest;
}

// Everything the LAND window shows, from touchdown.js.
const landNow = oncePerRefresh(() => touchdown.update({ fuel: lowestPropellant(), dvStage: stageValue("DVActual") }));

// Everything the XFER window shows, from transfer.js.
const xferNow = oncePerRefresh(() => transfer.update({
  orbit: orbitNow(), situation: telemetry.read(SITUATION_KEY), stage: stageNumberNow(),
}));

// Everything the ENTRY window shows, from reentry.js.
const entryNow = oncePerRefresh(reentry.update);

// Everything the STAGE window shows, from staging.js.
const stagingNow = oncePerRefresh(() => staging.update(grounded()));

// Everything the STATUS window shows, from report.js.
const statusNow = oncePerRefresh(report.update);

// Everything the TRACK window shows, from tracking.js.
const trackNow = oncePerRefresh(() => tracking.update(bodyStep === "found" ? bodyIndex : undefined));

// Everything the SCI window shows, from science.js.
const sciNow = oncePerRefresh(science.update);

// Everything the SETUP window shows, from settings.js.
const setupNow = oncePerRefresh(settings.update);

// What a value can need besides its keys, by the mark its rule carries. on = a value in use carries the mark.
// stop() runs when the last such value is released: it gives keys back and forgets what was followed.
const NEEDS = {
  stage: { on: false, stop: stopStage },
  body: { on: false, stop: stopBody },
  ascent: { on: false, stop: flight.sleep },
  att: { on: false, stop: aim.sleep },
  node: { on: false, stop: plan.sleep },
  land: { on: false, stop: touchdown.sleep },
  xfer: { on: false, stop: transfer.sleep },
  entry: { on: false, stop: reentry.sleep },
  status: { on: false, stop: report.sleep },
  track: { on: false, stop: tracking.sleep },
  sci: { on: false, stop: science.sleep },
};

// name -> { keys: the Telemachus keys it needs, work: the function that computes it }, plus the marks of NEEDS.
const rules = new Map();
const stageRuleKeys = [STAGE_KEY, STAGE_COUNT_KEY, DV_READY_KEY];
const stageRules = {
  "kfd.dv.stage": () => stageValue("DVActual"),
  "kfd.dv.stageASL": () => stageValue("DVASL"),
  "kfd.dv.stageVac": () => stageValue("DVVac"),
  "kfd.dv.twr": () => stageValue("TWRActual"),
  "kfd.dv.isp": () => stageValue("ISPActual"),
  "kfd.dv.ispASL": () => stageValue("ISPASL"),
  "kfd.dv.ispVac": () => stageValue("ISPVac"),
  "kfd.dv.burn": stageBurnTime,
  "kfd.dv.m0": () => stageValue("StartMass"),
  "kfd.dv.m1": () => stageValue("EndMass"),
  "kfd.dv.massRatio": stageMassRatio,
  "kfd.dv.mdot": stageMassFlow,
};
for (const [name, work] of Object.entries(stageRules)) {
  rules.set(name, { keys: stageRuleKeys, work, stage: true });
}
for (const tank of TANKS) {
  const amountKey = `kfdp.res.${tank}.amount`;
  const capacityKey = `kfdp.res.${tank}.max`;
  const keys = [amountKey, capacityKey];
  rules.set(`kfd.res.${tank}.percent`, { keys, work: () => tankPercent(amountKey, capacityKey) });
  rules.set(`kfd.res.${tank}.state`, { keys, work: () => tankState(amountKey, capacityKey) });
  if (!ROW_TANKS.includes(tank)) continue;
  rules.set(`kfd.res.${tank}.row`, {
    keys: [...keys, PROPELLANTS_KEY, VESSEL_NAME_KEY],
    work: () => tankRow(tank, amountKey, capacityKey),
  });
}
rules.set("kfd.tank.main", { keys: [PROPELLANTS_KEY], work: mainTank });
rules.set("kfd.dv.state", { keys: [DV_READY_KEY, "dv.totalDVActual"], work: dvState });
rules.set("kfd.dv.burnTotal", { keys: [DV_READY_KEY, "dv.totalBurnTime", "dv.totalDVActual"], work: totalBurnTime });
rules.set("kfd.engine.status", {
  keys: [ENGINE_THRUST_KEY, ENGINE_IGNITED_KEY, ENGINE_FLAMEOUT_KEY],
  work: engineStatus,
});
rules.set("kfd.engine.thrustPct", { keys: [ENGINE_THRUST_KEY, THRUST_MAX_KEY], work: engineThrustPercent });
rules.set("kfd.orbit.apState", { keys: ["o.ApA", "o.eccentricity"], work: apState });
rules.set("kfd.body.atmo", { keys: [BODY_KEY], work: bodyAtmo, body: true });
rules.set("kfd.body.atmoState", { keys: [BODY_KEY], work: bodyAtmoState, body: true });
rules.set("kfd.vessel.grounded", { keys: [SITUATION_KEY], work: grounded });
// Everything worked out from the orbit shares one key list: orbitNow() reads them all, whichever value asks.
const orbitRuleKeys = [
  SITUATION_KEY, BODY_KEY, "o.PeR", "o.PeA", "o.ApR", "o.eccentricity", "o.trueAnomaly", "o.period",
  "v.obtSpeed", "o.inclination", ENCOUNTER_KEY, ENCOUNTER_TIME_KEY, ENCOUNTER_BODY_KEY,
];
const orbitRules = {
  "kfd.orbit.path": orbitPath,
  "kfd.orbit.track": orbitTrack,
  "kfd.orbit.peState": peState,
  "kfd.orbit.peMargin": peMargin,
  "kfd.orbit.soiState": soiState,
  // Speed at Ap and at Pe. An open path never gets to its Ap, and nobody gets to a Pe underground.
  "kfd.orbit.vAp": () => orbitValue((orbit) => (orbit.open ? undefined : speedAt(orbit, orbit.apR))),
  "kfd.orbit.vPe": () => orbitValue((orbit) => (orbit.peR < orbit.bodyR ? undefined : speedAt(orbit, orbit.peR))),
  "kfd.orbit.circAp": () => orbitValue((orbit) => (orbit.open ? undefined : circularise(orbit, orbit.apR))),
  "kfd.orbit.circPe": () => orbitValue((orbit) => (orbit.peR < orbit.bodyR ? undefined : circularise(orbit, orbit.peR))),
  // Speed left over far from the body. Only a hyperbola has any: v2 = GM / -a.
  "kfd.orbit.vInf": () => orbitValue((orbit) => (orbit.ecc > 1 ? Math.sqrt(orbit.gm / -orbit.sma) : undefined)),
};
for (const [name, work] of Object.entries(orbitRules)) {
  rules.set(name, { keys: orbitRuleKeys, work, body: true });
}

// The ASCENT values share one key list too: flight.js reads everything on every update, whichever value asks.
const ascentRuleKeys = [...new Set([
  ...flight.KEYS, ...stageRuleKeys, SITUATION_KEY, BODY_KEY,
  "o.PeR", "o.PeA", "o.ApR", "o.eccentricity", "o.trueAnomaly", "o.period", "v.obtSpeed",
])];
// One rule per field of what flight.update() hands back.
const ASCENT_FIELDS = [
  "track", "target", "log", "cue", "tape", "speedState", "ratio", "burnIn", "burnTime", "clearText", "clearUnit", "flame", "cut",
];
for (const field of ASCENT_FIELDS) {
  rules.set(`kfd.ascent.${field}`, {
    keys: ascentRuleKeys, work: () => ascentNow()?.[field], stage: true, body: true, ascent: true,
  });
}
// LOG is the exception: it stays without a link. The flights are on the page, and a game that just
// crashed is when the log is wanted most.
rules.get("kfd.ascent.log").work = () => {
  ascentNow();
  return flight.logCount();
};

// The FLIGHT values: one rule per field of what aim.update() hands back. view is for its three pictures,
// the rest are the numbers and words in its column.
const ATT_FIELDS = ["view", "off", "slew", "node", "ratePitch", "rateYaw", "rateRoll", "sas", "sasOn"];
for (const field of ATT_FIELDS) {
  rules.set(`kfd.att.${field}`, { keys: aim.KEYS, work: () => attNow()[field], att: true });
}

// The RNDZ values share one key list: approach.js reads the target, orbitNow() the vessel. v.obtSpeed is not in it:
// orbitNow() wants it for a hyperbola only, and there is no rendezvous on one.
const rndzRuleKeys = [...new Set([
  ...approach.KEYS, SITUATION_KEY, BODY_KEY, "o.PeR", "o.PeA", "o.ApR", "o.eccentricity", "o.trueAnomaly", "o.period",
])];
// One rule per field of what approach.update() hands back.
const RNDZ_FIELDS = ["state", "name", "relInc", "ca", "track", "cue", "cueTime", "laps", "nodes"];
for (const field of RNDZ_FIELDS) {
  rules.set(`kfd.rndz.${field}`, { keys: rndzRuleKeys, work: () => rndzNow()[field], body: true });
}
// And one per cell of the pass table: three rows of number, in (s to the pass), sep (m apart) and lit ("lit" or "plain").
for (const row of [0, 1, 2]) {
  for (const cell of ["number", "in", "sep", "lit"]) {
    rules.set(`kfd.rndz.pass${row + 1}.${cell}`, { keys: rndzRuleKeys, work: () => rndzNow().rows[row]?.[cell], body: true });
  }
}

// The DOCK values: one rule per field of what alignment.update() hands back. view is for its pictures, the rest are the
// numbers and words around them.
const DOCK_FIELDS = [
  "view", "state", "name", "roll", "pitch", "yaw", "pitchState", "yawState", "tiltState",
  "closing", "closingState", "contact", "tapeSide", "tapeTop",
];
for (const field of DOCK_FIELDS) {
  rules.set(`kfd.dock.${field}`, { keys: alignment.KEYS, work: () => dockNow()[field] });
}

// The NODE values: one rule per field of what plan.update() hands back. track, keys, step and height are for its pictures,
// the rest are the numbers and words around them.
const NODE_FIELDS = [
  "title", "total", "meets", "peThere", "pro", "nrm", "rad", "proPlace", "nrmPlace", "radPlace", "time", "track", "keys", "step",
  "height", "stage",
];
for (const field of NODE_FIELDS) {
  rules.set(`kfd.node.${field}`, { keys: plan.KEYS, work: () => nodeNow()[field], node: true });
}
// And one per cell of the two rows of the flight plan.
for (const row of [0, 1]) {
  for (const cell of ["number", "lit", "in", "dv", "burn", "ap", "pe", "inc", "ecc", "period"]) {
    rules.set(`kfd.node.row${row + 1}.${cell}`, { keys: plan.KEYS, work: () => nodeNow().rows[row]?.[cell], node: true });
  }
}

// The POWER values: one rule per field of what charge.update() hands back. span, chart, rows and strip are for its
// pictures, the rest are the numbers and words around them.
const POWER_FIELDS = [
  "title", "percent", "level", "chargeState", "stored", "timeState", "time", "in", "out", "net", "netState", "span",
  "chart", "rows", "strip",
];
for (const field of POWER_FIELDS) {
  // No mark of NEEDS: charge.js keeps its keys and its history while the window is not shown.
  rules.set(`kfd.power.${field}`, { keys: charge.KEYS, work: () => powerNow()[field] });
}

// The LAND values: one rule per field of what touchdown.update() hands back. level, bars, scope and keys are for its
// pictures, the rest are the numbers and words around them.
const landRuleKeys = [...new Set([
  ...touchdown.KEYS, ...stageRuleKeys, PROPELLANTS_KEY, ...TANKS.flatMap((tank) => [`kfdp.res.${tank}.amount`, `kfdp.res.${tank}.max`]),
])];
const LAND_FIELDS = ["title", "cue", "cueWord", "hover", "thrGo", "fuel", "fuelNeeds", "level", "bars", "scope", "keys"];
for (const field of LAND_FIELDS) {
  rules.set(`kfd.land.${field}`, { keys: landRuleKeys, work: () => landNow()[field], stage: true, land: true });
}

// The XFER values share one key list: transfer.js reads the bodies and the delta-v, orbitNow() the vessel. v.obtSpeed is
// not in it, as for RNDZ: there is no trip from a hyperbola.
const xferRuleKeys = [...new Set([
  ...transfer.KEYS, SITUATION_KEY, STAGE_KEY, STAGE_COUNT_KEY, "o.PeR", "o.PeA", "o.ApR", "o.eccentricity", "o.trueAnomaly",
  "o.period",
])];
// One rule per field of what transfer.update() hands back. page, reach, calendar and trip are for its pictures, the rest
// are the numbers and words around them.
const XFER_FIELDS = [
  "title", "alt", "onBoard", "page", "reach", "calendar", "trip", "to", "windowState", "phaseNow", "phaseNeed", "ejectAngle",
  "ejectText", "windowIn", "ejectDv", "flight", "planeState", "planeText",
];
for (const field of XFER_FIELDS) {
  rules.set(`kfd.xfer.${field}`, { keys: xferRuleKeys, work: () => xferNow()[field], xfer: true });
}
// And one per cell of a row of its two lists: m/s and s, with leftState normal, caution or warning.
for (let row = 0; row < transfer.ROOM.reach; row += 1) {
  for (const cell of ["orbit", "land", "back", "left", "leftState"]) {
    rules.set(`kfd.xfer.reach${row + 1}.${cell}`, { keys: xferRuleKeys, work: () => xferNow().reach.rows[row]?.[cell], xfer: true });
  }
}
for (let row = 0; row < transfer.ROOM.windows; row += 1) {
  for (const cell of ["windowIn", "flight", "left", "leftState"]) {
    rules.set(`kfd.xfer.window${row + 1}.${cell}`, { keys: xferRuleKeys, work: () => xferNow().calendar.rows[row]?.[cell], xfer: true });
  }
}
// And one per number of the scale of REACH, m/s.
for (let tick = 0; tick <= transfer.SCALE_PARTS; tick += 1) {
  rules.set(`kfd.xfer.tick${tick + 1}`, { keys: xferRuleKeys, work: () => xferNow().reach.ticks[tick], xfer: true });
}

// One rule per field of what reentry.update() hands back. slice and keys are for its pictures, the rest are the numbers
// and words around them.
const ENTRY_FIELDS = [
  "title", "body", "tag", "air", "drogue", "main", "warn", "alt", "dv", "part", "skin", "limit", "come", "comeState", "soFar",
  "shield", "ablator", "hint", "slice", "keys",
];
for (const field of ENTRY_FIELDS) {
  rules.set(`kfd.entry.${field}`, { keys: reentry.KEYS, work: () => entryNow()[field], entry: true });
}

// One rule per field of what staging.update() hands back. bar is for its picture, the rest are the numbers, the words and
// the lamps of the table.
const STAGING_FIELDS = [
  "lit", "nowLook", "nowDv", "nowTwr", "nowBurn", "nowM0", "some", "press", "ignite", "separate", "fairing", "chutes", "clamps",
  "locked", "falls", "after", "afterLook", "afterTag", "afterDv", "afterTwr", "afterTwrState", "afterBurn", "afterM0", "total",
  "totalState", "bar",
];
// The situation says whether the vessel stands on the ground, for the caution on the TWR it would lift off with.
const STAGING_KEYS = [...staging.KEYS, SITUATION_KEY];
for (const field of STAGING_FIELDS) {
  rules.set(`kfd.stage.${field}`, { keys: STAGING_KEYS, work: () => stagingNow()[field] });
}

// One rule per field of what report.update() hands back: the words and numbers of the window, and what its pictures are
// drawn from.
const STATUS_FIELDS = [
  "ut", "name", "type", "parts", "control", "source", "signal", "signalState", "saved", "log", "path", "sas", "crew",
  "broken", "crewCount", "seats", "alarms", "near", "nearM1", "nearM2", "career", "funds", "reputation", "keys",
  "trim", "fine",
];
for (const field of STATUS_FIELDS) {
  rules.set(`kfd.status.${field}`, { keys: report.KEYS, work: () => statusNow()[field], status: true });
}

// One rule per field of what tracking.update() hands back: the numbers and words of the two rows, the ranges on the map,
// and what the map and the keys are drawn from. The model needs the number of the body, for the keys that are asked once per body.
const TRACK_FIELDS = [
  "lat", "latUnit", "lon", "lonUnit", "map", "keys", "light", "lightIn", "row", "nodeIn", "impactIn", "impactLat",
  "impactLatUnit", "impactLon", "impactLonUnit", "shift", "shiftWay", "peLat", "peLatUnit", "peLon", "peLonUnit", "peBiome",
  "peIn", "near1", "near2", "near3", "near4", "edge1", "edge2", "edge3", "edge4", "edge5", "caIn", "caSep", "targetName",
  "targetRange", "relInc", "ahead", "passIn", "passOff", "pickName", "pickRange", "pickInc", "pickDv", "pickBiome", "seen1In",
  "seen1Off", "seen2In", "seen2Off", "seen3In", "seen3Off", "pointLat", "pointLatUnit", "pointLon", "pointLonUnit", "pointBiome",
  "planeIn", "planeTurn", "heading", "overIn", "overOff", "wayBearing", "wayDist",
];
for (const field of TRACK_FIELDS) {
  rules.set(`kfd.track.${field}`, { keys: tracking.KEYS, work: () => trackNow()[field], body: true, track: true });
}

// One rule per field of what science.update() hands back: the bar's state line, the page, whether the game has science,
// what the header, the two tables and the line of the sending are drawn from, and the signal.
const SCI_FIELDS = ["title", "page", "science", "head", "here", "foot", "list", "sending", "share", "signal", "signalState"];
for (const field of SCI_FIELDS) {
  rules.set(`kfd.sci.${field}`, { keys: science.KEYS, work: () => sciNow()[field], sci: true });
}

// One rule per field of what settings.update() hands back: the theme, Dim, Pixel shift, the question of the reset, whether
// there is a flight, the stops with their minutes, the layouts, how the screen starts, the screen, No signal, no data, and
// the start values.
const SETUP_FIELDS = [
  "mode", "sight", "dim", "pixelShift", "asking", "flight", ...settings.STOPS, "minutes", "layouts", "start", "screen",
  "canSave", "signal",
  ...Object.keys(settings.START_VALUES),
];
for (const field of SETUP_FIELDS) {
  rules.set(`kfd.setup.${field}`, { keys: settings.KEYS, work: () => setupNow()[field] });
}
// The address for another device and the firewall need no key: address.js asks the game over HTTP.
rules.set("kfd.setup.address", { keys: [], work: address.update });
rules.set("kfd.setup.firewall", { keys: [], work: address.firewall });

// What the status badge of a window says: the number of p.paused, or this word while the vessel has no link home and
// signal.js has the updates cut down. undefined, without an update, is the badge's NO LINK.
const NO_SIGNAL = "nosignal";
rules.set("kfd.link.badge", { keys: [PAUSED_KEY], work: () => (telemetry.isCut() ? NO_SIGNAL : telemetry.read(PAUSED_KEY)) });

// The values the shown windows use: name -> how many windows use it. And what each one was at the last refresh.
const inUse = new Map();
const values = new Map();

export function knows(name) {
  return rules.has(name);
}

/**
 * Marks a value as shown by one more window. Only values in use are worked out.
 * @returns {string[]} the Telemachus keys the rule needs, for binder.js to subscribe to
 */
export function use(name) {
  inUse.set(name, (inUse.get(name) ?? 0) + 1);
  const rule = rules.get(name);
  for (const [mark, need] of Object.entries(NEEDS)) {
    if (rule[mark]) need.on = true;
  }
  return rule.keys;
}

/** The opposite of use(), for a window that left the screen. A value nobody uses is not worked out. */
export function release(name) {
  const count = inUse.get(name) ?? 0;
  if (count > 1) {
    inUse.set(name, count - 1);
    return;
  }
  inUse.delete(name);
  // The old value goes too. After the next use() it must not pass for a fresh one.
  values.delete(name);

  // The last value with a mark gone: what it needed stops.
  for (const [mark, need] of Object.entries(NEEDS)) {
    const wanted = [...inUse.keys()].some((other) => rules.get(other)[mark]);
    if (need.on && !wanted) {
      need.on = false;
      need.stop();
    }
  }
}

/** The value from the last refresh. undefined = no value. */
export function read(name) {
  return values.get(name);
}

/**
 * Works out every value in use again.
 * @returns {Set<string>} the names whose value changed, so binder.js repaints only those pieces
 */
export function refresh() {
  refreshCount += 1;
  if (NEEDS.stage.on) followStage();
  if (NEEDS.body.on) followBody();
  const changed = new Set();
  for (const name of inUse.keys()) {
    const value = rules.get(name).work();
    if (value !== values.get(name)) {
      values.set(name, value);
      changed.add(name);
    }
  }
  return changed;
}
