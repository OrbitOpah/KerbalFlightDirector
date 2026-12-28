// The model of the SCI window: reads the plugin's pack kfdp.sci, asks for the texts of the experiments and of the results
// on board whenever their number is new, and says what the window shows. It keeps the page and where the two lists are
// scrolled to, and sends the clicks to the plugin. Needs the plugin's keys kfdp.sci, kfdp.sci.kinds and kfdp.sci.results.

import * as telemetry from "./telemetry.js";
import { BODY_KEY, IDLE } from "./constants.js";
import { clamp } from "./maths.js";
import { SITUATIONS, collectable, footOf, linesOf, rowsOf, sendingOf } from "./experiments.js";
import { longText } from "./longtext.js";
import { sciKinds, sciResults } from "./packs.js";
import { lastTop, signalPercent, signalState, windowOf } from "./roster.js";

// The pack kfdp.sci by its fields (packs.js). What each one means: the comment at ReadSci in plugin/KfdFlight.Sci.cs.
const GAME_KEY = "kfdp.sci.game";
const SITUATION_KEY = "kfdp.sci.situation";
const HAS_KEY = "kfdp.sci.has";
const BIOME_KEY = "kfdp.sci.biome";
// The number the text of the experiments has now. The text itself is that of KINDS_KEY, with its number at its head:
// it is long, so it is asked for only while the two numbers differ. The same for the results on board.
const KINDS_ID_KEY = "kfdp.sci.kindsId";
const KINDS_KEY = "kfdp.sci.kinds";
const RESULTS_ID_KEY = "kfdp.sci.resultsId";
const RESULTS_KEY = "kfdp.sci.results";
const AUTO_KEY = "kfdp.sci.auto";
const AUTO_SEND_KEY = "kfdp.sci.autoSend";
const STORAGE_KEY = "kfdp.sci.storage";
const SENDING_KEY = "kfdp.sci.sending";
// How far the result that is sent is, 0 to 1.
const SHARE_KEY = "kfdp.sci.share";
const QUEUE_KEY = "kfdp.sci.queue";
// The signal home, 0 to 1, and whether the game runs CommNet, out of the plugin's pack kfdp.setup. Both are asked for
// only while RESULTS is shown.
const SIGNAL_KEY = "comm.signalStrength";
const COMMNET_KEY = "kfdp.setup.commNet";

// What the tables and the keys are made from. The share is not among them: it moves all through a transmission.
const VIEW_KEYS = [
  BODY_KEY, GAME_KEY, SITUATION_KEY, HAS_KEY, BIOME_KEY, KINDS_ID_KEY, RESULTS_ID_KEY, AUTO_KEY, AUTO_SEND_KEY, STORAGE_KEY,
  SENDING_KEY, QUEUE_KEY,
];

/** Every key the window reads all the time. computed.js subscribes to them while the window is shown. */
export const KEYS = [...VIEW_KEYS, SHARE_KEY];

// The plugin's actions, each fired once on a click. What each one takes: the comments in plugin/KfdKeys.cs.
const RUN_ACTION = "kfdp.sci.run";
const SEND_ACTION = "kfdp.sci.send";
const ALL_ACTION = "kfdp.sci.all";
const SWITCH_ACTION = "kfdp.sci.switch";
const AUTO_ACTION = "kfdp.sci.auto";
const THEN_ACTION = "kfdp.sci.then";

// The rows the drawing has for the table of HERE, and the lines for the list of RESULTS, its two heads counted.
const HERE_ROWS = 10;
const LIST_LINES = 12;
// One press of an arrow key scrolls a list by this many rows.
const SCROLL_ROWS = 5;
// The bar has room for this many letters of the body's name, as the bars of the other windows.
const BAR_BODY_LETTERS = 9;

// The page that is shown, "here" or "results". It holds until the browser page is loaded again.
let page = "here";
// The rows of HERE, made once per text that is read. null = none read.
let rows = null;
// The results on board: the results of sciResults() in packs.js. null = none read.
let results = null;
// The row in the top row of HERE, and the result in the top row of RESULTS.
let hereFirst = 0;
let listFirst = 0;
// true while the signal and the CommNet flag are asked for.
let signalAsked = false;
// What make() made last, and what it was made from: nothing is made anew, and so nothing repainted, while that stays.
let shown = null;
let shownFor = null;

const kindsText = longText(KINDS_KEY, sciKinds, (read) => {
  rows = read === null ? null : rowsOf(read.kinds);
});

const resultsText = longText(RESULTS_KEY, sciResults, (read) => {
  results = read?.results ?? null;
});

function askSignal(on) {
  if (on === signalAsked) return;
  signalAsked = on;
  if (on) telemetry.want([SIGNAL_KEY, COMMNET_KEY]);
  else telemetry.drop([SIGNAL_KEY, COMMNET_KEY]);
}

/**
 * The table of HERE as it is scrolled now.
 * @param {number} column  the situation the vessel is in, by its place in SITUATIONS
 * @returns {object} rows: those in sight. kinds: how many there are. first, last: the rows in sight, counted from 1
 */
function hereNow(column) {
  if (rows === null) return IDLE;
  hereFirst = clamp(hereFirst, 0, lastTop(rows.length, HERE_ROWS));
  const view = windowOf(rows, hereFirst, HERE_ROWS);
  return {
    live: true, column, now: `${SITUATIONS[column]}, now`, rows: view.rows, kinds: rows.length, first: hereFirst + 1,
    last: hereFirst + view.rows.length, scrolls: rows.length > HERE_ROWS, up: view.up, down: view.down,
  };
}

/** What stands under the table of HERE, with its keys: auto is "on" or "off", canCollect false = nowhere to collect to. */
function footNow(queue) {
  const has = telemetry.read(HAS_KEY);
  if (rows === null || results === null || typeof has !== "string") return IDLE;
  return {
    live: true,
    ...footOf(rows, results, has, queue),
    auto: telemetry.read(AUTO_KEY) === true ? "on" : "off",
    canCollect: telemetry.read(STORAGE_KEY) === true,
  };
}

/** The list of RESULTS as it is scrolled now. */
function listNow() {
  if (results === null) return IDLE;
  const view = linesOf(results, listFirst, LIST_LINES);
  listFirst = view.first;
  return { live: true, ...view };
}

/**
 * The line under the list of RESULTS and its keys. state: "sending", "waiting", or "none" when nothing is to be sent.
 * autoSend is "on" or "off". collect: the results still in their experiments.
 */
function sendingNow(queue) {
  if (results === null) return IDLE;
  return {
    live: true,
    ...(sendingOf(telemetry.number(SENDING_KEY), queue, results) ?? { state: "none" }),
    autoSend: telemetry.read(AUTO_SEND_KEY) === true ? "on" : "off",
    collect: collectable(results),
    canCollect: telemetry.read(STORAGE_KEY) === true,
  };
}

/** What the bar says: the body, the situation, and how many kinds are new here. undefined = no data. */
function titleOf(where, science) {
  if (where === undefined || science !== true) return where;
  return rows === null ? undefined : `${where}  ${rows.filter((row) => row.fresh).length} NEW`;
}

/** Everything the tables and the keys show, made from what was read. It holds the two lists to their ends. */
function make() {
  const body = telemetry.read(BODY_KEY);
  const column = telemetry.number(SITUATION_KEY);
  const science = telemetry.read(GAME_KEY);
  const biome = telemetry.read(BIOME_KEY);
  const queueText = telemetry.read(QUEUE_KEY);
  const queue = typeof queueText === "string" && queueText !== "" ? queueText.split(",") : [];
  const situation = SITUATIONS[column];
  const known = typeof body === "string" && situation !== undefined;
  const tables = science === true && known;
  return {
    title: titleOf(known ? `${body.slice(0, BAR_BODY_LETTERS)} ${situation}`.toUpperCase() : undefined, science),
    // A game without science has neither page: one line says so.
    page: science === false ? "none" : page,
    science,
    head: known ? { live: true, body, situation: situation.toUpperCase(), biome: typeof biome === "string" ? biome : "" } : IDLE,
    here: tables ? hereNow(column) : IDLE,
    foot: tables ? footNow(queue) : IDLE,
    list: tables ? listNow() : IDLE,
    sending: tables ? sendingNow(queue) : IDLE,
  };
}

/** What the tables and the keys were made from, as one text. */
function madeFrom() {
  const read = VIEW_KEYS.map((key) => telemetry.read(key)).join("\n");
  return `${read}\n${kindsText.id()} ${resultsText.id()} ${page} ${hereFirst} ${listFirst}`;
}

/**
 * Works out everything the SCI window shows. computed.js calls it once per refresh.
 * @returns {object} one field per kfd.sci. value. title is the bar's state line. page: "here", "results" or "none" for
 *   a game without science. science: true, false, or undefined for no data. head, here, foot, list and sending are for
 *   the pictures. share: how far the result that is sent is, 0 to 1. signal: whole percent, signalState: its limit
 *   state. A field that is undefined = no data
 */
export function update() {
  kindsText.follow(telemetry.number(KINDS_ID_KEY));
  resultsText.follow(telemetry.number(RESULTS_ID_KEY));
  if (madeFrom() !== shownFor) {
    shown = make();
    // Read again: make() may have moved a list back to its end.
    shownFor = madeFrom();
  }
  askSignal(shown.page === "results");

  const signal = signalAsked ? signalPercent(telemetry.number(SIGNAL_KEY), telemetry.read(COMMNET_KEY) === true) : undefined;
  return {
    ...shown,
    share: shown.sending.state === "sending" ? telemetry.number(SHARE_KEY) : undefined,
    signal,
    signalState: signalState(signal),
  };
}

/** Shows a page: "here" or "results". */
export function show(name) {
  page = name;
}

/**
 * Scrolls the table of HERE or the list of RESULTS by one press of an arrow key.
 * @param {string} list  "here" or "results"
 * @param {number} way  -1 = up, 1 = down
 */
export function scroll(list, way) {
  // update() holds each to its ends.
  if (list === "here") hereFirst += way * SCROLL_ROWS;
  else listFirst += way * SCROLL_ROWS;
}

/** Runs one experiment of a kind, by the kind's id, without the game's results window. */
export function run(kind) {
  telemetry.run([`${RUN_ACTION}[${kind}]`]);
}

/** Sends the result an experiment of a kind holds. */
export function sendHeld(kind) {
  telemetry.run([`${SEND_ACTION}[${kind}]`]);
}

/** RUN ALL NEW ("run"), COLLECT ALL ("collect") or SEND FREE ("free"). */
export function all(what) {
  telemetry.run([`${ALL_ACTION}[${what}]`]);
}

/** Sets the switch of a kind for AUTO. */
export function setSwitch(kind, on) {
  telemetry.run([`${SWITCH_ACTION}[${kind},${on ? 1 : 0}]`]);
}

/** Sets AUTO ("run") or AUTO SEND ("send"). */
export function setAuto(what, on) {
  telemetry.run([`${AUTO_ACTION}[${what},${on ? 1 : 0}]`]);
}

/** Sets the pick of a result, by its id: true = SEND, false = KEEP. */
export function pick(result, toSend) {
  telemetry.run([`${THEN_ACTION}[${result},${toSend ? 1 : 0}]`]);
}

/** Called when the window leaves the screen: gives the keys back and forgets what was read and scrolled. The page stays. */
export function sleep() {
  kindsText.sleep();
  resultsText.sleep();
  askSignal(false);
  rows = null;
  results = null;
  hereFirst = 0;
  listFirst = 0;
  shown = null;
  shownFor = null;
}
