// The pictures of the STATUS window: the vessel line and the last save of its top bar, the event log, the signal path
// home, the SAS lamps, the crew, the lists of its right column and the row of keys. It draws from the model (report.js)
// and hands the wheel, the drags of the scroll bars and the clicks on the arrows on to it.

import { DOTS, NO_DATA_COLOUR, NO_DATA_TEXT } from "./constants.js";
import { fit } from "./logbook.js";
import { clamp } from "./maths.js";
import * as report from "./report.js";
import { colour, display, lettersIn, partsOf, px, rectOf, set, setStyle, textOf, wideOf, wordOf, write } from "./svg.js";

// What the pictures are drawn from: fields of report.update().
const NAME = "kfd.status.name";
const TYPE = "kfd.status.type";
const PARTS = "kfd.status.parts";
const SAVED = "kfd.status.saved";
const LOG = "kfd.status.log";
const PATH = "kfd.status.path";
const SAS = "kfd.status.sas";
const CREW = "kfd.status.crew";
const ALARMS = "kfd.status.alarms";
const BROKEN = "kfd.status.broken";
const NEAR = "kfd.status.near";
const CAREER = "kfd.status.career";
const KEYS = "kfd.status.keys";

// The part count ends at least this far left of the word Control, px: the gap of the screen.
const NAME_CLEAR = 8;

// The signal path. The tip of an arrow head stands this far past the middle of its hop, px.
const HEAD_LEAD = 4;
// The name of a ground station has room for this many letters: the game's longest is "North Station One".
const STATION_LETTERS = 17;
// What stands under the line for a path without a relay, and under the ring while no path says which station it is.
const DIRECT = "direct";
const HOME = "KSC";

// The crew. While its scroll bar is shown, the level marks and the part of a row stand this much further left, px.
const BAR_ROOM = 14;
// A kerbal's name ends at least this far left of the level marks, and the part this far right of the job, px.
const NAME_GAP = 10;
const PLACE_GAP = 12;
// The name of a broken part ends at least this far left of its kind, px.
const KIND_GAP = 10;

// A number box that is as wide as its number is this much wider than the number, px: half of it on each side.
const BOX_PAD = 8;
// The ground behind the word of a thin line is this much wider than the word, px: half of it on each side.
const THIN_PAD = 16;
// The box of a number inside the words of a row is this much wider than the number, px: half of it on each side.
const NUMBER_PAD = 6;
// The bracket round the rows since the quicksave: the middle of its spine and the end of its hooks, px in the window,
// and how far it reaches past the middle of its first and of its last row.
const BRACKET_SPINE = 22;
const BRACKET_HOOK = 31;
const BRACKET_PAST = 8;
// The thumb of the scroll bar is never shorter than this, px.
const THUMB_LEAST = 18;

// UNVERIFIED: Chrome sends 100 px for a notch of the wheel at Windows' own wheel setting. Not measured.
const WHEEL_NOTCH_PX = 100;

/**
 * A list that scrolls. ground, scroll: its two controls by their data-status, the ground of its rows and its scroll bar.
 * notch: the lines one notch of a mouse wheel scrolls. by, to: what moves it in the model.
 */
function listOf(ground, scroll, notch, by, to) {
  return {
    ground, scroll, notch, by, to,
    // The scroll bar of its picture: what barOf() reads. null until the window was shown.
    bar: null,
    // true while the pointer is on the scroll bar.
    hovered: false,
    // While the thumb is dragged: how far under its top the pointer holds it, px. null = no drag.
    grab: null,
    // What the wheel has turned short of a whole line, in lines.
    rest: 0,
  };
}

const LOG_LIST = listOf("log", "scroll", 3, report.scrollBy, report.scrollTo);
const CREW_LIST = listOf("crew", "crew-scroll", 1, report.scrollCrewBy, report.scrollCrewTo);
const LISTS = [LOG_LIST, CREW_LIST];
// The list whose thumb is dragged. null = no drag.
let dragging = null;

// The two arrows of the broken parts, by their data-status, with the rows each press scrolls.
const ARROWS = { "broken-up": -1, "broken-down": 1 };
// The broken parts of the right column, for the controls. null until the window was shown.
let brokenList = null;
// The arrow under the mouse, or null.
let hoveredArrow = null;

/** Writes a word, or the no-data text in its grey. */
function word(piece, text) {
  write([piece.el], text ?? NO_DATA_TEXT);
  setStyle([piece.el], "fill", text === undefined ? NO_DATA_COLOUR : piece.fill);
}

/** A number box that is as wide as its number: the box with its left and right edge as drawn, and the number in it. */
function hugOf(boxEl, valueEl) {
  const drawn = rectOf(boxEl);
  return { box: boxEl, value: textOf(valueEl), x: drawn.x, right: drawn.x + drawn.w };
}

/** The width of a number box for the number that stands in it now, in whole px. */
function widthOf(hug) {
  return Math.round(hug.value.el.getComputedTextLength() + BOX_PAD);
}

/**
 * Reads the vessel line and the last save. "type" keeps its drawn distance to the end of the name, and "parts" inside
 * it to the end of the type. "edge" is the word the part count ends before, "saved-none" stands for no save seen.
 */
export function readStatusTopPlot(el, read) {
  const parts = partsOf(el);
  const one = (name) => parts(name)[0];
  return {
    names: [NAME, TYPE, PARTS, SAVED],
    read,
    name: textOf(one("name")),
    nameX: Number(one("name").getAttribute("x")),
    type: parts("type"),
    typeWord: textOf(one("type-word")),
    count: parts("parts"),
    countHug: hugOf(one("parts-box"), one("parts-value")),
    edge: Number(one("edge").getAttribute("x")),
    savedSome: parts("saved-some"),
    savedNone: parts("saved-none"),
    savedLabel: parts("saved-label"),
    savedLabelX: Number(one("saved-label").getAttribute("x")),
    savedHug: hugOf(one("saved-box"), one("saved-value")),
    // How long the name and the type are as drawn, px: { name, type }. Measured at the first paint, before they go.
    drawn: null,
    show: paintTop,
  };
}

/** The name with as many characters cut off its end as it takes to make it this much shorter, px. */
function cutBy(name, length, over) {
  const cut = Math.ceil(over / (length / name.length));
  return name.slice(0, Math.max(name.length - cut - 1, 0)).trimEnd() + DOTS;
}

function paintVessel(view) {
  const name = view.read(NAME);
  const count = view.read(PARTS);
  view.drawn ??= { name: view.name.el.getComputedTextLength(), type: view.typeWord.el.getComputedTextLength() };
  const hug = view.countHug;

  word(view.typeWord, view.read(TYPE));
  const typeShift = Math.round(view.typeWord.el.getComputedTextLength() - view.drawn.type);
  word(hug.value, count === undefined ? undefined : String(count));
  const width = widthOf(hug);
  set([hug.box], "width", width);
  set([hug.value.el], "x", hug.x + width - BOX_PAD / 2);

  word(view.name, name);
  let length = view.name.el.getComputedTextLength();
  // Where the part count ends with the whole name in front of it, against where it may end.
  const over = hug.x + width + typeShift + Math.round(length - view.drawn.name) - (view.edge - NAME_CLEAR);
  if (over > 0 && name !== undefined && name.length > 0) {
    write([view.name.el], cutBy(name, length, over));
    length = view.name.el.getComputedTextLength();
  }
  set(view.type, "transform", `translate(${Math.round(length - view.drawn.name)},0)`);
  set(view.count, "transform", `translate(${typeShift},0)`);
}

function paintSaved(view) {
  const saved = view.read(SAVED);
  display(view.savedSome, saved !== undefined);
  display(view.savedNone, saved === undefined);
  if (saved === undefined) return;
  const hug = view.savedHug;
  write([hug.value.el], saved);
  // The box grows to the left: the age and the word behind it stay where they are.
  const width = widthOf(hug);
  set([hug.box], "x", hug.right - width);
  set([hug.box], "width", width);
  set(view.savedLabel, "x", px(view.savedLabelX + hug.right - width - hug.x));
}

function paintTop(view) {
  paintVessel(view);
  paintSaved(view);
}

/** One row of the log: its pieces, and the middle of its height in the window, px. */
function readRow(el) {
  const parts = partsOf(el);
  const one = (name) => parts(name)[0];
  return {
    el,
    y: Number(one("mark-dot").getAttribute("cy")),
    dot: parts("mark-dot"),
    diamond: parts("mark-diamond"),
    // The inside of the two marks as drawn.
    hollow: one("mark-dot").style.fill,
    stamp: parts("stamp"),
    ago: textOf(one("ago")),
    event: parts("event"),
    kind: parts("kind"),
    text: parts("text"),
    textX: Number(one("text").getAttribute("x")),
    numberBox: parts("number-box"),
    number: parts("number"),
    quick: parts("quick"),
    thin: parts("thin"),
    thinGround: parts("thin-ground"),
    thinWord: parts("thin-word"),
    // The words the row was last laid out for.
    laid: null,
  };
}

/**
 * The scroll bar of a list: "scroll" is the bar, "scroll-area" where the mouse takes hold of it and "thumb" its thumb,
 * with the colours data-color-off and data-color-hover.
 */
function barOf(parts) {
  return {
    scroll: parts("scroll"),
    area: rectOf(parts("scroll-area")[0]),
    thumb: parts("thumb"),
    // Where the thumb stands: { y, h } in px of the window. null = the scroll bar is not shown.
    place: null,
  };
}

/**
 * Reads the log. The rows are used from the top, the spare ones are hidden. The group carries the colour of each tone as
 * data-color-white, -blue, -good, -amber and -red, and the colour of a plain dot on the rail as data-color-line.
 */
export function readStatusLogPlot(el, read) {
  const parts = partsOf(el);
  const one = (name) => parts(name)[0];
  const colourOf = (name) => el.getAttribute(`data-color-${name}`);
  LOG_LIST.bar = barOf(parts);
  return {
    names: [LOG],
    read,
    rows: parts("row").map(readRow),
    tones: Object.fromEntries(["white", "blue", "good", "amber", "red"].map((tone) => [tone, colourOf(tone)])),
    lineColour: colourOf("line"),
    range: textOf(one("range")),
    empty: parts("empty"),
    since: parts("since"),
    sinceLines: parts("since-lines"),
    sinceLinesX: Number(one("since-lines").getAttribute("x")),
    sinceHug: hugOf(one("since-box"), one("since-value")),
    rail: parts("rail"),
    railX: one("mark-dot").getAttribute("cx"),
    bracket: parts("bracket"),
    // How long the range is as drawn, px. Measured at the first paint, before it goes.
    rangeDrawn: null,
    show: paintLog,
  };
}

/** The words of an event, with the number that stands in a box of its own inside them. */
function layEvent(row, shown) {
  write(row.text, shown.text);
  const boxed = shown.boxed !== undefined;
  display(row.numberBox, boxed);
  display(row.number, boxed);
  if (!boxed) return;
  const char = row.text[0].getComputedTextLength() / shown.text.length;
  const x = row.textX + shown.boxed.at * char;
  write(row.number, shown.boxed.digits);
  set(row.number, "x", px(x));
  set(row.numberBox, "x", Math.round(x - NUMBER_PAD / 2));
  set(row.numberBox, "width", Math.round(shown.boxed.digits.length * char + NUMBER_PAD));
}

function paintRow(view, row, shown) {
  display([row.el], shown !== undefined);
  if (shown === undefined) return;
  write(row.stamp, shown.stamp);
  word(row.ago, shown.ago);
  display(row.event, shown.form === "event");
  display(row.quick, shown.form === "quick");
  display(row.thin, shown.form === "thin");
  display(row.dot, shown.mark === "dot");
  display(row.diamond, shown.mark === "diamond");
  // A caution and a warning have their colour on the rail too. Every other dot is plain.
  const loud = shown.tone === "amber" || shown.tone === "red";
  if (shown.mark === "dot") setStyle(row.dot, "stroke", loud ? view.tones[shown.tone] : view.lineColour);
  if (shown.mark === "diamond") setStyle(row.diamond, "stroke", view.tones[shown.tone]);
  // The mark of a warning is filled, that of a caution is a ring.
  if (shown.mark !== undefined) setStyle(row[shown.mark], "fill", shown.tone === "red" ? view.tones.red : row.hollow);

  // Measuring a text makes the browser lay the page out, so a row is laid out only when its words changed.
  const words = `${shown.form} ${shown.text}`;
  if (shown.form === "event") {
    write(row.kind, shown.kind);
    setStyle(row.kind, "fill", view.tones[shown.tone]);
    if (words !== row.laid) layEvent(row, shown);
  } else if (shown.form === "thin" && words !== row.laid) {
    write(row.thinWord, shown.text);
    set(row.thinGround, "width", Math.round(row.thinWord[0].getComputedTextLength() + THIN_PAD));
  }
  row.laid = words;
}

/** "since the save 5 lines": behind the range of the head, with a box as wide as its number. */
function paintSince(view, since) {
  display(view.since, since !== undefined);
  if (since === undefined) return;
  const hug = view.sinceHug;
  write([hug.value.el], String(since));
  const width = widthOf(hug);
  set([hug.box], "width", width);
  set([hug.value.el], "x", hug.x + width - BOX_PAD / 2);
  set(view.sinceLines, "x", px(view.sinceLinesX + width - (hug.right - hug.x)));
  set(view.since, "transform", `translate(${Math.round(view.range.el.getComputedTextLength() - view.rangeDrawn)},0)`);
}

function paintRail(view, rail) {
  display(view.rail, rail !== null);
  if (rail !== null) set(view.rail, "d", `M ${view.railX},${view.rows[rail.from].y} V ${view.rows[rail.to].y}`);
}

/** The bracket from the first to the last of its rows in sight. An end that is out of sight has no hook. */
function paintBracket(view, bracket) {
  display(view.bracket, bracket !== null);
  if (bracket === null) return;
  const top = view.rows[bracket.from].y - BRACKET_PAST;
  const bottom = view.rows[bracket.to].y + BRACKET_PAST;
  const from = bracket.openTop ? `M ${BRACKET_SPINE},${top}` : `M ${BRACKET_HOOK},${top} H ${BRACKET_SPINE}`;
  set(view.bracket, "d", `${from} V ${bottom}${bracket.openBottom ? "" : ` H ${BRACKET_HOOK}`}`);
}

/** Lights the thumb of a list while the pointer is on its scroll bar or drags it. */
function paintThumb(list) {
  const lit = list.hovered || list.grab !== null;
  for (const el of list.bar.thumb) el.style.fill = el.getAttribute(lit ? "data-color-hover" : "data-color-off");
}

/**
 * The scroll bar of a list: shown while it has more lines than rows, its thumb as long as the share of them in sight.
 * @param {{size: number, at: number}|null} thumb  shares of the track and of the thumb's way. null = every line fits
 */
function paintScroll(list, thumb) {
  const bar = list.bar;
  display(bar.scroll, thumb !== null);
  if (thumb === null) {
    bar.place = null;
    return;
  }
  const h = Math.max(THUMB_LEAST, Math.round(bar.area.h * thumb.size));
  bar.place = { y: bar.area.y + Math.round((bar.area.h - h) * thumb.at), h };
  set(bar.thumb, "y", bar.place.y);
  set(bar.thumb, "height", h);
  paintThumb(list);
}

function paintLog(view) {
  const log = view.read(LOG);
  const live = log?.live === true;
  const rows = live ? log.rows : [];
  view.rangeDrawn ??= view.range.el.getComputedTextLength();
  word(view.range, live ? log.range : undefined);
  view.rows.forEach((row, at) => paintRow(view, row, rows[at]));
  display(view.empty, live && rows.length === 0);
  paintSince(view, live ? log.since : undefined);
  paintRail(view, live ? log.rail : null);
  paintBracket(view, live ? log.bracket : null);
  paintScroll(LOG_LIST, live ? log.thumb : null);
}

/**
 * Reads the signal path home: "chain", or "nodata" and "off" in its place. "line" is the whole line, "cut" a path that
 * ends short. "head" and "relay" are pools of arrow heads and diamonds, drawn at x = 0 and moved along the line.
 */
export function readStatusPathPlot(el, read) {
  const parts = partsOf(el);
  const one = (name) => parts(name)[0];
  const own = rectOf(one("own"));
  return {
    names: [PATH],
    read,
    nodata: parts("nodata"),
    off: parts("off"),
    chain: parts("chain"),
    line: parts("line"),
    cut: parts("cut"),
    heads: parts("head"),
    relays: parts("relay"),
    // The ring and the station's name: each has its colour with a path home as data-color-on, without as data-color-off.
    ring: parts("ring"),
    ringDot: parts("ring-dot"),
    station: wordOf(one("station")),
    word: wordOf(one("word")),
    nameLow: wordOf(one("name-low")),
    nameHigh: wordOf(one("name-high")),
    // The line runs from the middle of the vessel's box to the middle of the ring, px.
    from: own.x + own.w / 2,
    to: Number(one("ring").getAttribute("cx")),
    // The left edge of the column, px.
    left: Number(one("title").getAttribute("x")),
    show: paintPath,
  };
}

/** Writes a word centred on a place, moved sideways until it lies between left and right, and cut to that room. */
function centre(word, text, middle, left, right) {
  const shown = fit(text, lettersIn(right - left, word.size));
  const half = wideOf(shown.length, word.size) / 2;
  write([word.el], shown);
  set([word.el], "x", px(clamp(middle, left + half, right - half)));
}

/**
 * The path with its relays. What stands under the line ends short of the station's name. One relay has its name under
 * its diamond, or over the line when the station's name is in the way; of two the second stands over the line.
 */
function paintChain(view, path) {
  const { from, to, left, station, nameLow, nameHigh } = view;
  const hop = (to - from) / (path.marks + 1);
  view.relays.forEach((el, at) => {
    display([el], at < path.marks);
    if (at < path.marks) set([el], "transform", `translate(${px(from + hop * (at + 1))},0)`);
  });
  view.heads.forEach((el, at) => {
    display([el], at <= path.marks);
    if (at <= path.marks) set([el], "transform", `translate(${px(from + hop * (at + 0.5) + HEAD_LEAD)},0)`);
  });

  const name = fit(path.station, STATION_LETTERS);
  write([station.el], name);
  const room = station.x - wideOf(name.length, station.size) - NAME_CLEAR;
  const word = path.marks === 0 ? DIRECT : path.count;
  display([view.word.el], word !== undefined);
  if (word !== undefined) centre(view.word, word, (from + to) / 2, left, room);

  const names = path.names;
  const under = names.length === 2 || (names.length === 1 && from + hop + wideOf(names[0].length, nameLow.size) / 2 <= room);
  const over = names.length === 2 || (names.length === 1 && !under);
  display([nameLow.el], under);
  display([nameHigh.el], over);
  if (under) centre(nameLow, names[0], from + hop, left, room);
  if (over) centre(nameHigh, names[names.length - 1], from + hop * names.length, left, station.x);
}

function paintPath(view) {
  const path = view.read(PATH);
  const drawn = path !== undefined && path.form !== "off";
  display(view.nodata, path === undefined);
  display(view.off, path?.form === "off");
  display(view.chain, drawn);
  if (!drawn) return;
  const home = path.form === "chain";
  display(view.line, home);
  display(view.cut, !home);
  colour(view.ring, "stroke", home);
  colour([...view.ringDot, view.station.el], "fill", home);
  if (home) {
    paintChain(view, path);
    return;
  }
  write([view.station.el], HOME);
  display([...view.relays, ...view.heads, view.word.el, view.nameLow.el, view.nameHigh.el], false);
}

/** Reads the SAS lamps: per mode a look "lit" and a look "unlit", in the order of the game's modes. */
export function readStatusSasPlot(el, read) {
  const parts = partsOf(el);
  return { names: [SAS], read, nodata: parts("nodata"), lamps: parts("lamps"), lit: parts("lit"), unlit: parts("unlit"), show: paintSas };
}

function paintSas(view) {
  const sas = view.read(SAS);
  display(view.nodata, sas === undefined);
  display(view.lamps, sas !== undefined);
  if (sas === undefined) return;
  view.lit.forEach((el, at) => display([el], sas[at] === true));
  view.unlit.forEach((el, at) => display([el], sas[at] !== true));
}

/**
 * Shows a list in its rows, from the top. "empty" says that it has nothing, "nodata" stands for no data.
 * @param {boolean} live  false = no data
 * @param {(row: object, item: object) => void} paintRow  writes one item into one row
 * @returns {number} the rows the list takes, one at least
 */
function paintList(list, live, items, paintRow) {
  display(list.nodata, !live);
  display(list.empty, live && items.length === 0);
  list.rows.forEach((row, at) => {
    display([row.el], at < items.length);
    if (at < items.length) paintRow(row, items[at]);
  });
  return Math.max(1, Math.min(items.length, list.rows.length));
}

/** The rows of a list with what readRow makes of each, and its two looks without rows. */
function rowsOf(el, readRow) {
  const parts = partsOf(el);
  return { el, nodata: parts("nodata"), empty: parts("empty"), rows: parts("row").map((rowEl) => readRow(rowEl, partsOf(rowEl))) };
}

/**
 * Reads the crew. A row has "name", "job" and "place", the part the kerbal sits in, and "end", which holds the place
 * and the level marks: per level a "pip-on" and a "pip-off".
 */
export function readStatusCrewPlot(el, read) {
  CREW_LIST.bar = barOf(partsOf(el));
  return {
    names: [CREW],
    read,
    ...rowsOf(el, (rowEl, parts) => ({
      el: rowEl,
      name: wordOf(parts("name")[0]),
      job: wordOf(parts("job")[0]),
      place: wordOf(parts("place")[0]),
      end: parts("end"),
      pipsOn: parts("pip-on"),
      pipsOff: parts("pip-off"),
      // The left edge of the level marks, px.
      pipsX: Number(parts("pip-on")[0].getAttribute("x")),
    })),
    show: paintCrew,
  };
}

/** One kerbal: name and level, under them job and part. shift: how far the scroll bar pushes the row's end left, px. */
function paintKerbal(row, kerbal, shift) {
  const { name, job, place } = row;
  set(row.end, "transform", `translate(${-shift},0)`);
  write([name.el], fit(kerbal.name, lettersIn(row.pipsX - shift - NAME_GAP - name.x, name.size)));
  write([job.el], kerbal.job);
  const room = place.x - shift - PLACE_GAP - job.x - wideOf(kerbal.job.length, job.size);
  write([place.el], fit(kerbal.part, lettersIn(room, place.size)));
  row.pipsOn.forEach((el, at) => display([el], at < kerbal.level));
  row.pipsOff.forEach((el, at) => display([el], at >= kerbal.level));
}

function paintCrew(view) {
  const crew = view.read(CREW);
  const live = crew?.live === true;
  const shift = live && crew.thumb !== null ? BAR_ROOM : 0;
  paintList(view, live, live ? crew.rows : [], (row, kerbal) => paintKerbal(row, kerbal, shift));
  paintScroll(CREW_LIST, live ? crew.thumb : null);
}

/** A number box that grows to the right with its number: the box, the number in it and the size of its digits. */
function countOf(parts) {
  const box = parts("count-box");
  const value = parts("count-value")[0];
  return { box, value: textOf(value), size: parseFloat(value.style.fontSize), x: Number(box[0].getAttribute("x")) };
}

/** Writes a count into its box, or the no-data text, and makes the box as wide as what stands in it. */
function paintCount(count, number) {
  word(count.value, number === undefined ? undefined : String(number));
  const width = Math.round(wideOf(count.value.el.textContent.length, count.size) + BOX_PAD);
  set(count.box, "width", width);
  set([count.value.el], "x", count.x + width - BOX_PAD / 2);
}

/**
 * Reads the right column: the groups "alarms", "broken", "near" and "career", each drawn right under a full one above
 * it. The broken parts have their two arrows, by data-status, each with "box" and "arrow".
 */
export function readStatusSidePlot(el, read) {
  const group = (name) => el.querySelector(`[data-part="${name}"]`);
  const alarms = rowsOf(group("alarms"), (rowEl, parts) => ({ el: rowEl, left: parts("left"), name: wordOf(parts("name")[0]) }));
  const broken = rowsOf(group("broken"), (rowEl, parts) => ({
    el: rowEl,
    part: wordOf(parts("part")[0]),
    kind: wordOf(parts("kind")[0]),
  }));
  // boxX: the left edge of the box of the distance, px.
  const near = rowsOf(group("near"), (rowEl, parts) => ({
    el: rowEl,
    name: wordOf(parts("name")[0]),
    boxX: Number(parts("box")[0].getAttribute("x")),
  }));
  brokenList = {
    ...broken,
    count: countOf(partsOf(broken.el)),
    arrows: Object.keys(ARROWS).map((mark) => {
      const arrowEl = broken.el.querySelector(`[data-status="${mark}"]`);
      const parts = partsOf(arrowEl);
      return { el: arrowEl, up: ARROWS[mark] < 0, box: parts("box")[0], head: parts("arrow")[0] };
    }),
    // What the list can do now: { shown, up, down }. null until it was painted.
    can: null,
  };
  return {
    names: [ALARMS, BROKEN, NEAR, CAREER],
    read,
    alarms,
    broken: brokenList,
    near: { ...near, count: countOf(partsOf(near.el)), more: partsOf(near.el)("more") },
    career: group("career"),
    // The right edge of the column, px: where the kind of a broken part ends.
    right: broken.rows[0].kind.x,
    // From one row of a list to the next, px.
    pitch: Number(alarms.rows[1].name.el.getAttribute("y")) - Number(alarms.rows[0].name.el.getAttribute("y")),
    show: paintSide,
  };
}

/** The two arrows of the broken parts: shown while there are more parts than rows. One that cannot scroll is an outline. */
function paintArrows(broken) {
  for (const arrow of broken.arrows) {
    display([arrow.el], broken.can.shown);
    const usable = arrow.up ? broken.can.up : broken.can.down;
    const mark = usable ? "data-color-off" : "data-color-gone";
    arrow.box.style.fill = arrow.box.getAttribute(usable ? "data-color-off" : "data-color-gone-fill");
    arrow.box.style.stroke = arrow.box.getAttribute(hoveredArrow === arrow.el && usable ? "data-color-hover" : mark);
    arrow.head.style.stroke = arrow.head.getAttribute(mark);
  }
}

/** The broken parts: their count, each with its kind behind it, and the arrows. Returns the rows they take. */
function paintBroken(view, broken) {
  const live = broken?.live === true;
  const list = view.broken;
  paintCount(list.count, live ? broken.count : undefined);
  list.can = { shown: live && broken.thumb !== null, up: live && broken.up, down: live && broken.down };
  paintArrows(list);
  return paintList(list, live, live ? broken.rows : [], (row, item) => {
    write([row.kind.el], item.kind);
    const room = view.right - wideOf(item.kind.length, row.kind.size) - KIND_GAP - row.part.x;
    write([row.part.el], fit(item.part, lettersIn(room, row.part.size)));
  });
}

/** The vessels nearby: their count, the names of the nearest, and how many more there are. Returns the rows they take. */
function paintNear(view, near) {
  const live = near?.live === true;
  const list = view.near;
  paintCount(list.count, live ? near.count : undefined);
  display(list.more, live && near.more > 0);
  if (live) write(list.more, `+ ${near.more} more`);
  return paintList(list, live, live ? near.names : [], (row, name) => {
    write([row.name.el], fit(name, lettersIn(row.boxX - NAME_CLEAR - row.name.x, row.name.size)));
  });
}

function paintSide(view) {
  const alarms = view.read(ALARMS);
  const live = alarms?.live === true;
  const alarmRows = paintList(view.alarms, live, live ? alarms.rows : [], (row, alarm) => {
    write(row.left, alarm.left);
    write([row.name.el], fit(alarm.name, lettersIn(view.right - row.name.x, row.name.size)));
  });
  const brokenRows = paintBroken(view, view.read(BROKEN));
  const nearRows = paintNear(view, view.read(NEAR));

  // Each group stands right under the one above it: it moves up by the rows that one leaves empty.
  let up = (view.alarms.rows.length - alarmRows) * view.pitch;
  set([view.broken.el], "transform", `translate(0,${-up})`);
  up += (view.broken.rows.length - brokenRows) * view.pitch;
  set([view.near.el], "transform", `translate(0,${-up})`);
  up += (view.near.rows.length - nearRows) * view.pitch;
  set([view.career], "transform", `translate(0,${-up})`);
  display([view.career], view.read(CAREER) === true);
}

/** Reads the row of keys: per "key" the piece "one" for one line of words, two pieces "two" for two lines, and "none". */
export function readStatusKeysPlot(el, read) {
  const keys = partsOf(el)("key").map((keyEl) => {
    const parts = partsOf(keyEl);
    return { none: parts("none"), one: parts("one"), two: parts("two") };
  });
  return { names: [KEYS], read, keys, show: paintKeys };
}

/** What each key fires. A key that fires nothing has the two dashes of no data. */
function paintKeys(view) {
  const keys = view.read(KEYS);
  view.keys.forEach((key, at) => {
    const lines = keys?.[at] ?? null;
    display(key.none, lines === null);
    display(key.one, lines?.length === 1);
    display(key.two, lines?.length === 2);
    if (lines === null) return;
    if (lines.length === 1) write(key.one, lines[0]);
    else key.two.forEach((el, line) => write([el], lines[line]));
  });
}

/**
 * Lights the thumb of the scroll bar under the mouse, or the arrow.
 * @param {Element|null} el  a [data-status] element, or null for none
 */
export function hoverControl(el) {
  const mark = el?.getAttribute("data-status");
  for (const list of LISTS) {
    const on = mark === list.scroll;
    if (on === list.hovered) continue;
    list.hovered = on;
    if (list.bar !== null) paintThumb(list);
  }
  const arrow = ARROWS[mark] === undefined ? null : el;
  if (arrow === hoveredArrow) return;
  hoveredArrow = arrow;
  if (brokenList !== null && brokenList.can !== null) paintArrows(brokenList);
}

/** A click on a control. An arrow scrolls the broken parts by a row; a press on a scroll bar has moved its list already. */
export function clickControl(el, refresh) {
  const by = ARROWS[el.getAttribute("data-status")];
  if (by !== undefined && report.scrollBrokenBy(by)) refresh();
}

/**
 * The mouse wheel over a list or its scroll bar.
 * @param {number} delta     how far the wheel turned, more than 0 = down, towards older lines
 * @param {boolean} inLines  true = delta counts lines, false = px
 * @param {() => void} refresh  repaints the window at once
 */
export function wheelControl(el, delta, inLines, refresh) {
  const mark = el.getAttribute("data-status");
  const list = LISTS.find((candidate) => candidate.ground === mark || candidate.scroll === mark);
  if (list === undefined) return;
  list.rest += inLines ? delta : delta * list.notch / WHEEL_NOTCH_PX;
  const by = Math.trunc(list.rest);
  list.rest -= by;
  if (by !== 0 && list.by(by)) refresh();
}

/**
 * The mouse button goes down on a control. On a scroll bar a drag begins: on the thumb the pointer keeps hold of the
 * place it took it by, beside it the middle of the thumb comes to the pointer.
 * @param {{x: number, y: number}} point  the pointer, in px of the window
 * @returns {boolean} true when a drag began: dragControl() gets the pointer until releaseControl()
 */
export function pressControl(el, point, refresh) {
  const mark = el.getAttribute("data-status");
  const list = LISTS.find((candidate) => candidate.scroll === mark);
  const thumb = list?.bar?.place ?? null;
  if (thumb === null) return false;
  list.grab = point.y >= thumb.y && point.y <= thumb.y + thumb.h ? point.y - thumb.y : thumb.h / 2;
  dragging = list;
  paintThumb(list);
  dragControl(point, refresh);
  return true;
}

/** The pointer moved in a drag of a scroll bar: its list goes to where the thumb is held. */
export function dragControl(point, refresh) {
  const { area, place } = dragging.bar;
  if (place === null) return;
  const way = area.h - place.h;
  if (way > 0 && dragging.to((point.y - dragging.grab - area.y) / way)) refresh();
}

/** The drag is over. */
export function releaseControl() {
  dragging.grab = null;
  paintThumb(dragging);
  dragging = null;
}
