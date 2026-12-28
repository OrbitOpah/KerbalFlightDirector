// The FLIGHT window's brain: the vessel's attitude, where the markers point, which one is aimed at, and the clicks
// that change it. No drawing: attitude.js draws from what update() hands out. computed.js calls update() once per refresh.
// Needs the plugin key kfdp.aim.dirs: without it there is an attitude and no markers.

import * as telemetry from "./telemetry.js";
import * as storage from "./storage.js";
import { PAUSED_KEY, SAS_HOLD_MS, SAS_MODE_KEY, SAS_ON_KEY, STABILITY, UT_KEY } from "./constants.js";
import { DEG, angleBetween, axes, enu, mul } from "./maths.js";

const HEADING_KEY = "n.heading2";
const PITCH_KEY = "n.pitch2";
const ROLL_KEY = "n.roll2";
// Plus n.roll2 is right side up (read in the Telemachus source), and axes() counts roll the other way.
// With -1 the ball rolls the way the navball does (seen in the game).
const ROLL_SIGN = -1;

// Body rates in rad/s as [key, sign]: plus is pitch up, yaw right, roll right. x = pitch, y = roll, z = yaw (seen in the game).
// UNVERIFIED: the three signs. They rest on Unity's left-handed turns about the vessel's axes: x right, y nose, z belly.
const RATE_KEYS = {
  pitch: ["v.angularVelocityx", -1],
  yaw: ["v.angularVelocityz", -1],
  roll: ["v.angularVelocityy", -1],
};

// One text from the plugin, 11 fields with commas: heading,pitch for prograde, normal, radial out, target and node,
// then the seconds to the node. An empty field = no such marker now.
const AIM_KEY = "kfdp.aim.dirs";

/** Every Telemachus key the window reads. computed.js subscribes to them while the window is shown. */
export const KEYS = [
  HEADING_KEY, PITCH_KEY, ROLL_KEY, AIM_KEY, SAS_ON_KEY, SAS_MODE_KEY, PAUSED_KEY, UT_KEY,
  ...Object.values(RATE_KEYS).map(([key]) => key),
];

// Button name -> where its direction sits in the plugin's text, whether it is the opposite of that one, and the game's SAS mode.
// The game has RadialIn and RadialOut backwards (seen in the game): RadialIn sends the nose away from the body. Not a typo here.
const MARKERS = {
  "PRO": { at: 0, flip: false, sas: "Prograde" },
  "RET": { at: 0, flip: true, sas: "Retrograde" },
  "NRM": { at: 2, flip: false, sas: "Normal" },
  "ANR": { at: 2, flip: true, sas: "Antinormal" },
  "RAD+": { at: 4, flip: false, sas: "RadialIn" },
  "RAD-": { at: 4, flip: true, sas: "RadialOut" },
  "TGT": { at: 6, flip: false, sas: "Target" },
  "ATG": { at: 6, flip: true, sas: "AntiTarget" },
  "NODE": { at: 8, flip: false, sas: "Maneuver" },
};
// The game's mode name -> the word on the SAS tag, which is the button's name.
const SAS_WORD = { [STABILITY]: "STAB" };
for (const [name, marker] of Object.entries(MARKERS)) SAS_WORD[marker.sas] = name;

// Slew guess: under 1 degree off counts as there. A closing speed under 0.2 deg/s is no turn, so no guess.
const SLEW_DONE_DEG = 1;
const SLEW_MIN_RATE = 0.2;

// The lit aim button, or null. And what a click does: "guide" = aim this window only, "sas" = set the game's SAS too.
let lit = null;
let mode = "guide";
let holdUntil = 0;
// For the slew guess: the last off angle, when, and the closing speed smoothed over about half a second.
let closing = null;
// What update() made last. null while the window is not shown.
let latest = null;

// Which turns the window shows the other way round. Display only: the game and its keys never hear of it.
// All off at the first start: the ball then turns the way the game's navball does.
const invert = { pitch: false, yaw: false, roll: false };
// Kept in the browser, so a refresh or a new tab starts where the buttons were left.
const INVERT_STORE = "kfd.flight.invert";
const keptInvert = storage.read("kept", INVERT_STORE) ?? {};
for (const axis of Object.keys(invert)) {
  if (typeof keptInvert[axis] === "boolean") invert[axis] = keptInvert[axis];
}

/** -1 for a turn that is shown the other way round, else 1. */
function way(axis) {
  return invert[axis] ? -1 : 1;
}

/**
 * A direction as the window shows it: east and west swapped for yaw, up and down for pitch.
 * Vessel and markers go through the same swap: swap only one of the two and the scope sends the pilot the wrong way.
 */
function shown(dir) {
  return [way("yaw") * dir[0], dir[1], way("pitch") * dir[2]];
}

/** The plugin's text as directions per button name, and the seconds to the node. A missing marker has no entry. */
function readAim() {
  const text = telemetry.read(AIM_KEY);
  const fields = typeof text === "string" ? text.split(",") : [];
  const field = (i) => (fields[i] === undefined || fields[i] === "" ? undefined : Number(fields[i]));
  const dirs = {};
  for (const [name, marker] of Object.entries(MARKERS)) {
    const heading = field(marker.at);
    const pitch = field(marker.at + 1);
    if (!Number.isFinite(heading) || !Number.isFinite(pitch)) continue;
    const dir = shown(enu(heading, pitch));
    dirs[name] = marker.flip ? mul(dir, -1) : dir;
  }
  const nodeIn = field(10);
  return { dirs, nodeIn: Number.isFinite(nodeIn) ? nodeIn : undefined };
}

/** The node clock: T-02:14 before the node, T+ after it, hours in front when there are any. */
function nodeText(seconds) {
  if (seconds === undefined) return undefined;
  const whole = Math.floor(Math.abs(seconds));
  const hours = Math.floor(whole / 3600);
  const two = (number) => String(number).padStart(2, "0");
  const sign = seconds >= 0 ? "T-" : "T+";
  // Past 99 hours the clock no longer fits its room. Hours alone will do that far out.
  if (hours > 99) return `${sign}${hours}h`;
  const tail = `${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}`;
  return hours > 0 ? `${sign}${hours}:${tail}` : sign + tail;
}

/**
 * A guess at the seconds until the nose is on the lit marker: the angle off over how fast it is closing.
 * No vessel model in this. It knows nothing until the turn is under way, and says so with no value.
 */
function slewGuess(off) {
  // Counted in game seconds, so the guess holds in physics warp.
  const ut = telemetry.number(UT_KEY);
  if (off === undefined || ut === undefined) {
    closing = null;
    return undefined;
  }
  if (closing !== null && ut > closing.ut) {
    const rate = (closing.off - off) / (ut - closing.ut);
    // Half old, half new: about half a second of memory at 10 updates a second.
    closing = { ut, off, rate: closing.rate === undefined ? rate : (closing.rate + rate) / 2 };
  } else if (closing === null || ut < closing.ut) {
    // First value, or the clock went back: a quickload.
    closing = { ut, off, rate: undefined };
  }
  if (off < SLEW_DONE_DEG) return 0;
  return closing.rate > SLEW_MIN_RATE ? off / closing.rate : undefined;
}

/** One body rate in deg/s, the way the window shows it. undefined without data. */
function rateOf(axis) {
  const [key, sign] = RATE_KEYS[axis];
  const value = telemetry.number(key);
  return value === undefined ? undefined : (way(axis) * sign * value) / DEG;
}

/**
 * Works out everything the window shows.
 * @returns {object} one field per kfd.att. value. A field without data is undefined.
 */
export function update() {
  const heading = telemetry.number(HEADING_KEY);
  const pitch = telemetry.number(PITCH_KEY);
  const roll = telemetry.number(ROLL_KEY);
  // Reversed turns: the three angles change sign here, the markers in readAim, the rates in rateOf. PITCH and YAW follow the
  // horizon and the compass, not the vessel's own axes: rolled 90 degrees the pitch key moves the heading, and YAW reverses it.
  const body = heading === undefined || pitch === undefined || roll === undefined
    ? null
    : axes(way("yaw") * heading, way("pitch") * pitch, way("roll") * ROLL_SIGN * roll);
  const aim = readAim();

  const antenna = telemetry.read(PAUSED_KEY) === 0;
  const sasOn = antenna ? telemetry.read(SAS_ON_KEY) : undefined;
  const sasMode = antenna ? telemetry.read(SAS_MODE_KEY) : undefined;

  // SAS use: the lit button is what the game holds. Stability assist and SAS off light none.
  if (mode === "sas" && performance.now() >= holdUntil) {
    lit = sasOn === true && sasMode !== STABILITY ? SAS_WORD[sasMode] ?? null : null;
  }
  // Guide use: a marker that went away takes its light with it. The node was burnt, the target dropped.
  if (mode === "guide" && lit !== null && aim.dirs[lit] === undefined) lit = null;

  const target = lit === null ? undefined : aim.dirs[lit];
  const off = body === null || target === undefined ? undefined : angleBetween(body[1], target) / DEG;
  if (target === undefined) closing = null;

  const rates = { roll: rateOf("roll"), pitch: rateOf("pitch"), yaw: rateOf("yaw") };

  latest = {
    // A new object at every refresh, so the plots repaint at every update. They skip the work themselves when nothing moved.
    // ways: 1 or -1 per turn, -1 = shown the other way round.
    view: { body, dirs: aim.dirs, lit, mode, target, rates, sasOn, ways: { pitch: way("pitch"), yaw: way("yaw"), roll: way("roll") } },
    // One decimal and the degree sign, as text: the piece shows it as it comes.
    off: off === undefined ? undefined : `${off.toFixed(1)}°`,
    slew: slewGuess(off),
    node: nodeText(aim.nodeIn),
    ratePitch: rates.pitch,
    rateYaw: rates.yaw,
    rateRoll: rates.roll,
    // The tag has a look of its own for OFF. This is the word for the lit look.
    sas: sasOn === true ? SAS_WORD[sasMode] ?? String(sasMode).slice(0, 4).toUpperCase() : undefined,
    sasOn: sasOn === true ? "on" : sasOn === false ? "off" : undefined,
  };
  return latest;
}

/** The window left the screen. Nothing may pass for fresh at the next show. */
export function sleep() {
  closing = null;
  latest = null;
}

/** True when a button has nothing to aim at: no target, no node, no plugin, or the window is not shown. */
function gone(name) {
  return latest === null || latest.view.dirs[name] === undefined;
}

/** How an aim button shows: "on" when lit, "off", or "gone" with nothing to aim at. */
export function markerState(name) {
  if (gone(name)) return "gone";
  return name === lit ? "on" : "off";
}

/** True for the use a click has now: "guide" or "sas". */
export function useIs(use) {
  return use === mode;
}

/** True for a turn that is shown the other way round: "pitch", "yaw" or "roll". */
export function isFlipped(axis) {
  return invert[axis];
}

/** A click on an invert button: shows one turn the other way round, and keeps that for the next page load. */
export function flipTurn(axis) {
  invert[axis] = !invert[axis];
  // Refused (no storage): the setting holds until the next refresh.
  storage.write("kept", INVERT_STORE, invert);
}

/** A click on the switch: what an aim button does from now on, "guide" or "sas". */
export function setUse(use) {
  mode = use;
  // Straight to what the game holds, no waiting out an old click.
  holdUntil = 0;
}

/**
 * A click on an aim button: lights it, or puts it out when it was lit. In SAS use the game's SAS is set too.
 * @returns {boolean} false when the button has nothing to aim at: nothing changed
 */
export function aimAt(name) {
  if (gone(name)) return false;
  const out = lit === name;

  if (mode === "sas") {
    const commands = [];
    // A mode set while SAS is off does nothing, so SAS is switched on first.
    if (latest.view.sasOn !== true) commands.push("f.sas[true]");
    commands.push(`f.setSASMode[${out ? STABILITY : MARKERS[name].sas}]`);
    // Both actions go in one message. Seen in the game: SAS comes on and takes the mode.
    telemetry.run(commands);
    // Lit at once, and held until the game had time to answer. A mode the pilot cannot hold drops out again after that.
    holdUntil = performance.now() + SAS_HOLD_MS;
  }
  lit = out ? null : name;
  return true;
}
