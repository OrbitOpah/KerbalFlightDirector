// The model of the POWER window: the battery, what gives charge and what takes it, and the history of both, which it
// keeps from page load on, whether the window is shown or not. It also takes the clicks that open a kind or switch
// something on the vessel. No drawing.

import * as telemetry from "./telemetry.js";
import * as settings from "./settings.js";
import { NO_DATA_TEXT, SPAN_LEAST_MIN, SPAN_MOST_MIN } from "./constants.js";
import { powerKinds, powerParts, powerStrip, powerSwitches } from "./packs.js";
import { clamp } from "./maths.js";
import { averageOver, dataOver, linesOf, makeHistory, record, rewind } from "./tally.js";

// Out of the plugin's pack kfdp.power (packs.js). Time in s of game time, charge in units, the rates of the lists in EC/s.
const TIME_KEY = "kfdp.power.ut";
const AMOUNT_KEY = "kfdp.power.amount";
const CAPACITY_KEY = "kfdp.power.capacity";
const SOURCES_KEY = "kfdp.power.sources";
const LOADS_KEY = "kfdp.power.loads";
const PARTS_KEY = "kfdp.power.parts";
const SWITCHES_KEY = "kfdp.power.switches";
const STRIP_KEY = "kfdp.power.strip";
// The game's id of the vessel the pack reads: it tells one vessel's history from the next one's.
const VESSEL_KEY = "kfdp.power.vessel";

export const KEYS = [
  TIME_KEY, AMOUNT_KEY, CAPACITY_KEY, SOURCES_KEY, LOADS_KEY, PARTS_KEY, SWITCHES_KEY, STRIP_KEY, VESSEL_KEY,
];
// What the plugin switches or moves on the vessel: kfdp.power.set[what,state]. what: a kind by its name in the pack,
// "arrays", "antennas" or "auto". state: 1 = on or out, 0 = off or in.
const SET_ACTION = "kfdp.power.set";

// The rows in the order of the list: the plugin's name of the kind, then the word on the window. A kind that is not
// here has no row and counts in no sum.
const SOURCES = [["solar", "Solar"], ["fcell", "F Cell"], ["rtg", "RTG"], ["engines", "Engines"]];
const LOADS = [
  ["command", "Command"], ["wheels", "Wheels"], ["comm", "Comm"], ["lab", "Lab"], ["isru", "ISRU"], ["drill", "Drill"],
  ["lights", "Lights"], ["cooling", "Cooling"], ["ion", "Ion"], ["drive", "Drive"], ["robotic", "Robotic"], ["sensors", "Sensors"],
];
const KIND_NAMES = new Map([...SOURCES, ...LOADS]);
// The battery is caution under this percent and warning under the next, by the whole percent the window shows, so the
// colour and the number agree: 20 % is normal, 19 % caution. As PROP's tanks, no band against flicker at the line.
const CAUTION_PERCENT = 20;
const WARNING_PERCENT = 5;
// The kind of the fuel cells, which the strip has a pair of buttons for, and the strip's name of AUTO ATM.
const FUEL_CELLS = "fcell";
const AUTO = "auto";
// The rows have this many places under the chart at its smallest: the sources take theirs first, the loads the rest.
// A place nobody takes is room for the chart.
const ROW_PLACES = 9;
// A part row holds this many characters of the part's name, and this word for the part types that got no row.
const PART_NAME_LENGTH = 8;
const OTHERS = "Others";

// The history reaches this far back, s: the longest span, and 40 min for what the pictures hold beyond it to slide in.
const HISTORY_S = (SPAN_MOST_MIN + 40) * 60;
// Two readings further apart than this on the PC clock, ms, leave a hole in the history: nobody listened in between.
const JOINED_MS = 1000;

// Cells in a row over one span, as drawn, and columns in the chart: one for every 2 px of its 574.
const CELLS = 46;
const COLUMNS = 287;
// How many more of each the pictures hold at the old end. A picture slides no further than those in one update: a
// larger step is a jump.
const CELLS_SPARE = 1;
const COLUMNS_SPARE = 4;
// Under this a rate reads 0.00, EC/s. A cell under it shows that its row gave or took nothing.
const NOTHING_EC_S = 0.005;
// The shades of a cell that gave or took something: the quarters of the row's largest cell.
const SHADES = 4;
// The chart's axis has this many steps, and none smaller than this, EC/s: the last digit a rate is written with.
const AXIS_STEPS = 3;
const AXIS_LEAST_STEP = 0.01;

// T Full and T Empty come from the change of the battery over this many readings, 2 s at ten a second. Under the
// smaller count there is no time yet.
const TREND_READINGS = 20;
const TREND_LEAST = 10;
// The battery stands still under this change, EC/s: a tenth of what reads 0.00. Within this share of its capacity it
// counts as full or as empty. Either way there is no time to show.
const STILL_EC_S = 0.0005;
const END_SHARE = 0.0001;

// A history is kept for this many vessels: the one that is flown and the ones flown before it. One line of a history
// is 1.2 MB, and a large vessel has 40 of them.
const VESSELS_KEPT = 3;

// The histories by the vessel's id, in the order the vessels were last flown, and the one of the vessel that is flown.
const histories = new Map();
let history;

// The newest reading: { time, amount, capacity, sources, loads, types, switches, strip }. sources and loads: Maps of
// kind to rate. types: see typesOf(). switches and strip: as packs.js splits them. null = none.
let reading = null;
// The id of the vessel that is flown, and the PC clock at its newest reading, ms.
let vessel;
let heardAt = 0;
// The last readings of the battery, oldest first: { time, amount }.
let trend = [];
// "full" while the battery last gained, "empty" while it last lost.
let trendWord = "full";

// What the player has set: the span the chart and the cells cover in min of game time, which starts as SETUP keeps it, how
// many rows of the loads are scrolled off the top of the list, and the kind that is open to its part rows, null = none.
let span = settings.atStart("powerSpan");
let scrolled = 0;
let opened = null;
// true from the click that opens a kind until its rows are next worked out.
let revealing = false;
// The time and the span the pictures were last given, for how far they have to slide.
let shown = { time: undefined, span: undefined };

/** A rate as the window writes it: two decimals under 100, one under 1000, none from there. Zero carries no sign. */
function rateText(rate, sign) {
  const size = Math.abs(rate);
  // 99.995 and 999.95 are where the rounding would add a digit.
  let text = size.toFixed(size < 99.995 ? 2 : size < 999.95 ? 1 : 0);
  if (Number(text) === 0) return text;
  if (text.length >= 5 && !text.includes(".")) text = text.replace(/\B(?=(\d{3})+$)/g, ",");
  return sign + text;
}

// Charge in whole units, with commas from five digits up.
function unitsText(units) {
  const text = units.toFixed(0);
  return text.length >= 5 ? text.replace(/\B(?=(\d{3})+$)/g, ",") : text;
}

// The part types of a reading: { kind, line, title, count, rate }. line: the type's name in the history. Two parts of
// the game that share kind and title are one type. A kind without a row is left out.
function typesOf(parts) {
  const types = new Map();
  for (const { kind, count, rate, title } of parts) {
    if (!KIND_NAMES.has(kind)) continue;
    const line = `${kind}/${title}`;
    const type = types.get(line);
    if (type === undefined) {
      types.set(line, { kind, line, title, count, rate });
      continue;
    }
    type.count += count;
    if (rate !== undefined) type.rate = (type.rate ?? 0) + rate;
  }
  return [...types.values()];
}

// The rates of one reading for the history, by kind and by part type: a kind without a row is left out, a rate without
// data counts as 0.
function ratesOf(lists, types) {
  const rates = new Map();
  for (const kind of KIND_NAMES.keys()) {
    for (const list of lists) {
      if (list.has(kind)) rates.set(kind, list.get(kind) ?? 0);
    }
  }
  for (const type of types) rates.set(type.line, type.rate ?? 0);
  return rates;
}

// Another vessel is flown: its history is taken up again when one is kept, and the vessel flown longest ago loses its own.
function follow(id) {
  vessel = id;
  history = histories.get(id) ?? makeHistory(HISTORY_S);
  // Taken out and put in again, so the Map has the vessels in the order they were last flown.
  histories.delete(id);
  histories.set(id, history);
  if (histories.size > VESSELS_KEPT) histories.delete(histories.keys().next().value);
  trend = [];
  trendWord = "full";
  // Nobody listened to this vessel since it was last flown: its next reading leaves a hole.
  heardAt = -Infinity;
}

// Takes the newest pack into the history. A pack that was taken already changes nothing.
function listen() {
  const time = telemetry.number(TIME_KEY);
  const amount = telemetry.number(AMOUNT_KEY);
  const capacity = telemetry.number(CAPACITY_KEY);
  const id = telemetry.read(VESSEL_KEY);
  if (time === undefined || amount === undefined || capacity === undefined || id === undefined) {
    reading = null;
    return;
  }
  if (id !== vessel) {
    follow(id);
    reading = null;
  }
  if (reading !== null && time === reading.time) return;

  const before = reading;
  reading = {
    time, amount, capacity,
    sources: powerKinds(telemetry.read(SOURCES_KEY) ?? ""),
    loads: powerKinds(telemetry.read(LOADS_KEY) ?? ""),
    types: typesOf(powerParts(telemetry.read(PARTS_KEY) ?? "")),
    switches: powerSwitches(telemetry.read(SWITCHES_KEY) ?? ""),
    strip: powerStrip(telemetry.read(STRIP_KEY) ?? ""),
  };
  const heard = performance.now();
  const joined = heard - heardAt <= JOINED_MS;
  heardAt = heard;

  // A quickload or a revert: what the history holds after that time did not happen.
  if (history.now !== undefined && time < history.now) {
    rewind(history, time);
    trend = [];
  }
  if (history.now === undefined || time > history.now) {
    record(history, time, ratesOf([reading.sources, reading.loads], reading.types), joined);
  }
  // A change of the cells (staging, a lock) moves the amount without a flow. So does a hole.
  if (!joined || before === null || capacity !== before.capacity) trend = [];
  trend.push({ time, amount });
  if (trend.length > TREND_READINGS) trend.shift();
}

/** Starts the listening. From here on the pack is asked for in every flight, and never dropped. */
export function start() {
  telemetry.want(KEYS);
  telemetry.listen(listen);
}

/** Sets the span in min. A number outside the ends is held to the nearer one. */
export function setSpan(minutes) {
  if (Number.isFinite(minutes)) span = clamp(Math.round(minutes), SPAN_LEAST_MIN, SPAN_MOST_MIN);
}

/** Scrolls the loads by a count of rows, down with a positive one. update() holds it to the list. */
export function scroll(rows) {
  scrolled += rows;
}

/** Opens a kind to its part rows, or closes it when it is the open one. One kind is open at a time. */
export function open(kind) {
  opened = opened === kind ? null : kind;
  revealing = opened !== null;
}

/** Switches the parts of a kind that can be switched: all off when any of them is on, else all on. */
export function switchKind(kind) {
  const parts = reading?.switches.get(kind);
  if (parts !== undefined) telemetry.run([`${SET_ACTION}[${kind},${parts.on > 0 ? 0 : 1}]`]);
}

/** A click on a button of the strip, by its name in the strip of update(). A button that is "gone" does nothing. */
export function press(name) {
  const state = reading === null ? undefined : stripNow().get(name);
  if (state === undefined || state === "gone") return;
  // AUTO ATM is one button for both ways: a click sets the state it is not in.
  const what = name === AUTO ? `${AUTO},${state === "on" ? 0 : 1}` : name;
  telemetry.run([`${SET_ACTION}[${what}]`]);
}

// The s until the battery is full or empty, and which of the two: { word, time }. time undefined = no time to show.
function trendNow() {
  const { amount, capacity } = reading;
  if (trend.length < TREND_LEAST || !(capacity > 0)) return { word: trendWord, time: undefined };
  const oldest = trend[0];
  const change = (amount - oldest.amount) / (reading.time - oldest.time);
  if (Math.abs(change) >= STILL_EC_S) trendWord = change > 0 ? "full" : "empty";
  const atEnd = amount >= capacity * (1 - END_SHARE) || amount <= capacity * END_SHARE;
  if (atEnd || Math.abs(change) < STILL_EC_S) return { word: trendWord, time: undefined };
  return { word: trendWord, time: change > 0 ? (capacity - amount) / change : amount / -change };
}

// Where a row of pieces stands, in pieces. first: the oldest piece the pictures hold, counted from time 0. shift: 0 to -1,
// how far they sit toward the old end of where they are drawn. moved: how far the picture came since it was last given.
function gridOf(now, width, pieces, spare) {
  const oldest = now / width - pieces;
  const first = Math.floor(oldest) - spare;
  const steady = shown.span === span && shown.time !== undefined && now > shown.time;
  const moved = steady ? (now - shown.time) / width : 0;
  // Further than the pictures hold spare pieces for: no slide, the picture jumps.
  return { first, shift: first + spare - oldest, moved: moved <= spare ? moved : 0 };
}

// Where the average of a cell or a column starts. The newest one is not over yet: it reaches back a whole width from now,
// or it would start as the average of one reading, and a single spike would set the scale of the picture.
function startOf(from, width, now) {
  return Math.min(from, now - width);
}

// The average rate of several lines of the history together between two times. undefined = no data.
function rateOver(lines, from, to) {
  let sum;
  for (const line of lines) {
    const average = averageOver(history, line, from, to);
    if (average === undefined) return undefined;
    sum = (sum ?? 0) + average;
  }
  return sum;
}

// The cells of one row: per piece 0 = gave or took nothing, 1 to SHADES = the quarter of the row's largest cell, -1 = no data.
function cellsOf(lines, grid, width, now) {
  const rates = [];
  let most = 0;
  for (let piece = 0; piece < CELLS_SPARE + CELLS + 1; piece += 1) {
    const from = (grid.first + piece) * width;
    const rate = from < now ? rateOver(lines, startOf(from, width, now), Math.min(from + width, now)) : undefined;
    rates.push(rate);
    // The piece before the row's first cell lies outside the span: it does not set the scale.
    if (rate !== undefined && piece >= CELLS_SPARE) most = Math.max(most, rate);
  }
  return rates.map((rate) => {
    if (rate === undefined) return -1;
    if (rate < NOTHING_EC_S) return 0;
    return clamp(Math.ceil(rate / most * SHADES), 1, SHADES);
  });
}

// What the part rows of some part types are called: the first word of each title, or where two would read the same,
// the first word in which those titles differ. Cut to the length a part row holds.
function namesOf(titles) {
  const words = titles.map((title) => title.split(" ").filter((word) => word !== ""));
  const cut = (word) => (word ?? "").slice(0, PART_NAME_LENGTH);
  return words.map((own) => {
    const alike = words.filter((other) => cut(other[0]) === cut(own[0]));
    const differs = own.findIndex((word, at) => alike.some((other) => other[at] !== word));
    return cut(own[Math.max(differs, 0)]);
  });
}

// The part types of a kind as rows, largest first by the average over the span: { name, count, rate, lines }.
function partsOf(kind, from, now) {
  const types = reading.types.filter((type) => type.kind === kind);
  const names = namesOf(types.map((type) => type.title));
  return types
    .map(({ line, count, rate }, at) => ({ name: names[at], count, rate, lines: [line], average: averageOver(history, line, from, now) ?? 0 }))
    .sort((a, b) => b.average - a.average);
}

// Holds part rows to a count of rows, 1 at the least: the last row is then the sum of the types that got none.
function heldTo(parts, room) {
  if (parts.length <= room) return parts;
  const rest = parts.slice(room - 1);
  const known = rest.filter((part) => part.rate !== undefined);
  const others = {
    name: OTHERS,
    count: rest.reduce((sum, part) => sum + part.count, 0),
    rate: known.length === 0 ? undefined : known.reduce((sum, part) => sum + part.rate, 0),
    lines: rest.flatMap((part) => part.lines),
  };
  return [...parts.slice(0, room - 1), others];
}

// The row of a kind before its cells are worked out. lines: the lines of the history the row shows the sum of.
function kindItem(kind, list) {
  const parts = reading.switches.get(kind);
  return {
    kind,
    name: KIND_NAMES.get(kind),
    // The name is a button when the kind has parts that can be switched. It is lit while any of them is on.
    switched: parts !== undefined,
    on: parts !== undefined && parts.on > 0,
    open: kind === opened,
    rate: list.get(kind),
    lines: [kind],
  };
}

function partItem({ name, count, rate, lines }) {
  return { part: true, name: `${name} x${count}`.trim(), rate, lines };
}

// One row as the pictures get it. text: undefined = aboard, and its rate has no data.
function rowOf({ rate, lines, ...row }, sign, grid, width, now) {
  return { ...row, text: rate === undefined ? undefined : rateText(rate, sign), cells: cellsOf(lines, grid, width, now) };
}

// What each button of the strip shows, by the button's name: "on" = lit, "off" = it can be pressed, "gone" = it has
// nothing to move or to switch now. The pair of the fuel cells has entries only with a fuel cell aboard.
function stripNow() {
  const states = new Map();
  for (const name of ["arrays", "antennas"]) {
    const [canGoOut = 0, underFairing = 0, canComeIn = 0, outForGood = 0, moving = 0] = reading.strip.get(name) ?? [];
    const allOut = canGoOut + underFairing + moving === 0 && canComeIn + outForGood > 0;
    const allIn = canComeIn + moving === 0 && canGoOut + underFairing > 0;
    states.set(`${name},1`, allOut ? "on" : canGoOut > 0 ? "off" : "gone");
    states.set(`${name},0`, allIn ? "on" : canComeIn > 0 ? "off" : "gone");
  }
  states.set(AUTO, reading.strip.get(AUTO)?.[0] === 1 ? "on" : "off");
  if (reading.sources.has(FUEL_CELLS)) {
    const cells = reading.switches.get(FUEL_CELLS);
    states.set(`${FUEL_CELLS},1`, cells === undefined ? "gone" : cells.on === cells.count ? "on" : "off");
    states.set(`${FUEL_CELLS},0`, cells === undefined ? "gone" : cells.on === 0 ? "on" : "off");
  }
  return states;
}

// The top of the chart's axis and one step of it: steps of 1, 2 or 5 times a power of ten, the smallest that hold the peak.
function axisTop(peak) {
  const need = Math.max(peak / AXIS_STEPS, AXIS_LEAST_STEP);
  const power = 10 ** Math.floor(Math.log10(need));
  // 1e-9: the power of ten is a hair off for some exponents, and a peak right on a step must not skip it.
  const times = [1, 2, 5, 10].find((each) => each * power >= need * (1 - 1e-9));
  return { top: AXIS_STEPS * times * power, step: times * power };
}

// The largest value of the columns inside the span. The spare ones at the old end lie outside it: they set no scale.
function peakOf(values) {
  return values.slice(COLUMNS_SPARE).reduce((most, value) => (value > most ? value : most), 0);
}

// The chart: per column the generation and the loads stacked, in EC/s. NaN = no data in that column. The axis holds the
// highest column of the span.
function chartOf(loadKinds, now) {
  const width = span * 60 / COLUMNS;
  const grid = gridOf(now, width, COLUMNS, COLUMNS_SPARE);
  const count = COLUMNS_SPARE + COLUMNS + 1;
  const kept = linesOf(history);
  const sources = SOURCES.map(([kind]) => kind).filter((kind) => kept.includes(kind));
  // The loads aboard in the order of the list, then the ones that left the vessel and still have a past.
  const gone = LOADS.map(([kind]) => kind).filter((kind) => kept.includes(kind) && !loadKinds.includes(kind));
  const loads = [...loadKinds, ...gone];

  const gen = new Float64Array(count).fill(NaN);
  const stacks = loads.map(() => new Float64Array(count).fill(NaN));
  for (let column = 0; column < count; column += 1) {
    const start = (grid.first + column) * width;
    if (start >= now) break;
    const from = startOf(start, width, now);
    const to = Math.min(start + width, now);
    if (!(dataOver(history, from, to) > 0)) continue;
    let sum = 0;
    for (const kind of sources) sum += averageOver(history, kind, from, to);
    gen[column] = sum;
    let stack = 0;
    loads.forEach((kind, at) => {
      stack += averageOver(history, kind, from, to);
      stacks[at][column] = stack;
    });
  }
  // The last stack is the top of all the loads together.
  const peak = Math.max(...[gen, ...stacks.slice(-1)].map(peakOf));
  return { shift: grid.shift, moved: grid.moved, ...axisTop(peak), columns: COLUMNS, spare: COLUMNS_SPARE, gen, stacks };
}

// normal, caution or warning by the battery's whole percent. undefined without a battery.
function chargeStateOf(whole) {
  if (whole === undefined) return undefined;
  if (whole < WARNING_PERCENT) return "warning";
  if (whole < CAUTION_PERCENT) return "caution";
  return "normal";
}

// The rows of both lists before their cells are worked out: each kind aboard, followed by its part rows while it is
// open. An open source leaves the loads one row at the least; an open load's part rows scroll with the loads.
function itemsOf(sources, loads, from, now) {
  if (opened !== null && !reading.sources.has(opened) && !reading.loads.has(opened)) opened = null;
  const sourceRoom = ROW_PLACES - sources.length - Math.min(loads.length, 1);
  const sourceItems = sources.flatMap(([kind]) => [
    kindItem(kind, reading.sources),
    ...(kind === opened ? heldTo(partsOf(kind, from, now), sourceRoom).map(partItem) : []),
  ]);
  const loadItems = loads.flatMap(({ kind }) => [
    kindItem(kind, reading.loads),
    ...(kind === opened ? partsOf(kind, from, now).map(partItem) : []),
  ]);
  return { sourceItems, loadItems };
}

// The loads that have a row on screen, with the scroll held inside the list.
function inView(loadItems, places) {
  const openAt = loadItems.findIndex((item) => item.open);
  if (revealing && openAt >= 0) {
    // A load that was just opened comes into view with as many of its part rows as fit under it.
    const end = openAt + 1 + loadItems.filter((item) => item.part).length;
    scrolled = Math.min(openAt, Math.max(scrolled, end - places));
  }
  revealing = false;
  scrolled = clamp(scrolled, 0, Math.max(0, loadItems.length - places));
  return loadItems.slice(scrolled, scrolled + places);
}

// The two lists as the pictures get them.
function listsOf(sourceItems, loadItems, now) {
  const places = ROW_PLACES - sourceItems.length;
  const listed = inView(loadItems, places);

  const width = span * 60 / CELLS;
  const grid = gridOf(now, width, CELLS, CELLS_SPARE);
  return {
    shift: grid.shift,
    moved: grid.moved,
    sources: sourceItems.map((item) => rowOf(item, "+", grid, width, now)),
    loads: listed.map((item) => rowOf(item, "-", grid, width, now)),
    count: loadItems.length === 0 ? "" : `${scrolled + 1} to ${scrolled + listed.length} of ${loadItems.length}`,
    // The row places nobody takes.
    free: places - listed.length,
    up: scrolled > 0,
    down: scrolled + places < loadItems.length,
  };
}

/**
 * Everything the POWER window shows now, one field per value kfd.power.<field> of computed.js. Without a reading every
 * field but title and span is undefined.
 */
export function update() {
  listen();
  if (reading === null) return { title: `BATT ${NO_DATA_TEXT}`, span };

  const now = reading.time;
  const { amount, capacity } = reading;
  const level = capacity > 0 ? clamp(amount / capacity, 0, 1) : undefined;
  const whole = level === undefined ? undefined : Math.round(level * 100);
  const percent = whole === undefined ? undefined : `${whole} %`;
  const { word, time } = trendNow();

  const aboard = (rows, list) => rows.filter(([kind]) => list.has(kind));
  const sum = (list, rows) => rows.reduce((total, [kind]) => total + (list.get(kind) ?? 0), 0);
  const sources = aboard(SOURCES, reading.sources);
  const gives = sum(reading.sources, sources);
  const takes = sum(reading.loads, aboard(LOADS, reading.loads));
  const net = gives - takes;
  const netText = rateText(net, net < 0 ? "-" : "+");

  // Largest first by the average over the span. Equal ones keep the order of the list.
  const from = now - span * 60;
  const loads = aboard(LOADS, reading.loads)
    .map(([kind]) => ({ kind, average: averageOver(history, kind, from, now) ?? 0 }))
    .sort((a, b) => b.average - a.average);

  const { sourceItems, loadItems } = itemsOf(sources, loads, from, now);
  const rows = listsOf(sourceItems, loadItems, now);
  const chart = chartOf(loads.map((load) => load.kind), now);
  shown = { time: now, span };

  return {
    title: `BATT ${percent ?? NO_DATA_TEXT}`,
    percent,
    level,
    chargeState: chargeStateOf(whole),
    stored: `${unitsText(amount)} / ${unitsText(capacity)}`,
    timeState: word,
    time,
    in: rateText(gives, "+"),
    out: rateText(takes, "-"),
    net: netText,
    netState: netText.startsWith("-") ? "loss" : "gain",
    span,
    chart,
    rows,
    strip: stripNow(),
  };
}
