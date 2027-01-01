// The model of the STATUS window: reads the plugin's pack kfdp.status and a few keys of Telemachus, asks for the texts of
// the event log and of the lists whenever their number is new, and says what the window shows. It keeps where the log,
// the crew and the broken parts are scrolled to. Needs the plugin's keys kfdp.status, kfdp.status.log and kfdp.status.lists.

import * as telemetry from "./telemetry.js";
import { IDLE, PAUSED_KEY, UT_KEY, VESSEL_NAME_KEY } from "./constants.js";
import { briefSpanText, dateText } from "./clock.js";
import { clamp } from "./maths.js";
import { loadedSince, sameLine, viewOf } from "./logbook.js";
import { longText } from "./longtext.js";
import { statusLists, statusLog, statusNearest } from "./packs.js";
import { keyWords, lastTop, nextAlarms, pathOf, signalPercent, signalState, windowOf } from "./roster.js";

// The pack kfdp.status by its fields (packs.js). What each one means: at ReadStatus and NearbyText in
// plugin/KfdFlight.Status.cs.
const PARTS_KEY = "kfdp.status.parts";
// The game time of the newest save in the event log, in whole s.
const SAVED_KEY = "kfdp.status.saved";
// The number the event log has now. The log itself is the text of LOG_KEY, with its number at its head: it is long, so
// it is asked for only while the two numbers differ.
const LOG_ID_KEY = "kfdp.status.logId";
const LOG_KEY = "kfdp.status.log";
// The same for the lists: the path home, the SAS modes, the crew, the broken parts and what the keys fire.
const LISTS_ID_KEY = "kfdp.status.listsId";
const LISTS_KEY = "kfdp.status.lists";
// How many vessels are nearby, and the nearest of them as name:m.
const NEAR_KEY = "kfdp.status.near";
const NEAREST_KEY = "kfdp.status.nearest";
// The game's word for the kind of vessel: Ship, Probe, Lander.
const TYPE_KEY = "v.vesselType";
// Who controls the vessel and how far: Kerbal or Probe with None, Partial or Full behind it, or None alone.
// comm.controlState calls "Probe" full control, which is a probe without control (read in Telemachus and the game's DLL).
const CONTROL_KEY = "comm.controlStateName";
// true while the vessel has a link, false without one.
const CONNECTED_KEY = "comm.connected";
// 0 to 1.
const SIGNAL_KEY = "comm.signalStrength";
// The kerbals aboard, and the seats of the vessel. The seats are added up over every part at each ask (read in the
// game's DLL, Vessel.GetCrewCapacity).
const CREW_COUNT_KEY = "v.crewCount";
const SEATS_KEY = "v.crewCapacity";
// Every alarm of the game's alarm clock, of any vessel: a list of { title, ut }, ut = the game time it goes off at, s.
const ALARMS_KEY = "alarm.list";
// The game's mode. Funds and reputation mean something in a career only: the funds read 0 in any other game.
const MODE_KEY = "career.mode";
const CAREER = "CAREER";
const FUNDS_KEY = "career.funds";
const REPUTATION_KEY = "career.reputation";
// The trim of the flown vessel, -1 to 1 each. Trimmed back by hand it seldom ends on exactly 0, as Alt+X sets it.
const TRIM_KEYS = ["f.pitchTrim", "f.yawTrim", "f.rollTrim"];
// true while the game's fine controls are on. Behind the antenna gate, as the three of the trim are.
const FINE_KEY = "v.precisionControlValue";

/** Every key the window reads all the time. computed.js subscribes to them while the window is shown. */
export const KEYS = [
  UT_KEY, VESSEL_NAME_KEY, TYPE_KEY, CONTROL_KEY, CONNECTED_KEY, SIGNAL_KEY, PARTS_KEY, SAVED_KEY, LOG_ID_KEY,
  LISTS_ID_KEY, NEAR_KEY, NEAREST_KEY, CREW_COUNT_KEY, SEATS_KEY, ALARMS_KEY, MODE_KEY, FUNDS_KEY, REPUTATION_KEY,
  ...TRIM_KEYS, FINE_KEY, PAUSED_KEY,
];

// The rows the drawing has for the log, for the crew, for the alarms, for the broken parts and for the vessels nearby.
const ROWS = 16;
const CREW_ROWS = 3;
const ALARM_ROWS = 3;
const BROKEN_ROWS = 2;
const NEAR_ROWS = 2;

// The lines of the log, the newest first. null = none read.
let lines = null;
// The line in the top row of the log. 0 = the newest.
let first = 0;
// What the lists hold: statusLists() of packs.js. null = none read. listsCount goes up with every one that is read.
let lists = null;
let listsCount = 0;
// What the lists say of the path, the SAS modes and the keys: made once per read. undefined = none read.
let path;
let sas;
let keys;
// The kerbal and the broken part in the top row of their lists.
let crewFirst = 0;
let brokenFirst = 0;
// The vessel the log was last shown for, by its name.
let vessel;
// What the last update handed out as the log, and what it was made for.
let shown = IDLE;
let shownFor = "";

/** The highest line the top row can hold: the oldest line then stands in the bottom row. */
function lastFirst() {
  return Math.max(0, (lines?.length ?? 0) - ROWS);
}

/**
 * Takes a log that was read. At the top the view follows the newest line. Scrolled down it stays on the line it shows,
 * and goes back to the top when that line is gone or the game was loaded.
 */
function takeLines(next) {
  const held = lines !== null && first > 0 && !loadedSince(lines, next) ? next.findIndex((line) => sameLine(line, lines[first])) : -1;
  lines = next;
  first = clamp(held, 0, lastFirst());
}

const logText = longText(LOG_KEY, statusLog, (read) => {
  if (read === null) lines = null;
  else takeLines(read.lines);
});

const listsText = longText(LISTS_KEY, statusLists, (read) => {
  lists = read;
  listsCount += 1;
  path = read === null ? undefined : pathOf(read);
  sas = read?.sas;
  keys = read === null ? undefined : keyWords(read.keys);
  // A list that got shorter is scrolled no further than its end.
  crewFirst = Math.min(crewFirst, lastTop(read?.crew.length ?? 0, CREW_ROWS));
  brokenFirst = Math.min(brokenFirst, lastTop(read?.broken.length ?? 0, BROKEN_ROWS));
});

/** Hands out the object it made last for as long as it is asked for the same thing, so nothing is repainted. */
function keeper() {
  let made;
  let madeFor;
  return (forWhat, make) => {
    if (forWhat !== madeFor) {
      made = make();
      madeFor = forWhat;
    }
    return made;
  };
}

const keptCrew = keeper();
const keptBroken = keeper();
const keptAlarms = keeper();
const keptNear = keeper();

/** The control level by the game's rule: full and partial are flags of the state, every other state is no control. */
function controlOf(state) {
  if (typeof state !== "string") return undefined;
  if (state.includes("Full")) return "full";
  return state.includes("Partial") ? "partial" : "none";
}

/**
 * What stands behind the level: who controls the vessel, or that it has no signal when that leaves it without control.
 * @param {boolean} commOn  the game runs CommNet. Without it no vessel has a link, and none needs one
 */
function sourceOf(state, level, connected, commOn) {
  if (level === undefined) return undefined;
  if (level === "none" && connected === false && commOn) return "no signal";
  if (state.startsWith("Kerbal")) return "Crew";
  return state.startsWith("Probe") ? "Probe" : "";
}

/** The state of a lamp: "on", "off", or undefined for no data. */
function lampOf(set) {
  if (typeof set !== "boolean") return undefined;
  return set ? "on" : "off";
}

/** Whether any of the three trims is set. undefined = no data. */
function trimIsSet() {
  const trims = TRIM_KEYS.map((key) => telemetry.number(key));
  return trims.includes(undefined) ? undefined : trims.some((trim) => trim !== 0);
}

/**
 * The log as the window shows it now: one object for as long as nothing of it changes, so nothing is repainted.
 * @param {number|undefined} now  the game time in s
 */
function logNow(now) {
  if (lines === null) {
    shownFor = "";
    return IDLE;
  }
  // How long ago a line was changes with the whole second.
  const madeFor = `${logText.id()} ${first} ${now === undefined ? "" : Math.floor(now)}`;
  if (madeFor !== shownFor) {
    shown = { live: true, ...viewOf(lines, first, ROWS, now) };
    shownFor = madeFor;
  }
  return shown;
}

/**
 * Whether the game runs CommNet, as far as it is known. The lists say so. While the pack names lists that are not read
 * yet it counts as off: with CommNet switched off the game reports no link and a signal of 0 (read in the game's DLL).
 */
function commIsOn(listsId) {
  if (lists !== null) return lists.comm;
  return listsId === undefined && telemetry.number(PARTS_KEY) !== undefined;
}

/** The crew and the broken parts as their lists show them now, each scrolled to its top row. */
function scrolledNow() {
  if (lists === null) return { crew: IDLE, broken: IDLE };
  return {
    crew: keptCrew(`${listsCount} ${crewFirst}`, () => ({ live: true, ...windowOf(lists.crew, crewFirst, CREW_ROWS) })),
    broken: keptBroken(`${listsCount} ${brokenFirst}`, () => ({
      live: true,
      count: lists.broken.length,
      ...windowOf(lists.broken, brokenFirst, BROKEN_ROWS),
    })),
  };
}

/** The next alarms of the game's alarm clock, with the time each has left. */
function alarmsNow(now) {
  const all = telemetry.read(ALARMS_KEY);
  if (!Array.isArray(all) || now === undefined) return IDLE;
  const rows = nextAlarms(all, now, ALARM_ROWS);
  return keptAlarms(rows.map((row) => `${row.left} ${row.name}`).join("\n"), () => ({ live: true, rows }));
}

/**
 * The vessels nearby: how many, the names of the nearest and how many more there are than rows.
 * @param {{name: string}[]|undefined} nearest  the nearest first. undefined = no data
 */
function nearNow(nearest) {
  const count = telemetry.number(NEAR_KEY);
  if (count === undefined || nearest === undefined) return IDLE;
  const names = nearest.slice(0, NEAR_ROWS).map((vessel) => vessel.name);
  return keptNear(`${count} ${names.join("\n")}`, () => ({ live: true, count, names, more: Math.max(0, count - NEAR_ROWS) }));
}

/**
 * Works out everything the STATUS window shows. computed.js calls it once per refresh.
 * @returns {object} one field per kfd.status. value. log, path, sas, crew, alarms, broken, near and keys are for the
 *   pictures, the rest are words and numbers. nearM1, nearM2: how far the two nearest vessels are, m. career: true in a
 *   game with funds and reputation. trim, fine: "on" or "off". A field that is undefined = no data
 */
export function update() {
  const clock = telemetry.number(UT_KEY);
  // The game's clock never reads under 0: such a number is no data.
  const now = clock >= 0 ? clock : undefined;
  const name = telemetry.read(VESSEL_NAME_KEY);
  const type = telemetry.read(TYPE_KEY);
  const state = telemetry.read(CONTROL_KEY);
  const strength = telemetry.number(SIGNAL_KEY);
  const saved = telemetry.number(SAVED_KEY);

  // Another vessel has another log and other lists: each goes back to its top row.
  if (name !== vessel) {
    vessel = name;
    first = 0;
    crewFirst = 0;
    brokenFirst = 0;
  }
  logText.follow(telemetry.number(LOG_ID_KEY));
  const listsId = telemetry.number(LISTS_ID_KEY);
  listsText.follow(listsId);

  const commOn = commIsOn(listsId);
  const control = controlOf(state);
  const signal = signalPercent(strength, commOn);
  const nearestText = telemetry.read(NEAREST_KEY);
  const nearest = typeof nearestText === "string" ? statusNearest(nearestText) : undefined;
  const career = telemetry.read(MODE_KEY) === CAREER;
  const antenna = telemetry.read(PAUSED_KEY) === 0;
  return {
    ut: now === undefined ? undefined : dateText(now),
    name: typeof name === "string" ? name : undefined,
    type: typeof type === "string" ? type : undefined,
    parts: telemetry.number(PARTS_KEY),
    control,
    source: sourceOf(state, control, telemetry.read(CONNECTED_KEY), commOn),
    signal,
    signalState: signalState(signal),
    saved: now === undefined || saved === undefined ? undefined : briefSpanText(now - saved),
    log: logNow(now),
    path,
    sas,
    ...scrolledNow(),
    crewCount: telemetry.number(CREW_COUNT_KEY),
    seats: telemetry.number(SEATS_KEY),
    alarms: alarmsNow(now),
    near: nearNow(nearest),
    nearM1: nearest?.[0]?.m,
    nearM2: nearest?.[1]?.m,
    career,
    funds: career ? telemetry.number(FUNDS_KEY) : undefined,
    reputation: career ? telemetry.number(REPUTATION_KEY) : undefined,
    keys,
    trim: antenna ? lampOf(trimIsSet()) : undefined,
    fine: antenna ? lampOf(telemetry.read(FINE_KEY)) : undefined,
  };
}

/** Puts a line of the log in its top row, or the nearest the log can show there. Returns true when the log moved. */
function moveTo(line) {
  const to = clamp(Math.round(line), 0, lastFirst());
  if (to === first) return false;
  first = to;
  return true;
}

/**
 * Scrolls the log by whole lines.
 * @param {number} by  more than 0 = towards older lines
 * @returns {boolean} true when the log moved
 */
export function scrollBy(by) {
  return moveTo(first + by);
}

/**
 * Scrolls the log to a share of its way.
 * @param {number} share  0 = the newest line in the top row, 1 = the oldest line in the bottom row
 * @returns {boolean} true when the log moved
 */
export function scrollTo(share) {
  return moveTo(share * lastFirst());
}

/** Moves the top row of a list by whole rows, as far as the list goes. Returns the row it then holds. */
function stepped(from, by, count, rows) {
  return clamp(from + by, 0, lastTop(count, rows));
}

/**
 * Scrolls the crew by whole kerbals.
 * @param {number} by  more than 0 = down the list
 * @returns {boolean} true when the list moved
 */
export function scrollCrewBy(by) {
  const to = stepped(crewFirst, by, lists?.crew.length ?? 0, CREW_ROWS);
  const moved = to !== crewFirst;
  crewFirst = to;
  return moved;
}

/**
 * Scrolls the crew to a share of its way.
 * @param {number} share  0 = the first kerbal in the top row, 1 = the last one in the bottom row
 * @returns {boolean} true when the list moved
 */
export function scrollCrewTo(share) {
  const to = Math.round(clamp(share, 0, 1) * lastTop(lists?.crew.length ?? 0, CREW_ROWS));
  return scrollCrewBy(to - crewFirst);
}

/**
 * Scrolls the broken parts by whole parts.
 * @param {number} by  more than 0 = down the list
 * @returns {boolean} true when the list moved
 */
export function scrollBrokenBy(by) {
  const to = stepped(brokenFirst, by, lists?.broken.length ?? 0, BROKEN_ROWS);
  const moved = to !== brokenFirst;
  brokenFirst = to;
  return moved;
}

/** Called when the window leaves the screen: gives the keys of the long texts back and forgets what was read and scrolled. */
export function sleep() {
  logText.sleep();
  listsText.sleep();
  lists = null;
  path = undefined;
  sas = undefined;
  keys = undefined;
  crewFirst = 0;
  brokenFirst = 0;
  lines = null;
  first = 0;
  vessel = undefined;
  shown = IDLE;
  shownFor = "";
}
