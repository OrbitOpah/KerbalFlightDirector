// The words and the sums of the SCI window: the rows of HERE with their notes and keys, what is still open, the lines of
// RESULTS in their two groups, and what is being sent. No page and no telemetry: science.js hands in what it read.

import { fixedText } from "./lengths.js";

// The six situations the game sorts science by, in the order of the plugin's cells (plugin/KfdFlight.Sci.cs).
export const SITUATIONS = ["Landed", "Splashed", "Flying low", "Flying high", "Space low", "Space high"];

// The rows of HERE stand in this order, by the game's id of the experiment, each under a name that fits its room.
// An experiment that is not here follows them in the order the plugin sends it, under the game's own title.
const SHORT_NAMES = new Map([
  ["crewReport", "Crew Report"], ["evaReport", "EVA Report"], ["surfaceSample", "Surface Sample"], ["evaScience", "EVA Science"],
  ["mysteryGoo", "Mystery Goo"], ["mobileMaterialsLab", "Materials"], ["temperatureScan", "Temperature"],
  ["barometerScan", "Pressure"], ["seismicScan", "Seismic"], ["gravityScan", "Gravity"], ["atmosphereAnalysis", "Atmosphere"],
  ["magnetometer", "Magnetometer"], ["infraredTelescope", "IR Telescope"],
]);
const ORDER = [...SHORT_NAMES.keys()];

// Why RUN cannot be pressed, by what the plugin says the row can do. "send" holds its result as "holds" does: it has
// the key SEND in place of RUN.
const NOTES = new Map([
  ["air", "no air"], ["crew", "no crew"], ["ctrl", "no ctrl"], ["shielded", "shielded"], ["holds", "holds"], ["send", "holds"],
]);
// What the plugin says a row can do that has a key or a word of its own at the end of the row. Anything else is a RUN
// that cannot be pressed.
const OWN_KEYS = ["run", "eva", "send", "used"];
const BLOCKED = "blocked";

// A cell counts as open when more than this share of it is neither home nor on board: half of the last digit the
// plugin sends.
const OPEN_LEAST = 0.0005;
// A result loses nothing by a transmission from this share on: the plugin sends three decimals.
const FREE_FROM = 0.9995;

// The states of the sending in kfdp.sci, as the plugin numbers them.
const ANTENNA_SENDS = 1;
const NO_ANTENNA_CAN = 2;
// Where a result is, as the plugin numbers it.
const IN_EXPERIMENT = 1;
const AT_ANTENNA = 2;

/** The name a kind or a result goes by: the short one, or the game's title for an experiment that has none. */
function nameOf(id, title) {
  return SHORT_NAMES.get(id) ?? title;
}

/**
 * Science points as text: one decimal, or none where that would take more characters than the box holds.
 * @param {number|undefined} points
 * @param {number} room  the characters the box holds
 * @returns {string|undefined} undefined = no data
 */
export function pointsText(points, room) {
  if (points === undefined) return undefined;
  const text = fixedText(points, 1);
  return text.length <= room ? text : fixedText(points, 0);
}

/** The note of a row: why its key is not RUN, or what to know of a run. "" = none. */
function noteOf(kind) {
  const why = NOTES.get(kind.can);
  if (why !== undefined) return why;
  // A kind that is used up says so on its key, and one that does not work here or is running says nothing.
  if (kind.can !== "run" && kind.can !== "eva") return "";
  if (kind.used > 0) return `${kind.used} used`;
  if (kind.board) return "on board";
  return kind.once ? "once" : "";
}

/** What stands at the end of a row. The kerbal's own kind has a key only when going outside would help. */
function keyOf(kind) {
  if (kind.out && kind.can !== "eva") return "none";
  return OWN_KEYS.includes(kind.can) ? kind.can : BLOCKED;
}

/**
 * The rows of HERE in their fixed order.
 * @param {object[]} kinds  the kinds of sciKinds() in packs.js
 * @returns {object[]} per row id, name, count, cells and switchOn as the kind has them, and: home, sent in science
 *   points, undefined = nothing to show. tone: "gain" = one more result is worth having, "never" = it cannot work at
 *   this body, "done" for the rest. note. key: "run", "blocked", "eva", "send", "used" or "none". fresh: it counts as
 *   NEW. inAll: RUN ALL NEW runs it
 */
export function rowsOf(kinds) {
  const placeOf = (kind) => (ORDER.includes(kind.id) ? ORDER.indexOf(kind.id) : ORDER.length);
  // The sort keeps the plugin's order among the kinds that are not in ORDER.
  return [...kinds].sort((a, b) => placeOf(a) - placeOf(b)).map((kind) => {
    const used = kind.can === "used";
    const gain = kind.gain && !used;
    return {
      id: kind.id,
      name: nameOf(kind.id, kind.title),
      count: kind.count,
      cells: kind.cells,
      switchOn: kind.switchOn,
      home: used ? undefined : kind.home,
      sent: used ? undefined : kind.sent,
      tone: kind.can === "air" ? "never" : gain ? "gain" : "done",
      note: noteOf(kind),
      key: keyOf(kind),
      fresh: gain && (kind.can === "run" || kind.can === "eva"),
      inAll: gain && kind.can === "run" && !kind.once && !kind.out,
    };
  });
}

/** How many results are still in their experiments: what COLLECT ALL would collect. */
export function collectable(results) {
  return results.filter((result) => result.at === IN_EXPERIMENT).length;
}

function sum(items, field) {
  return items.reduce((total, item) => total + (item[field] ?? 0), 0);
}

/**
 * What stands under the table of HERE.
 * @param {object[]} rows  every row of rowsOf()
 * @param {object[]} results  the results of sciResults() in packs.js
 * @param {string} has  a digit per situation, 1 = the body has it
 * @param {string[]} queue  the ids of the results that are sent or wait
 * @returns {object} open: per situation the kinds with something left, undefined = the body lacks the situation.
 *   openHome, openSent, boardHome, boardSent: science points. board: the results on board. free: those SEND FREE would
 *   send. collect: those still in their experiments. runNew: the kinds RUN ALL NEW would run
 */
export function footOf(rows, results, has, queue) {
  const gaining = rows.filter((row) => row.tone === "gain");
  const isOpen = (cell) => cell.left !== undefined && cell.left - (cell.held ?? 0) > OPEN_LEAST;
  return {
    open: SITUATIONS.map((_, at) => (has[at] === "1" ? rows.filter((row) => isOpen(row.cells[at])).length : undefined)),
    openHome: sum(gaining, "home"),
    openSent: sum(gaining, "sent"),
    board: results.length,
    boardHome: sum(results, "home"),
    boardSent: sum(results, "sent"),
    free: results.filter((result) => result.keeps >= FREE_FROM && result.at !== AT_ANTENNA && !queue.includes(result.id)).length,
    collect: collectable(results),
    runNew: rows.filter((row) => row.inAll).length,
  };
}

/** Where a result was made, as RESULTS writes it: "Mun space low". */
function fromOf(result) {
  const situation = SITUATIONS[result.situation];
  return situation === undefined ? result.body : `${result.body} ${situation.toLowerCase()}`;
}

function headOf(word, results) {
  return { head: true, word, count: results.length, home: sum(results, "home"), sent: sum(results, "sent") };
}

function lineOf(result) {
  return {
    head: false,
    id: result.id,
    name: nameOf(result.kind, result.title),
    from: fromOf(result),
    biome: result.biome,
    keeps: result.keeps,
    home: result.home,
    sent: result.sent,
    toSend: result.toSend,
    // The plugin leaves a result with the antenna once the antenna has it: its pick cannot go back to KEEP.
    held: result.at === AT_ANTENNA,
  };
}

/**
 * The lines the list shows from one result on, and how many of them are results.
 * @param {object[]} flat  every line as the list is written: the head of SEND, its results, the head of KEEP, its results
 * @param {number} sends  the results of SEND
 */
function linesFrom(flat, sends, first, room) {
  // At its top the list is as it is written.
  let lines = flat.slice(0, room);
  if (first > 0) {
    // Scrolled, the head of the group its first row is in stays on top. One head stands before a result of SEND, two
    // before one of KEEP.
    const [head, lead] = first < sends ? [flat[0], 1] : [flat[sends + 1], 2];
    lines = [head, ...flat.slice(first + lead, first + lead + room - 1)];
  }
  return { lines, shown: lines.filter((line) => !line.head).length };
}

/**
 * The lines of RESULTS: the results in two groups, SEND first, each under its head.
 * @param {object[]} results  the results of sciResults() in packs.js
 * @param {number} first  the result in the top row, counted from 0 through both groups
 * @param {number} room  the lines the list has
 * @returns {object} lines: a head has word, count, home and sent, a result what lineOf() gives it; none without a
 *   result. first: as it was held to the list. from, to, total: the results in sight, counted from 1, and how many
 *   there are. scrolls: there are more lines than the list has. up, down: whether it can be scrolled that way
 */
export function linesOf(results, first, room) {
  const total = results.length;
  if (total === 0) return { lines: [], first: 0, from: 0, to: 0, total, scrolls: false, up: false, down: false };

  const sends = results.filter((result) => result.toSend);
  const keeps = results.filter((result) => !result.toSend);
  const flat = [headOf("SEND", sends), ...sends.map(lineOf), headOf("KEEP", keeps), ...keeps.map(lineOf)];

  // The list goes no further down than to where its last result is in sight.
  let last = 0;
  while (last < total - 1 && last + linesFrom(flat, sends.length, last, room).shown < total) last += 1;
  const top = Math.min(Math.max(first, 0), last);
  const { lines, shown } = linesFrom(flat, sends.length, top, room);
  return {
    lines, first: top, from: top + 1, to: top + shown, total, scrolls: flat.length > room, up: top > 0, down: top + shown < total,
  };
}

/**
 * The line under the list of RESULTS.
 * @param {number|undefined} state  the state of the sending in kfdp.sci
 * @param {string[]} queue  the ids of the results that are sent or wait, the one that is sent first
 * @param {object[]} results  the results of sciResults() in packs.js
 * @returns {object|null} state: "sending" or "waiting". name: the result that is sent or waits first, undefined = not
 *   known. then: what stands behind it. null = nothing is to be sent
 */
export function sendingOf(state, queue, results) {
  if (state !== ANTENNA_SENDS && state !== NO_ANTENNA_CAN) return null;
  const named = (id) => {
    const result = results.find((each) => each.id === id);
    return result === undefined ? undefined : nameOf(result.kind, result.title);
  };
  const more = queue.length - 1;
  if (state === NO_ANTENNA_CAN) {
    return { state: "waiting", name: named(queue[0]), then: more > 0 ? `waits for a signal, then ${more} more` : "waits for a signal" };
  }
  const next = more === 1 ? named(queue[1]) : undefined;
  return { state: "sending", name: named(queue[0]), then: next !== undefined ? `then ${next}` : more > 0 ? `then ${more} more` : "" };
}
