// The pictures of the SCI window: the header with the two page keys, the table of HERE with what stands under it, the
// list of RESULTS with the line of the sending, and the keys. It draws from the model (science.js) and hands it the
// clicks. The two antenna keys are POWER's: they go to charge.js.

import { NO_DATA_COLOUR, NO_DATA_TEXT } from "./constants.js";
import * as charge from "./charge.js";
import { pointsText } from "./experiments.js";
import { fit } from "./logbook.js";
import * as science from "./science.js";
import { colour, display, lettersIn, partsOf, rectOf, set, setStyle, wideOf, wordOf, write } from "./svg.js";

// What the pictures are drawn from: fields of science.update(), and POWER's strip of keys for the two of the antennas.
const PAGE = "kfd.sci.page";
const SCIENCE = "kfd.sci.science";
const HEAD = "kfd.sci.head";
const HERE = "kfd.sci.here";
const FOOT = "kfd.sci.foot";
const LIST = "kfd.sci.list";
const SENDING = "kfd.sci.sending";
const SHARE = "kfd.sci.share";
const STRIP = "kfd.power.strip";

// The header. The tag of the situation starts this far behind the body's name and is this much wider than its word,
// "Biome" stands this far behind the tag and the biome's name this far behind "Biome", px.
const TAG_GAP = 12;
const TAG_PAD = 16;
const BIOME_GAP = 22;
const BIOME_NAME_GAP = 10;
// The biome's name ends at least this far left of the page keys, px.
const BIOME_CLEAR = 12;

// The table of HERE. From one column of cells to the next, and from one row to the next, px.
const COLUMN_STEP = 62;
const ROW_PITCH = 27;
// With fewer rows than the table has, the lit column ends this far under the last row, px.
const BAND_PAST = 4;
// A kind's name ends at least this far left of its first cell, and its count stands this far behind the name, px.
const NAME_CLEAR = 6;
const COUNT_GAP = 8;
// The fill of a cell or of a bar starts this far inside the middle of its frame's line, px: half that line.
const FRAME_HALF = 1.5;

// The list of RESULTS. From one line to the next, and the room over a head that is not the top line, px.
const LINE_PITCH = 26;
const GROUP_GAP = 4;
// The words behind the count of a group start this far behind it, px.
const CAPTION_GAP = 12;
// In a row the name and the biome each end at least this far left of what stands behind them, px.
const RESULT_CLEAR = 8;
const BIOME_END_CLEAR = 6;
// From may end this close to the place of the biome, px, so the 17 letters of "Kerbin flying low" stay whole. The biome
// then starts at least FROM_GAP behind it: in such a row it stands a few px right of its column.
const FROM_CLEAR = 4;
const FROM_GAP = 8;
// The line of the sending: the bar stands this far behind the name and the percent this far behind the bar, px. What
// follows starts this far behind the start of the percent: the room of "100 %" and a small gap.
const BAR_GAP = 12;
const PERCENT_GAP = 8;
const THEN_AFTER = 54;
// What a result waits for stands this far behind its name, px.
const WAITS_GAP = 14;

// The characters a number box holds: those of a row of HERE and under it, of a row of RESULTS, and of a group's head.
const HERE_CHARS = 5;
const RESULT_CHARS = 6;
const GROUP_CHARS = 7;

// COLLECT ALL is this much wider when it carries a count, px.
const COUNT_ROOM = 18;

// The pictures as read from the drawing, null before SCI was first shown.
let pagesView = null;
let hereView = null;
let footView = null;
let listView = null;
let sendView = null;
// The control under the mouse, null = none.
let hovered = null;
// Every key by its element, with the state it was last painted in.
const buttons = new Map();

/** Writes a number, or the two dashes of no data in their grey. mark: the mark of the piece that names its own colour. */
function writeNumber(el, text, mark = "data-color-on") {
  write([el], text ?? NO_DATA_TEXT);
  setStyle([el], "fill", text === undefined ? NO_DATA_COLOUR : el.getAttribute(mark));
}

// One key: its box and its word. Kept by its element, so a click finds the state it was painted in.
function readButton(el) {
  const button = { el, box: el.querySelector('[data-part="box"]'), text: el.querySelector('[data-part="text"]'), state: "gone" };
  buttons.set(el, button);
  return button;
}

// state: "on" = lit, "off" = it can be pressed, "gone" = the outline of a key that cannot be pressed.
function paintButton(button, state) {
  const mark = `data-color-${state}`;
  button.state = state;
  button.box.style.fill = button.box.getAttribute(state === "gone" ? "data-color-gone-fill" : mark);
  button.box.style.stroke = button.box.getAttribute(hovered === button.el && state !== "gone" ? "data-color-hover" : mark);
  button.text.style.fill = button.text.getAttribute(mark);
}

/** A key that carries a count behind its word while it has something to do, and is an outline without. */
function paintCounted(button, word, count, usable) {
  const live = usable && count > 0;
  write([button.text], live ? `${word} ${count}` : word);
  paintButton(button, live ? "off" : "gone");
}

/** COLLECT ALL: as paintCounted, and wider while it carries its count. wide, middle: its box and its word as drawn. */
function paintCollect(key, count, usable) {
  const live = usable && count > 0;
  paintCounted(key.button, "COLLECT ALL", count, usable);
  set([key.button.box], "width", key.wide + (live ? COUNT_ROOM : 0));
  set([key.button.text], "x", key.middle + (live ? COUNT_ROOM / 2 : 0));
}

function readCollect(el) {
  const button = readButton(el.querySelector('[data-sci="collect"]'));
  // Read from a mark of its own: the page changes the width the box is drawn with.
  const wide = Number(button.box.getAttribute("data-wide"));
  return { button, wide, middle: Number(button.box.getAttribute("x")) + wide / 2 };
}

/** The two arrow keys of a list with the words between which rows it stands, shown only while the list scrolls. */
function readScroll(parts, el, up, down) {
  return {
    all: parts("scroll"),
    span: parts("span"),
    up: readButton(el.querySelector(`[data-sci="${up}"]`)),
    down: readButton(el.querySelector(`[data-sci="${down}"]`)),
  };
}

function paintScroll(scroll, list) {
  display(scroll.all, list.scrolls === true);
  if (list.scrolls !== true) return;
  write(scroll.span, `${list.first} to ${list.last} of ${list.count}`);
  paintButton(scroll.up, list.up ? "off" : "gone");
  paintButton(scroll.down, list.down ? "off" : "gone");
}

function paintPages(view) {
  const page = view.read(PAGE);
  const science = view.read(SCIENCE);
  for (const each of view.pages) display([each], each.getAttribute("data-page") === page);
  for (const button of view.buttons) {
    const name = button.el.getAttribute("data-show");
    // A game without science has no results to go to. HERE stays lit: its page says why.
    if (name === "results") paintButton(button, science === false ? "gone" : page === name ? "on" : "off");
    else paintButton(button, page === "results" ? "off" : "on");
  }
}

/**
 * Reads the pages: the two keys, which carry data-show, and the three page groups, which carry data-page.
 * @param {SVGGElement} el  the group with data-plot="sci-pages"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readSciPagesPlot(el, read) {
  pagesView = {
    names: [PAGE, SCIENCE],
    read,
    pages: [...el.querySelectorAll("[data-page]")],
    buttons: [...el.querySelectorAll('[data-sci="page"]')].map(readButton),
    show: paintPages,
  };
  return pagesView;
}

function paintHead(view) {
  const head = view.read(HEAD);
  const live = head?.live === true;
  writeNumber(view.body.el, live ? head.body : undefined);
  display(view.tag, live);
  display(view.biomeAll, live && head.biome !== "");
  if (!live) return;

  // Whole px, so the edges of the tag stay sharp.
  const tagX = Math.round(view.body.x + wideOf(head.body.length, view.body.size) + TAG_GAP);
  const tagWide = Math.round(wideOf(head.situation.length, view.tagWord.size) + TAG_PAD);
  set(view.tagBox, "x", tagX);
  set(view.tagBox, "width", tagWide);
  set([view.tagWord.el], "x", tagX + TAG_PAD / 2);
  write([view.tagWord.el], head.situation);

  const labelX = tagX + tagWide + BIOME_GAP;
  const nameX = Math.round(labelX + wideOf(view.label.el.textContent.length, view.label.size) + BIOME_NAME_GAP);
  set([view.label.el], "x", labelX);
  set([view.biome.el], "x", nameX);
  write([view.biome.el], fit(head.biome, lettersIn(view.edge - BIOME_CLEAR - nameX, view.biome.size)));
}

/**
 * Reads the header: "body", the tag as "tag-box" and "tag-word", and "biome-label" with "biome". The biome's name ends
 * before "edge", the first page key.
 */
export function readSciHeadPlot(el, read) {
  const parts = partsOf(el);
  return {
    names: [HEAD],
    read,
    body: wordOf(parts("body")[0]),
    tag: [...parts("tag-box"), ...parts("tag-word")],
    tagBox: parts("tag-box"),
    tagWord: wordOf(parts("tag-word")[0]),
    biomeAll: [...parts("biome-label"), ...parts("biome")],
    label: wordOf(parts("biome-label")[0]),
    biome: wordOf(parts("biome")[0]),
    edge: Number(el.getAttribute("data-edge")),
    show: paintHead,
  };
}

// One cell: what is still to gain as its green part, what a result on board covers as its white part.
function paintCell(cell, value) {
  const works = value.left !== undefined;
  display(cell.dash, !works);
  display(cell.frame, works);
  display(cell.ticks, works && value.biome);
  const held = works ? Math.min(value.held ?? 0, value.left) : 0;
  const left = works ? value.left - held : 0;
  display(cell.held, held > 0);
  display(cell.left, left > 0);
  if (!works) return;
  set(cell.held, "width", cell.wide * held);
  set(cell.left, "x", cell.x + cell.wide * held);
  set(cell.left, "width", cell.wide * left);
  // An empty frame is done: it goes grey.
  colour([...cell.frame, ...cell.ticks], "stroke", value.left > 0);
}

function readCell(el) {
  const parts = partsOf(el);
  const frame = rectOf(parts("frame")[0]);
  return {
    dash: parts("dash"), held: parts("held"), left: parts("left"), frame: parts("frame"), ticks: parts("ticks"),
    x: frame.x + FRAME_HALF, wide: frame.w - 2 * FRAME_HALF,
  };
}

// The end of a row: RUN as a key or as an outline, SEND, or the word EVA or USED.
function paintRowKey(place, key) {
  display([place.run.el], key === "run" || key === "blocked");
  display([place.send.el], key === "send");
  display(place.eva, key === "eva");
  display(place.used, key === "used");
  paintButton(place.run, key === "run" ? "off" : "gone");
  paintButton(place.send, key === "send" ? "off" : "gone");
}

function paintRow(place, row, cellsX) {
  const tone = `data-color-${row.tone}`;
  const counted = row.count > 1;
  const count = counted ? `x${row.count}` : "";
  const room = cellsX - NAME_CLEAR - place.name.x - (counted ? COUNT_GAP + wideOf(count.length, place.count.size) : 0);
  const name = fit(row.name, lettersIn(room, place.name.size));
  write([place.name.el], name);
  setStyle([place.name.el], "fill", place.name.el.getAttribute(tone));
  display([place.count.el], counted);
  write([place.count.el], count);
  set([place.count.el], "x", Math.round(place.name.x + wideOf(name.length, place.name.size) + COUNT_GAP));

  place.cells.forEach((cell, at) => paintCell(cell, row.cells[at]));
  writeNumber(place.home, pointsText(row.home, HERE_CHARS), tone);
  writeNumber(place.sent, pointsText(row.sent, HERE_CHARS), tone);
  write([place.note], row.note);
  setStyle([place.note], "fill", place.note.getAttribute(tone));

  display([place.switch.el], row.switchOn !== undefined);
  write([place.switch.text], row.switchOn ? "ON" : "OFF");
  paintButton(place.switch, row.switchOn ? "on" : "off");
  paintRowKey(place, row.key);
}

// The column the vessel is in: its head goes white and the band behind it runs from the heads to the sums.
function paintColumn(view, here) {
  const live = here.live === true;
  display(view.band, live);
  view.heads.forEach((words, at) => colour(words, "fill", live && at === here.column));
  write(view.now, live ? here.now : "");
  if (!live) return;
  set(view.band, "x", view.bandX + COLUMN_STEP * here.column);
  // A table that is not full leaves the room between its last row and the sums free.
  const full = here.rows.length >= view.rows.length;
  set(view.bandTop, "height", full ? view.bandTall : view.rowsTop + ROW_PITCH * here.rows.length + BAND_PAST - view.bandY);
}

function paintHere(view) {
  const here = view.read(HERE) ?? {};
  const live = here.live === true;
  const shown = live ? here.rows : [];
  paintColumn(view, here);
  paintScroll(view.scroll, live ? { ...here, count: here.kinds } : {});
  display(view.empty, live && here.kinds === 0);
  view.rows.forEach((place, at) => {
    display([place.el], at < shown.length);
    place.row = shown[at];
    if (at < shown.length) paintRow(place, shown[at], view.cellsX);
  });
}

// A row has "name", "count", six "cell", "home", "sent", "note", its three keys and the words "eva" and "used".
function readRow(el) {
  const parts = partsOf(el);
  const one = (name) => parts(name)[0];
  return {
    el,
    name: wordOf(one("name")),
    count: wordOf(one("count")),
    cells: parts("cell").map(readCell),
    home: one("home"),
    sent: one("sent"),
    note: one("note"),
    switch: readButton(el.querySelector('[data-sci="switch"]')),
    run: readButton(el.querySelector('[data-sci="run"]')),
    send: readButton(el.querySelector('[data-sci="send"]')),
    eva: parts("eva"),
    used: parts("used"),
    // The row of the model that was painted last. undefined = none.
    row: undefined,
  };
}

/**
 * Reads the table of HERE: "band-top" and "band-foot" behind the vessel's column, a "head" per column with its two
 * "word", "now", the group "scroll", "empty", and a "row" per row.
 */
export function readSciHerePlot(el, read) {
  const parts = partsOf(el);
  const bandTop = rectOf(parts("band-top")[0]);
  const rows = parts("row").map(readRow);
  hereView = {
    names: [HERE],
    read,
    band: [...parts("band-top"), ...parts("band-foot")],
    bandTop: parts("band-top"),
    // As drawn: behind the first column, from the heads down to the sums.
    bandX: Number(el.getAttribute("data-band-x")),
    bandY: bandTop.y,
    bandTall: Number(el.getAttribute("data-band-tall")),
    rowsTop: Number(el.getAttribute("data-rows-top")),
    cellsX: Number(el.getAttribute("data-cells-x")),
    heads: parts("head").map((head) => partsOf(head)("word")),
    now: parts("now"),
    scroll: readScroll(parts, el, "up", "down"),
    empty: parts("empty"),
    rows,
    show: paintHere,
  };
  return hereView;
}

function paintFoot(view) {
  const foot = view.read(FOOT) ?? {};
  const live = foot.live === true;
  view.open.forEach((el, at) => writeNumber(el, live && foot.open[at] !== undefined ? String(foot.open[at]) : undefined));
  writeNumber(view.openHome, pointsText(foot.openHome, HERE_CHARS));
  writeNumber(view.openSent, pointsText(foot.openSent, HERE_CHARS));
  writeNumber(view.board, live ? String(foot.board) : undefined);
  writeNumber(view.boardHome, pointsText(foot.boardHome, HERE_CHARS));
  writeNumber(view.boardSent, pointsText(foot.boardSent, HERE_CHARS));
  paintCounted(view.free, "SEND FREE", foot.free, live);
  paintCollect(view.collect, foot.collect, live && foot.canCollect);
  paintCounted(view.runAll, "RUN ALL NEW", foot.runNew, live);
  paintButton(view.auto, !live ? "gone" : foot.auto);
}

/**
 * Reads what stands under the table of HERE: six "open", "open-home", "open-sent", "board", "board-home", "board-sent"
 * and the four keys.
 */
export function readSciFootPlot(el, read) {
  const parts = partsOf(el);
  const one = (name) => parts(name)[0];
  const key = (name) => readButton(el.querySelector(`[data-sci="${name}"]`));
  footView = {
    names: [FOOT],
    read,
    open: parts("open"),
    openHome: one("open-home"),
    openSent: one("open-sent"),
    board: one("board"),
    boardHome: one("board-home"),
    boardSent: one("board-sent"),
    free: key("free"),
    collect: readCollect(el),
    runAll: key("runall"),
    auto: key("auto"),
    show: paintFoot,
  };
  return footView;
}

// The head of a group: its count, the words behind it, which follow the count, and its two sums.
function paintGroup(place, line) {
  write([place.count.el], String(line.count));
  set(place.caption, "x", Math.round(place.count.x + wideOf(String(line.count).length, place.count.size) + CAPTION_GAP));
  writeNumber(place.home, pointsText(line.home, GROUP_CHARS));
  writeNumber(place.sent, pointsText(line.sent, GROUP_CHARS));
}

// One result. A From that is too long is cut only where a biome stands behind it: without one it has the room of both.
function paintResult(place, line) {
  write([place.name.el], fit(line.name, lettersIn(place.from.x - RESULT_CLEAR - place.name.x, place.name.size)));
  const fromRoom = (line.biome === "" ? place.barX : place.biome.x) - FROM_CLEAR - place.from.x;
  const from = fit(line.from, lettersIn(fromRoom, place.from.size));
  const biomeX = Math.max(place.biome.x, Math.round(place.from.x + wideOf(from.length, place.from.size) + FROM_GAP));
  write([place.from.el], from);
  set([place.biome.el], "x", biomeX);
  write([place.biome.el], fit(line.biome, lettersIn(place.barX - BIOME_END_CLEAR - biomeX, place.biome.size)));

  display(place.kept, line.keeps > 0);
  set(place.kept, "width", place.barWide * Math.min(line.keeps ?? 0, 1));
  write([place.percent], line.keeps === undefined ? NO_DATA_TEXT : `${Math.round(line.keeps * 100)} %`);
  writeNumber(place.home, pointsText(line.home, RESULT_CHARS));
  writeNumber(place.sent, pointsText(line.sent, RESULT_CHARS));
  // A result the antenna has cannot be taken back.
  paintButton(place.keep, line.toSend ? (line.held ? "gone" : "off") : "on");
  paintButton(place.toSend, line.toSend ? "on" : "off");
}

function paintList(view) {
  const list = view.read(LIST) ?? {};
  const live = list.live === true;
  const lines = live ? list.lines : [];
  paintScroll(view.scroll, live ? { ...list, first: list.from, last: list.to, count: list.total } : {});
  display(view.title, !(live && list.scrolls));
  display(view.empty, live && list.total === 0);

  let y = 0;
  let rowAt = 0;
  const heads = new Set();
  lines.forEach((line, at) => {
    // A group that is not at the top stands a little off the rows before it.
    if (line.head && at > 0) y += GROUP_GAP;
    const place = line.head ? view.groups.find((group) => group.word === line.word) : view.rows[rowAt];
    set([place.el], "transform", `translate(0,${y})`);
    if (line.head) {
      heads.add(place);
      paintGroup(place, line);
    } else {
      rowAt += 1;
      place.line = line;
      paintResult(place, line);
    }
    y += LINE_PITCH;
  });
  for (const group of view.groups) display([group.el], heads.has(group));
  view.rows.forEach((place, at) => display([place.el], at < rowAt));
}

// The head of a group: data-group names its word, and it has "count", "caption", "home" and "sent".
function readGroup(el) {
  const parts = partsOf(el);
  return {
    el, word: el.getAttribute("data-group"), count: wordOf(parts("count")[0]), caption: parts("caption"),
    home: parts("home")[0], sent: parts("sent")[0],
  };
}

// A row has "name", "from", "biome", the bar as "frame" and "kept", "percent", "home", "sent" and its two keys.
function readResult(el) {
  const parts = partsOf(el);
  const one = (name) => parts(name)[0];
  const bar = rectOf(one("frame"));
  return {
    el,
    name: wordOf(one("name")),
    from: wordOf(one("from")),
    // Its column from a mark of its own: the page moves the biome of a row whose From is long.
    biome: { ...wordOf(one("biome")), x: Number(one("biome").getAttribute("data-column")) },
    kept: parts("kept"),
    barX: bar.x - FRAME_HALF,
    barWide: bar.w - 2 * FRAME_HALF,
    percent: one("percent"),
    home: one("home"),
    sent: one("sent"),
    keep: readButton(el.querySelector('[data-then="0"]')),
    toSend: readButton(el.querySelector('[data-then="1"]')),
    // The line of the model that was painted last. undefined = none.
    line: undefined,
  };
}

/**
 * Reads the list of RESULTS: "title", the word Result, which makes room for the group "scroll", "empty", two "group" and
 * a "row" per result. Groups and rows are drawn in the top line: the page moves each to the line it stands in.
 */
export function readSciListPlot(el, read) {
  const parts = partsOf(el);
  listView = {
    names: [LIST],
    read,
    title: parts("title"),
    scroll: readScroll(parts, el, "list-up", "list-down"),
    empty: parts("empty"),
    groups: parts("group").map(readGroup),
    rows: parts("row").map(readResult),
    show: paintList,
  };
  return listView;
}

// "Sending <name>" with the bar of how far it is, or "Not sending <name>" with what it waits for.
function paintSendingLine(view, sending) {
  const state = sending.live === true ? sending.state : "none";
  display(view.sent.all, state === "sending");
  display(view.waits.all, state === "waiting");
  display(view.noSignal, state === "waiting");
  const name = sending.name ?? NO_DATA_TEXT;

  if (state === "sending") {
    const { sent } = view;
    const share = view.read(SHARE);
    const barX = Math.round(sent.name.x + wideOf(name.length, sent.name.size) + BAR_GAP);
    write([sent.name.el], name);
    set(sent.bar, "transform", `translate(${barX - sent.barX},0)`);
    display(sent.fill, share > 0);
    set(sent.fill, "width", sent.barWide * Math.min(share ?? 0, 1));
    const percentX = barX + sent.barLong + PERCENT_GAP;
    const percent = share === undefined ? NO_DATA_TEXT : `${Math.round(share * 100)} %`;
    set([sent.percent.el], "x", percentX);
    write([sent.percent.el], percent);
    set([sent.then], "x", percentX + THEN_AFTER);
    write([sent.then], sending.then);
  } else if (state === "waiting") {
    const { waits } = view;
    write([waits.name.el], name);
    set([waits.then], "x", Math.round(waits.name.x + wideOf(name.length, waits.name.size) + WAITS_GAP));
    write([waits.then], sending.then);
  }
}

function paintSend(view) {
  const sending = view.read(SENDING) ?? {};
  const live = sending.live === true;
  const strip = view.read(STRIP);
  paintSendingLine(view, sending);
  paintButton(view.autoSend, live ? sending.autoSend : "gone");
  for (const button of view.antenna) paintButton(button, strip?.get(button.el.getAttribute("data-set")) ?? "gone");
  paintCollect(view.collect, sending.collect, live && sending.canCollect);
}

/**
 * Reads the line under the list of RESULTS in its two forms, the groups "sending" and "waiting", the box "no-signal",
 * and the keys AUTO SEND, EXT, RET and COLLECT ALL.
 */
export function readSciSendPlot(el, read) {
  const parts = partsOf(el);
  const one = (name) => parts(name)[0];
  const frame = rectOf(one("frame"));
  sendView = {
    names: [SENDING, SHARE, STRIP],
    read,
    sent: {
      all: parts("sending"), name: wordOf(one("sent-name")), bar: parts("bar"), fill: parts("fill"),
      // The bar as drawn: its left edge, its length, and the length of its fill when it is full.
      barX: frame.x - FRAME_HALF, barLong: frame.w + 2 * FRAME_HALF, barWide: frame.w - 2 * FRAME_HALF,
      percent: wordOf(one("sent-percent")), then: one("sent-then"),
    },
    waits: { all: parts("waiting"), name: wordOf(one("waits-name")), then: one("waits-then") },
    noSignal: parts("no-signal"),
    autoSend: readButton(el.querySelector('[data-sci="autosend"]')),
    antenna: [...el.querySelectorAll('[data-sci="antenna"]')].map(readButton),
    collect: readCollect(el),
    show: paintSend,
  };
  return sendView;
}

// Repaints what the mouse can change the look of: every key.
function repaintControls() {
  for (const view of [pagesView, hereView, footView, listView, sendView]) {
    if (view !== null) view.show(view);
  }
}

/**
 * The bright outline on the key under the mouse.
 * @param {Element|null} el  a [data-sci] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  repaintControls();
}

// A click on a key of a row of HERE: its switch, RUN or SEND.
function clickRow(name, el) {
  const place = hereView.rows.find((each) => each[name].el === el);
  if (place?.row === undefined) return;
  if (name === "switch") science.setSwitch(place.row.id, !place.row.switchOn);
  else if (name === "run") science.run(place.row.id);
  else science.sendHeld(place.row.id);
}

/**
 * A click on a key: a page key, an arrow key, a key of a row or one of the keys under the tables.
 * @param {Element} el  the [data-sci] element that was hit
 * @param {() => void} refresh  repaints the window at once, for a change that no update from the game brings
 */
export function clickControl(el, refresh) {
  // An outline cannot be pressed.
  if (buttons.get(el)?.state === "gone") return;
  const name = el.getAttribute("data-sci");
  if (name === "page") science.show(el.getAttribute("data-show"));
  else if (name === "up" || name === "down") science.scroll("here", name === "up" ? -1 : 1);
  else if (name === "list-up" || name === "list-down") science.scroll("results", name === "list-up" ? -1 : 1);
  else if (name === "switch" || name === "run" || name === "send") clickRow(name, el);
  else if (name === "free") science.all("free");
  else if (name === "collect") science.all("collect");
  else if (name === "runall") science.all("run");
  else if (name === "auto") science.setAuto("run", buttons.get(el).state !== "on");
  else if (name === "autosend") science.setAuto("send", buttons.get(el).state !== "on");
  else if (name === "antenna") charge.press(el.getAttribute("data-set"));
  else if (name === "then") {
    const place = listView.rows.find((each) => each.keep.el === el || each.toSend.el === el);
    if (place?.line !== undefined) science.pick(place.line.id, el.getAttribute("data-then") === "1");
  }
  refresh();
}
