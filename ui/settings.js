// The model of SETUP. What the browser keeps: the theme, Dim, Pixel shift, the eight layouts, how the screen starts, the
// screen as it was left, the values the windows start with and No signal, no data. What the plugin keeps and sends in its pack
// kfdp.setup: the five stops of the time warp with the minutes before a burn. And the question of RESET SETTINGS.

import * as telemetry from "./telemetry.js";
import * as storage from "./storage.js";
import * as monitor from "./monitor.js";
import * as signal from "./signal.js";
import * as theme from "./theme.js";
import { SPAN_LEAST_MIN, SPAN_MOST_MIN } from "./constants.js";
import { clamp } from "./maths.js";

// The one entry the settings are kept under.
const STORE = "kfd.settings";
// Kept with the settings. An entry with another number has fields that mean something else: it is not read.
const STORE_VERSION = 1;

// Dim, percent of the brightness as drawn: its two ends and one step.
export const DIM_LEAST = 20;
export const DIM_MOST = 100;
const DIM_STEP = 5;

// The most characters of the name of a layout.
export const NAME_MOST = 16;

// How the screen starts: this word for "as it was left", or the number of a place, counted from 1.
export const START_LEFT = "left";

// The entry of the screen as it was left: per slot the name of a window, or null. Kept twice: "session" is this browser
// window's own, for a reload, and "kept" is that of the window that changed last, for a window that is opened new.
const SCREEN_STORE = "kfd.screen";

// The places a layout is saved in, as they are before the player saves one: four sets, each window by its name in the
// drawing, and four empty places.
const FIRST_LAYOUTS = [
  { name: "LAUNCH", slots: { tl: "ascent", tr: "ctrl", bl: "stage", br: "prop" } },
  { name: "ORBIT", slots: { tl: "orbit", tr: "node", bl: "xfer", br: "power" } },
  { name: "RENDEZVOUS", slots: { tl: "rndz", tr: "dock", bl: "node", br: "ctrl" } },
  { name: "LANDING", slots: { tl: "land", tr: "ctrl", bl: "entry", br: "prop" } },
  null, null, null, null,
];

// The values a window has after the page loads, each by the name it is kept under. A number: what it is at first, and the
// ends a typed one is held to. A choice: what it is at first, and what can be picked.
export const START_VALUES = {
  // km. ASCENT's target orbit at Kerbin and at the Mun. The least is the lowest orbit the window takes there: in a flight
  // lowestTarget() of guidance.js gives the same, and flight.js holds a target to it.
  ascentKerbin: { first: 71, least: 71, most: 9999 },
  ascentMun: { first: 8, least: 8, most: 9999 },
  // min of game time. POWER's span.
  powerSpan: { first: 30, least: SPAN_LEAST_MIN, most: SPAN_MOST_MIN },
  // km over the ground. The height of NODE's Make node: what its field of four digits takes.
  nodeHeight: { first: 100, least: 0, most: 9999 },
  // m/s on NODE's handles, s on a node's time: the four presets of the window.
  nodeStep: { first: 10, picks: [0.1, 1, 10, 100] },
  // LAND's scope: AUTO picks its range, or it stays at the range touchdown.js starts on, which SETUP's key names: 150 m.
  landRange: { first: "auto", picks: ["auto", "fixed"] },
  // The page XFER opens on, and whether a trip is one way or there and back.
  xferPage: { first: "reach", picks: ["reach", "windows"] },
  xferTrip: { first: "one", picks: ["one", "round"] },
};
const START_NAMES = Object.keys(START_VALUES);

/** What stands there before the player changes anything, and after RESET SETTINGS. A copy of its own each time: it is written into. */
function first() {
  const layouts = FIRST_LAYOUTS.map((place) => place && { name: place.name, slots: { ...place.slots } });
  const now = {
    mode: theme.MODES[0], sight: theme.NO_SIGHT, dim: DIM_MOST, pixelShift: false, layouts, start: START_LEFT,
    signal: signal.OFF,
  };
  for (const name of START_NAMES) now[name] = START_VALUES[name].first;
  return now;
}

// The stops of the time warp, each by the word the plugin's action takes for it: Stop in plugin/KfdKeys.cs.
export const STOPS = ["battery", "soi", "burn", "target", "alarm"];
const STOP_ACTION = "kfdp.setup.stop";
// ms. A click on a stop shows at once and holds this long: the plugin takes an update or two to answer.
export const STOP_HOLD_MS = 500;

// The minutes before a burn its stop ends a warp at: their name out of the plugin's pack, the plugin's action for them, and
// the least and the most it takes, BURN_MINUTES_LEAST and BURN_MINUTES_MOST in plugin/KfdKeys.cs.
const MINUTES_NAME = "kfdp.setup.burnMinutes";
const MINUTES_ACTION = "kfdp.setup.minutes";
const MINUTES_LEAST = 1;
const MINUTES_MOST = 99;

const stopName = (stop) => `kfdp.setup.stop.${stop}`;

/** The names the model reads, all out of the plugin's pack kfdp.setup: binder.js asks for them while SETUP is shown. */
export const KEYS = [...STOPS.map(stopName), MINUTES_NAME];

// What the browser keeps, as first() lists it. layouts: each null or { name, slots: per slot the name of a window, or null },
// and never changed in place: a new list tells the pictures. Read as this file loads: the models of the windows load after it.
let kept = readKept();
// The four slots as they are on the screen now. null until layout.js has named them.
let screen = null;
// stop -> { on, until }: what the last click wants of it, shown until the plugin says the same, or until ms on the page's clock.
const held = new Map();
// { minutes, until }: the same for the number that was typed last. null = nothing is held.
let heldMinutes = null;
// true after the first click on RESET SETTINGS, until the second one or a click anywhere else.
let asking = false;

function store() {
  storage.write("kept", STORE, { version: STORE_VERSION, ...kept });
}

function carryOut() {
  theme.show(kept.mode, kept.sight);
  monitor.dim(kept.dim);
  monitor.shift(kept.pixelShift);
  signal.switchTo(kept.signal);
}

// A place as it was stored. One that cannot be read keeps what it holds at first.
function readPlace(stored, atFirst) {
  if (stored === null) return null;
  const slots = stored?.slots;
  if (typeof stored?.name !== "string" || typeof slots !== "object" || slots === null) return atFirst;
  if (Object.values(slots).some((held) => held !== null && typeof held !== "string")) return atFirst;
  return { name: stored.name.slice(0, NAME_MOST), slots: { ...slots } };
}

// A value at the start as it is kept: a number inside its ends, or the pick that is written as the value is, which a
// key of the drawing names as text. undefined = it cannot be kept.
function startValue(name, value) {
  const { least, most, picks } = START_VALUES[name];
  if (picks !== undefined) return picks.find((pick) => String(pick) === String(value));
  return Number.isFinite(value) ? clamp(Math.round(value), least, most) : undefined;
}

// What the browser keeps. Nothing kept, or nothing that can be read: the first values.
function readKept() {
  const now = first();
  const stored = storage.read("kept", STORE);
  if (stored?.version !== STORE_VERSION) return now;
  // Each field by itself: one that is missing or damaged takes its first value and leaves the others alone.
  if (theme.MODES.includes(stored.mode)) now.mode = stored.mode;
  if (theme.SIGHTS.includes(stored.sight)) now.sight = stored.sight;
  if (Number.isFinite(stored.dim)) now.dim = clamp(Math.round(stored.dim / DIM_STEP) * DIM_STEP, DIM_LEAST, DIM_MOST);
  if (typeof stored.pixelShift === "boolean") now.pixelShift = stored.pixelShift;
  if (Array.isArray(stored.layouts)) now.layouts = now.layouts.map((place, at) => readPlace(stored.layouts[at], place));
  // A place that is empty cannot be started with: the screen then starts as it was left.
  if (Number.isInteger(stored.start) && (now.layouts[stored.start - 1] ?? null) !== null) now.start = stored.start;
  if (signal.MODES.includes(stored.signal)) now.signal = stored.signal;
  for (const name of START_NAMES) now[name] = startValue(name, stored[name]) ?? now[name];
  return now;
}

/** Carries out on the page what the browser keeps: the theme, Dim, Pixel shift and No signal, no data. */
export function start() {
  carryOut();
}

/**
 * The value a window has after the page loads. What SETUP changes later shows in the window at the next load.
 * @param {string} name  a name of START_VALUES
 */
export function atStart(name) {
  return kept[name];
}

/**
 * A value at the start, picked or typed. A number outside its ends takes the nearer one. Nothing happens for a value that
 * is none of its picks, or is not a number.
 * @param {string} name  a name of START_VALUES
 * @param {number|string} value  a pick, also as the text a key names it by, or the number that was typed
 */
export function setStartValue(name, value) {
  const taken = startValue(name, value);
  if (taken === undefined || taken === kept[name]) return;
  kept[name] = taken;
  store();
}

/** Dark Mode or Light Mode: a word in MODES of theme.js. The option for colour-blind eyes stays. */
export function setMode(mode) {
  if (!theme.MODES.includes(mode)) return;
  kept.mode = mode;
  store();
  carryOut();
}

/** The option for colour-blind eyes: a word in SIGHTS of theme.js. */
export function setSight(sight) {
  if (!theme.SIGHTS.includes(sight)) return;
  kept.sight = sight;
  store();
  carryOut();
}

/** No signal, no data: one of the words in MODES of signal.js. */
export function setSignal(mode) {
  if (!signal.MODES.includes(mode)) return;
  kept.signal = mode;
  store();
  carryOut();
}

// The screen as it was left, or undefined: nothing kept there, or nothing that can be read.
function readScreen(where) {
  const slots = storage.read(where, SCREEN_STORE);
  if (typeof slots !== "object" || slots === null) return undefined;
  return Object.values(slots).some((held) => held !== null && typeof held !== "string") ? undefined : slots;
}

/**
 * What the page starts with: per slot the name of a window, or null.
 * @returns {object|undefined} undefined = the screen was never left: the page has a start of its own
 */
export function startScreen() {
  if (kept.start !== START_LEFT) return kept.layouts[kept.start - 1].slots;
  return readScreen("session") ?? readScreen("kept");
}

/** True for a screen without a window: it is no layout, and nothing of it can be saved. */
export function holdsNothing(slots) {
  return Object.values(slots).every((held) => held === null);
}

/**
 * Keeps the screen as it is now, for the next start. layout.js calls it at the start and after every change of a slot.
 * @param {object} slots  per slot the name of a window, of a key without one, or null
 */
export function leaveScreen(slots) {
  const same = screen !== null && Object.keys(slots).every((slot) => slots[slot] === screen[slot]);
  if (same) return;
  screen = { ...slots };
  storage.write("session", SCREEN_STORE, screen);
  storage.write("kept", SCREEN_STORE, screen);
}

/**
 * One step of Dim. At an end it stays there.
 * @param {number} way  -1 darker, 1 brighter
 */
export function stepDim(way) {
  kept.dim = clamp(kept.dim + way * DIM_STEP, DIM_LEAST, DIM_MOST);
  store();
  carryOut();
}

export function setShift(on) {
  kept.pixelShift = on;
  store();
  carryOut();
}

/** The places of the layouts in their order: each null for an empty one, or { name, slots }. */
export function layouts() {
  return kept.layouts;
}

// The name a place takes: what was typed, or LAYOUT and the number of the place for nothing.
function nameFor(at, typed) {
  return typed.trim() || `LAYOUT ${at + 1}`;
}

/**
 * Saves a layout in a place, over what was there.
 * @param {number} at  the place, counted from 0
 * @param {string} typed  its name as it was typed
 * @param {object} slots  per slot the name of a window, or null
 * @returns {string|null} the name it was saved under. null = a screen without a window: nothing is saved
 */
export function saveLayout(at, typed, slots) {
  if (holdsNothing(slots)) return null;
  const name = nameFor(at, typed);
  kept.layouts = kept.layouts.map((held, place) => (place === at ? { name, slots: { ...slots } } : held));
  store();
  return name;
}

/** Gives a saved layout another name and leaves its windows. Nothing happens in an empty place. */
export function renameLayout(at, typed) {
  const name = nameFor(at, typed);
  if (kept.layouts[at] === null || kept.layouts[at].name === name) return;
  kept.layouts = kept.layouts.map((held, place) => (place === at ? { ...held, name } : held));
  store();
}

/**
 * How the screen starts from now on. Nothing happens for an empty place.
 * @param {string|number} to  START_LEFT, or the number of a place, counted from 1
 */
export function setStart(to) {
  if (to !== START_LEFT && kept.layouts[to - 1] === null) return;
  kept.start = to;
  store();
}

// What a stop shows: true = on, false = off, undefined = the plugin does not answer, so the stop cannot be set. The
// plugin answers only in a flight (read in the Telemachus source).
function stopNow(stop) {
  const sent = telemetry.read(stopName(stop));
  const hold = held.get(stop);
  const over = hold !== undefined && (hold.on === sent || performance.now() >= hold.until);
  if (sent === undefined || over) held.delete(stop);
  if (sent === undefined) return undefined;
  return held.get(stop)?.on ?? sent;
}

// Asks the plugin to switch stops, all in one message, and shows the answer it will give until it has given it.
function send(stops, on) {
  if (stops.length === 0) return;
  telemetry.run(stops.map((stop) => `${STOP_ACTION}[${stop},${on ? 1 : 0}]`));
  const until = performance.now() + STOP_HOLD_MS;
  for (const stop of stops) held.set(stop, { on, until });
}

/** A click on ON or OFF of a stop. Nothing happens where the stop is that already, or cannot be set. */
export function setStop(stop, on) {
  const now = stopNow(stop);
  if (now === undefined || now === on) return;
  send([stop], on);
}

// The minutes before a burn, or undefined where the plugin does not answer: an older plugin sends none.
function minutesNow() {
  const sent = telemetry.number(MINUTES_NAME);
  const over = heldMinutes !== null && (heldMinutes.minutes === sent || performance.now() >= heldMinutes.until);
  if (sent === undefined || over) heldMinutes = null;
  if (sent === undefined) return undefined;
  return heldMinutes?.minutes ?? sent;
}

/**
 * A number typed into the field of the stop before a burn. Outside the plugin's limits it takes the nearer one.
 * Nothing happens where the plugin has that number already, or does not answer.
 */
export function setMinutes(typed) {
  const now = minutesNow();
  const minutes = clamp(Math.round(typed), MINUTES_LEAST, MINUTES_MOST);
  if (now === undefined || !Number.isFinite(minutes) || minutes === now) return;
  telemetry.run([`${MINUTES_ACTION}[${minutes}]`]);
  heldMinutes = { minutes, until: performance.now() + STOP_HOLD_MS };
}

/** A click on RESET SETTINGS: the first one asks, the second one resets. */
export function pressReset() {
  if (!asking) {
    asking = true;
    return;
  }
  asking = false;
  kept = first();
  store();
  carryOut();
  // The stops and the minutes are the plugin's, and it takes an ask only in a flight. Without one they stay as they are.
  send(STOPS.filter((stop) => stopNow(stop) === true), false);
  setMinutes(MINUTES_LEAST);
}

/**
 * Takes the question of RESET SETTINGS back.
 * @returns {boolean} true when there was one
 */
export function forgetReset() {
  const was = asking;
  asking = false;
  return was;
}

/**
 * Everything SETUP shows, worked out once per refresh: mode and sight = the theme in the words of theme.js, dim in percent, pixelShift, asking, flight = the game is in a flight,
 * a field per stop by its word in STOPS, and minutes, those before a burn. A stop or the minutes undefined = cannot be set.
 * @returns {object} with them, of the layouts: layouts = the eight places, start = START_LEFT or the number of a place,
 *   screen = the four slots as they are now, canSave = the screen holds a window. And signal = the word of No signal, no
 *   data, and a field per name of START_VALUES.
 */
export function update() {
  const link = telemetry.link();
  const now = {
    mode: kept.mode, sight: kept.sight, dim: kept.dim, pixelShift: kept.pixelShift, asking, flight: link !== "noflight" && link !== "off",
    layouts: kept.layouts, start: kept.start, screen, canSave: screen !== null && !holdsNothing(screen), signal: kept.signal,
  };
  for (const name of START_NAMES) now[name] = kept[name];
  for (const stop of STOPS) now[stop] = stopNow(stop);
  now.minutes = minutesNow();
  return now;
}
