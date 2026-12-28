// The pictures of SETUP: the themes, the eight places of the layouts with the line "The screen starts", the values at the
// start, No signal, no data, the stops of the time warp, Dim with its tape, Pixel shift, Open on another device, and the last
// line with RESET SETTINGS. The models are settings.js and address.js. Needs the layer "Setup".

import * as settings from "./settings.js";
import * as address from "./address.js";
import { CHAR_WIDE, NO_DATA_COLOUR, NO_DATA_TEXT, VERSION } from "./constants.js";
import { startEntry } from "./entry.js";
import { qrCode } from "./qrcode.js";
import { colour, display, partsOf, px, rectOf, set, write } from "./svg.js";
import { lookOf } from "./theme.js";

const MODE = "kfd.setup.mode";
const SIGHT = "kfd.setup.sight";
const DIM = "kfd.setup.dim";
const SHIFT = "kfd.setup.pixelShift";
const ASKING = "kfd.setup.asking";
const FLIGHT = "kfd.setup.flight";
const MINUTES = "kfd.setup.minutes";
const ADDRESS = "kfd.setup.address";
const FIREWALL = "kfd.setup.firewall";
const LAYOUTS = "kfd.setup.layouts";
const START = "kfd.setup.start";
const SCREEN = "kfd.setup.screen";
const CAN_SAVE = "kfd.setup.canSave";
const SIGNAL = "kfd.setup.signal";
const stopValue = (stop) => `kfd.setup.${stop}`;
// The model's name for a value at the start, by its name in START_VALUES of settings.js.
const startValue = (name) => `kfd.setup.${name}`;

// The field of the minutes holds this many digits. While one is typed the number stands this many px further left, for
// the cursor line.
const MINUTES_DIGITS = 2;
const CARET_ROOM = 4;
// A typed value at the start holds this many digits, as its field in the window it belongs to.
const VALUE_DIGITS = 4;
// The light edge round a code, in modules.
const CODE_EDGE = 3;

// px. The tape of Dim from its least to its most, between the outer edges of its frame.
const TAPE_LONG = 140;
// ms. How long after the hold of a stop has ended the window looks again: a timer may come a moment early.
const LOOK_LATE_MS = 50;
// px. The size of the text the name of a layout stands in, and how far behind its last letter the cursor line stands.
const NAME_TEXT_PX = 16;
const CARET_GAP = 3;
// The namespace in which a clone names its original, as Inkscape writes it.
const XLINK = "http://www.w3.org/1999/xlink";

// What each reader found. null = that picture is not read yet.
let themeView = null;
let stopsView = null;
let screenView = null;
let deviceView = null;
let footView = null;
let layoutsView = null;
let valuesView = null;
let flightView = null;

// The control under the mouse, or null. And the digits being typed into the field of the minutes: null = nobody is typing.
let hovered = null;
let typed = null;
// The name being typed into a place: { at, text }, at counted from 0. null = nobody types a name.
let naming = null;
// The digits being typed into a value at the start: { name, text }, name as in START_VALUES. null = nobody types one.
let typingValue = null;
// Place -> the name that was typed into it while it is empty. It stands in its field until SAVE takes it or SETUP leaves
// the screen.
const drafts = new Map();

/** A key of the drawing: its group, its box and its word. */
function keyOf(el) {
  return { el, box: el.querySelector('[data-part="box"]'), text: el.querySelector('[data-part="text"]') };
}

/** The keys ON and OFF of one setting, out of the controls that carry them: data-to is 1 on ON and 0 on OFF. */
function pairOf(els) {
  const key = (to) => keyOf(els.find((el) => el.getAttribute("data-to") === to));
  return { on: key("1"), off: key("0") };
}

/**
 * One key. state: "on" = lit, "off" = it can be pressed, "gone" = the outline of a control that cannot be used.
 * @param {boolean} [asked]  the bright outline stays without the mouse
 */
function paintKey(key, state, asked = false) {
  const mark = `data-color-${state}`;
  const bright = state !== "gone" && (asked || hovered === key.el);
  key.box.style.fill = key.box.getAttribute(state === "gone" ? "data-color-gone-fill" : mark);
  key.box.style.stroke = key.box.getAttribute(bright ? "data-color-hover" : mark);
  key.text.style.fill = key.text.getAttribute(mark);
}

/** ON and OFF of one setting: the one that holds is lit. on undefined = it cannot be set, and both are the grey outline. */
function paintPair(pair, on) {
  paintKey(pair.on, on === undefined ? "gone" : on ? "on" : "off");
  paintKey(pair.off, on === undefined ? "gone" : on ? "off" : "on");
}

/**
 * The cursor line of a typed field: it shows and blinks while the field is typed into, half a second on, half off. The
 * browser runs it, no code per blink.
 * @param {{caret: Element[], blink: Animation[]|null}} holder  blink = the runs of the blinking, null while it stands still
 */
function blinkCaret(holder, typing) {
  display(holder.caret, typing);
  if (typing && holder.blink === null) {
    const blink = { duration: 1000, iterations: Infinity, easing: "steps(2, jump-none)" };
    holder.blink = holder.caret.map((el) => el.animate({ opacity: [1, 0] }, blink));
  } else if (!typing && holder.blink !== null) {
    for (const run of holder.blink) run.cancel();
    holder.blink = null;
  }
}

/**
 * The typed field of a control: its parts "field", "number" and "caret".
 * @returns {object} with them el, the control, numberX, where the number ends as drawn with nobody typing, and blink
 */
function numberFieldOf(el) {
  const parts = partsOf(el);
  const number = parts("number");
  return { el, field: parts("field"), number, numberX: Number(number[0]?.getAttribute("x")), caret: parts("caret"), blink: null };
}

/**
 * A typed field with its number and its cursor line.
 * @param {object} view  what numberFieldOf() found
 * @param {string|undefined} shown  the number that stands in it. undefined = it cannot be set: two dashes, the grey outline
 * @param {string|null} digits  what is typed into it so far, null = nobody is typing
 */
function paintNumberField(view, shown, digits) {
  const gone = shown === undefined;
  // Typing starts on an empty field: an old number left standing reads as if the new digits went behind it.
  const typing = digits !== null && !gone;
  write(view.number, gone ? NO_DATA_TEXT : typing ? digits : shown);
  set(view.number, "x", typing ? view.numberX - CARET_ROOM : view.numberX);
  for (const el of view.number) el.style.fill = el.getAttribute(gone ? "data-color-gone" : "data-color-off");
  for (const el of view.field) {
    const lit = !gone && (typing || hovered === view.el);
    el.style.fill = el.getAttribute(gone ? "data-color-gone-fill" : "data-color-off");
    el.style.stroke = el.getAttribute(gone ? "data-color-gone" : lit ? "data-color-hover" : "data-color-off");
  }
  blinkCaret(view, typing);
}

/** The field of the minutes before a burn and the word after it. minutes undefined = it cannot be set. */
function paintMinutes(view) {
  const minutes = view.read(MINUTES);
  paintNumberField(view.minutes, minutes === undefined ? undefined : String(minutes), typed);
  write(view.word, minutes === 1 ? "minute before a burn" : "minutes before a burn");
}

function paintStops(view) {
  for (const pair of view.pairs) paintPair(pair, view.read(pair.name));
  paintMinutes(view);
  // In a flight the keys are without an answer for an update or two after the window opens, and for good without the
  // plugin: the note would be wrong there.
  display(view.note, view.read(FLIGHT) === false);
}

/**
 * Reads Stop time warp. A key carries data-stop, its stop's word in settings.js, and data-to. The part "note" says why the
 * keys cannot be used outside a flight. The field of the minutes is "field", "number" and "caret", with "word" after it.
 * @param {SVGGElement} el  the group with data-plot="setup-stops"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readSetupStopsPlot(el, read) {
  const keys = [...el.querySelectorAll('[data-setup="stop"]')];
  const parts = partsOf(el);
  stopsView = {
    names: [...settings.STOPS.map(stopValue), MINUTES, FLIGHT],
    read,
    note: parts("note"),
    minutes: numberFieldOf(el.querySelector('[data-setup="minutes"]')),
    word: parts("word"),
    pairs: settings.STOPS.map((stop) => ({
      name: stopValue(stop),
      ...pairOf(keys.filter((key) => key.getAttribute("data-stop") === stop)),
    })),
    show: paintStops,
    // The window left the screen: a number half typed goes with it.
    stop: () => { typed = null; },
  };
  return stopsView;
}

function paintScreen(view) {
  const dim = view.read(DIM);
  for (const step of view.steps) {
    const end = step.way < 0 ? settings.DIM_LEAST : settings.DIM_MOST;
    paintKey(step, dim === end ? "gone" : "off");
  }
  // Whole px, so the 3 px line of the pointer stays sharp. One less at the most: the pointer then stands on the right
  // line of the frame as it stands on the left one at the least.
  const share = (dim - settings.DIM_LEAST) / (settings.DIM_MOST - settings.DIM_LEAST);
  const at = Math.min(Math.floor(TAPE_LONG * share), TAPE_LONG - 1);
  set(view.fill, "width", at);
  set(view.pointer, "transform", `translate(${at},0)`);
  write(view.value, String(dim));
  paintPair(view.shift, view.read(SHIFT));
}

/**
 * Reads Screen. The keys of Dim carry data-step, -1 or 1. The parts "fill" and "pointer" are the tape, drawn from its
 * least end, and "value" is the number.
 * @param {SVGGElement} el  the group with data-plot="setup-screen"
 * @param {(name: string) => *} read  the binder's value of a name
 * @returns {object} a piece for binder.js
 */
export function readSetupScreenPlot(el, read) {
  const parts = partsOf(el);
  screenView = {
    names: [DIM, SHIFT],
    read,
    steps: [...el.querySelectorAll('[data-setup="dim"]')].map((keyEl) => ({
      ...keyOf(keyEl),
      way: Number(keyEl.getAttribute("data-step")),
    })),
    fill: parts("fill"),
    pointer: parts("pointer"),
    value: parts("value"),
    shift: pairOf([...el.querySelectorAll('[data-setup="shift"]')]),
    show: paintScreen,
  };
  return screenView;
}

/** The dark modules of a code as one path, a rectangle per run of them in a row, with the light edge inside the square. */
function codePath(grid, square) {
  const side = square.w / (grid.length + 2 * CODE_EDGE);
  // Every edge comes from this one sum, so two rectangles that touch name the same line and no gap opens between them.
  const edge = (from, module) => px(from + (module + CODE_EDGE) * side);
  const runs = [];
  grid.forEach((line, row) => {
    for (let from = 0; from < line.length; from += 1) {
      if (!line[from]) continue;
      let to = from;
      while (to < line.length && line[to]) to += 1;
      const left = edge(square.x, from);
      runs.push(`M${left},${edge(square.y, row)}H${edge(square.x, to)}V${edge(square.y, row + 1)}H${left}z`);
      from = to;
    }
  });
  return runs.join("");
}

/** While Windows Firewall blocks the game: how to let it through, in place of the address. */
function paintFirewall(view) {
  const then = view.read(FIREWALL);
  display(view.open, then === undefined);
  display(view.blocked, then !== undefined);
  if (then === undefined) return;
  display(view.then, then !== "");
  write(view.thenAddress, then);
}

function paintDevice(view) {
  paintFirewall(view);
  const now = view.read(ADDRESS);
  const known = now !== undefined;
  // Without an address: two dashes on the first line, as every piece without data.
  view.address.forEach((el, at) => {
    const line = known ? now.lines[at] ?? "" : at === 0 ? NO_DATA_TEXT : "";
    write([el], line);
    display([el], line !== "");
    el.style.fill = known ? view.addressColour : NO_DATA_COLOUR;
  });
  // The box is drawn for two lines and grows by a line for a third.
  const more = known ? now.lines.length - 2 : 0;
  set(view.box, "height", view.boxHigh + more * view.linePitch);

  // The address with the IP stands there until the game has answered, and then only beside one with the name of the PC.
  const ip = known ? now.ip : NO_DATA_TEXT;
  display([...view.hint, ...view.ip], ip !== undefined);
  if (ip !== undefined) {
    write(view.ip, ip);
    for (const el of view.ip) el.style.fill = known ? view.ipColour : NO_DATA_COLOUR;
  }

  // A code is worked out when the address is new, not at every repaint.
  const link = known ? now.link : null;
  if (link !== view.link) {
    view.link = link;
    const grid = link === null ? null : qrCode(link);
    view.coded = grid !== null;
    set(view.code, "d", grid === null ? "" : codePath(grid, view.square));
  }
  display([...view.code, ...view.ground], view.coded);
  display(view.outline, !view.coded);

  paintKey(view.copy, known ? "off" : "gone");
  write([view.copy.text], known && now.copied ? "COPIED" : "COPY LINK");
}

/**
 * Reads Open on another device. The group "blocked" stands there while the firewall blocks the game, its line "then" with
 * the address "then-address". The group "open" has the three lines "address" in their "address-box", "ip" under its "hint",
 * the path "code" on its square "code-ground", "code-outline" for no code, and the key with data-setup="copy".
 * @param {SVGGElement} el  the group with data-plot="setup-device"
 * @param {(name: string) => *} read  the binder's value of a name
 * @returns {object} a piece for binder.js
 */
export function readSetupDevicePlot(el, read) {
  const parts = partsOf(el);
  const lines = parts("address");
  const box = parts("address-box");
  const ip = parts("ip");
  const ground = parts("code-ground");
  deviceView = {
    names: [ADDRESS, FIREWALL],
    read,
    open: parts("open"),
    blocked: parts("blocked"),
    then: parts("then"),
    thenAddress: parts("then-address"),
    address: lines,
    addressColour: lines[0]?.style.fill,
    box,
    boxHigh: rectOf(box[0]).h,
    linePitch: Number(lines[1]?.getAttribute("y")) - Number(lines[0]?.getAttribute("y")),
    hint: parts("hint"),
    ip,
    ipColour: ip[0]?.style.fill,
    code: parts("code"),
    ground,
    square: rectOf(ground[0]),
    outline: parts("code-outline"),
    // The address the code on the screen is of. undefined = the one drawn in the file, which is of no address of this PC.
    link: undefined,
    coded: false,
    copy: keyOf(el.querySelector('[data-setup="copy"]')),
    show: paintDevice,
    stop: address.leave,
  };
  return deviceView;
}

function paintFoot(view) {
  const asking = view.read(ASKING) === true;
  display(view.question, asking);
  paintKey(view.reset, "off", asking);
}

/**
 * Reads the last line. The part "version" gets the version of the mod, the part "question" is the sentence RESET SETTINGS
 * shows after its first click.
 * @param {SVGGElement} el  the group with data-plot="setup-foot"
 * @param {(name: string) => *} read  the binder's value of a name
 * @returns {object} a piece for binder.js
 */
export function readSetupFootPlot(el, read) {
  const parts = partsOf(el);
  write(parts("version"), VERSION);
  footView = {
    names: [ASKING],
    read,
    question: parts("question"),
    reset: keyOf(el.querySelector('[data-setup="reset"]')),
    show: paintFoot,
  };
  return footView;
}

/** The place a control of the layouts belongs to, counted from 0: data-at counts from 1. */
function placeOf(el) {
  return Number(el.getAttribute("data-at")) - 1;
}

/** What a key of "The screen starts" stands for in data-to: the word for as it was left, or the number of a place. */
function startOf(el) {
  const to = el.getAttribute("data-to");
  return to === settings.START_LEFT ? to : Number(to);
}

/**
 * One of the eight places: its name, its picture and SAVE.
 * @param {{name: string, slots: object}|null} held  the layout in it, null for an empty place
 * @param {object} screen  the four slots as they are now: an empty place shows them, as SAVE would keep them
 */
function paintPlace(view, place, held, screen, canSave) {
  const typing = naming?.at === place.at;
  const name = typing ? naming.text : held?.name ?? drafts.get(place.at) ?? "";
  const named = typing || name !== "";
  write(place.name, name);
  display([...place.name, ...place.field], named);
  display([...place.empty, ...place.outline], !named);
  const bright = typing || hovered === place.nameEl;
  for (const el of [...place.field, ...place.outline]) el.style.stroke = el.getAttribute(bright ? "data-color-hover" : "data-color-off");
  set(place.caret, "x", px(place.nameX + [...name].length * NAME_TEXT_PX * CHAR_WIDE + CARET_GAP));
  blinkCaret(place, typing);

  const slots = held?.slots ?? screen;
  for (const el of place.windows) {
    // A slot without a window is bare. So is one whose window the drawing has no small one of.
    const original = view.smalls.get(slots[el.getAttribute("data-where")]);
    display([el], original !== undefined);
    if (original !== undefined && el.getAttributeNS(XLINK, "href") !== original) el.setAttributeNS(XLINK, "xlink:href", original);
  }
  display(place.draft, held === null);
  paintKey(place.save, canSave ? "off" : "gone");
}

function paintLayouts(view) {
  const layouts = view.read(LAYOUTS);
  // While SETUP is not displayed its values are not worked out, and a repaint for the mouse can still come.
  if (layouts === undefined) return;
  const screen = view.read(SCREEN);
  const canSave = view.read(CAN_SAVE);
  for (const place of view.places) paintPlace(view, place, layouts[place.at], screen, canSave);

  const start = view.read(START);
  for (const key of view.starts) {
    const empty = key.to !== settings.START_LEFT && layouts[key.to - 1] === null;
    paintKey(key, empty ? "gone" : key.to === start ? "on" : "off");
  }
}

// A place: its name with data-setup="name", made of "field" and "name" or, while it is empty, "outline" and "empty", with
// "caret"; four clones "window", each with its slot in data-where; "draft", which shows that it is not saved; and SAVE.
function readPlace(el) {
  const parts = partsOf(el);
  const name = parts("name");
  return {
    at: placeOf(el),
    nameEl: el.querySelector('[data-setup="name"]'),
    field: parts("field"),
    outline: parts("outline"),
    name,
    // Where the name starts as drawn: the cursor line is placed from here.
    nameX: Number(name[0]?.getAttribute("x")),
    empty: parts("empty"),
    caret: parts("caret"),
    blink: null,
    windows: parts("window"),
    draft: parts("draft"),
    save: keyOf(el.querySelector('[data-setup="save"]')),
  };
}

/**
 * Reads Layouts: the eight parts "place" with their number in data-at, and the keys of "The screen starts", which carry
 * data-setup="start" and data-to. A group with data-small is the small window of that window: a clone names it by its id.
 * @param {SVGGElement} el  the group with data-plot="setup-layouts"
 * @param {(name: string) => *} read  the binder's value of a name
 * @returns {object} a piece for binder.js
 */
export function readSetupLayoutsPlot(el, read) {
  layoutsView = {
    names: [LAYOUTS, START, SCREEN, CAN_SAVE],
    read,
    smalls: new Map([...el.querySelectorAll("[data-small]")].map((small) => [small.getAttribute("data-small"), `#${small.id}`])),
    places: partsOf(el)("place").map(readPlace),
    starts: [...el.querySelectorAll('[data-setup="start"]')].map((keyEl) => ({ ...keyOf(keyEl), to: startOf(keyEl) })),
    show: paintLayouts,
    // The window left the screen: a name half typed goes with it, and so do the names of the empty places.
    stop: () => {
      naming = null;
      drafts.clear();
    },
  };
  return layoutsView;
}

function paintValues(view) {
  for (const field of view.fields) {
    paintNumberField(field, String(view.read(field.name)), typingValue?.name === field.value ? typingValue.text : null);
  }
  for (const key of view.keys) paintKey(key, String(view.read(key.name)) === key.to ? "on" : "off");
}

/**
 * Reads Values at the start. A typed field carries data-setup="field", a key data-setup="value" and data-to, the pick it
 * stands for. Both carry data-value, the name of their value in START_VALUES of settings.js.
 * @param {SVGGElement} el  the group with data-plot="setup-values"
 * @param {(name: string) => *} read  the binder's value of a name
 * @returns {object} a piece for binder.js
 */
export function readSetupValuesPlot(el, read) {
  const named = (controlEl) => controlEl.getAttribute("data-value");
  const fields = [...el.querySelectorAll('[data-setup="field"]')].map((fieldEl) => ({
    ...numberFieldOf(fieldEl), value: named(fieldEl), name: startValue(named(fieldEl)),
  }));
  const keys = [...el.querySelectorAll('[data-setup="value"]')].map((keyEl) => ({
    ...keyOf(keyEl), name: startValue(named(keyEl)), to: keyEl.getAttribute("data-to"),
  }));
  valuesView = {
    names: Object.keys(settings.START_VALUES).map(startValue),
    read,
    fields,
    keys,
    show: paintValues,
    // The window left the screen: a number half typed goes with it.
    stop: () => { typingValue = null; },
  };
  return valuesView;
}

function paintSignalKeys(view) {
  const mode = view.read(SIGNAL);
  for (const key of view.keys) paintKey(key, key.to === mode ? "on" : "off");
}

/**
 * Reads Flight. A key of No signal, no data carries data-setup="signal" and data-to, its word in signal.js.
 * @param {SVGGElement} el  the group with data-plot="setup-flight"
 * @param {(name: string) => *} read  the binder's value of a name
 * @returns {object} a piece for binder.js
 */
export function readSetupFlightPlot(el, read) {
  flightView = {
    names: [SIGNAL],
    read,
    keys: [...el.querySelectorAll('[data-setup="signal"]')].map((keyEl) => ({ ...keyOf(keyEl), to: keyEl.getAttribute("data-to") })),
    show: paintSignalKeys,
  };
  return flightView;
}

/** A theme or an option: its frame, its name and its tag ON while it is picked, and the bright frame under the mouse. */
function paintSquare(square, on) {
  const bright = hovered === square.el;
  display(square.edgeOff, !on && !bright);
  display(square.edgeOn, on || bright);
  for (const el of square.edgeOn) el.style.stroke = el.getAttribute(bright ? "data-color-hover" : "data-color-on");
  colour(square.name, "fill", on);
  display(square.tag, on);
}

function paintTheme(view) {
  const mode = view.read(MODE);
  const sight = view.read(SIGHT);
  for (const square of view.modes) paintSquare(square, square.to === mode);
  for (const square of view.sights) paintSquare(square, square.to === sight);
  paintKey(view.off, view.off.to === sight ? "on" : "off");
  // Each sample of an option shows it in the mode that is on.
  for (const el of view.samples) el.setAttribute("data-theme", lookOf(mode, el.getAttribute("data-sight")));
}

/**
 * Reads Theme. A square carries data-setup="mode" or data-setup="sight" and data-to, its word in theme.js: the parts
 * "edge-off", "edge-on", "name" and "tag". OFF is a key with data-setup="sight". What shows the colours of an option carries
 * data-sight: its wheel, and the lines over the tanks of that wheel.
 * @param {SVGGElement} el  the group with data-plot="setup-theme"
 * @param {(name: string) => *} read  the binder's value of a name
 * @returns {object} a piece for binder.js
 */
export function readSetupThemePlot(el, read) {
  const squareOf = (squareEl) => {
    const parts = partsOf(squareEl);
    return {
      el: squareEl, to: squareEl.getAttribute("data-to"), edgeOff: parts("edge-off"), edgeOn: parts("edge-on"),
      name: parts("name"), tag: parts("tag"),
    };
  };
  const offEl = el.querySelector('[data-setup="sight"][data-to="off"]');
  themeView = {
    names: [MODE, SIGHT],
    read,
    modes: [...el.querySelectorAll('[data-setup="mode"]')].map(squareOf),
    sights: [...el.querySelectorAll('[data-setup="sight"]')].filter((squareEl) => squareEl !== offEl).map(squareOf),
    off: { ...keyOf(offEl), to: "off" },
    // The lines are patterns, which stand at the head of the drawing.
    samples: [...el.ownerSVGElement.querySelectorAll("[data-sight]")],
    show: paintTheme,
  };
  return themeView;
}

function repaintControls() {
  if (themeView !== null) paintTheme(themeView);
  if (layoutsView !== null) paintLayouts(layoutsView);
  if (valuesView !== null) paintValues(valuesView);
  if (flightView !== null) paintSignalKeys(flightView);
  if (stopsView !== null) paintStops(stopsView);
  if (screenView !== null) paintScreen(screenView);
  if (deviceView !== null) paintDevice(deviceView);
  if (footView !== null) paintFoot(footView);
}

/** A click on the field of the minutes: the number is typed. Nothing happens where it cannot be set. */
function typeMinutes(refresh) {
  if (stopsView.read(MINUTES) === undefined) return;
  typed = "";
  repaintControls();
  startEntry({ digits: MINUTES_DIGITS, label: "Minutes before a burn" }, (text) => {
    typed = text;
    repaintControls();
  }, (text) => {
    typed = null;
    // Enter with digits takes the number. Esc, a click elsewhere, or Enter on nothing: the old one stays.
    if (text !== null && text !== "") settings.setMinutes(Number(text));
    refresh();
    repaintControls();
    // As after a click on a stop: the number holds by the clock until the plugin has said it.
    setTimeout(refresh, settings.STOP_HOLD_MS + LOOK_LATE_MS);
  });
}

/** A click on the field of a value at the start: the number is typed. name: its name in START_VALUES of settings.js. */
function typeValue(name, refresh) {
  startEntry({ digits: VALUE_DIGITS, label: "Value at the start" }, (text) => {
    typingValue = { name, text };
    repaintControls();
  }, (text) => {
    typingValue = null;
    // Enter with digits takes the number. Esc, a click elsewhere, or Enter on nothing: the old one stays.
    if (text !== null && text !== "") settings.setStartValue(name, Number(text));
    refresh();
    repaintControls();
  });
  // After startEntry(): it ends a typing that is still going on, and that end clears what is typed here.
  typingValue = { name, text: "" };
  repaintControls();
}

/** A name that was typed: a saved layout is renamed, and an empty place keeps the name in its field until SAVE. */
function takeName(at, text) {
  if (settings.layouts()[at] !== null) settings.renameLayout(at, text);
  else if (text.trim() === "") drafts.delete(at);
  else drafts.set(at, text);
}

/** A click on the name of a place: it is typed, from what stands there. */
function typeName(at, refresh) {
  naming = { at, text: settings.layouts()[at]?.name ?? drafts.get(at) ?? "" };
  repaintControls();
  startEntry({ letters: settings.NAME_MOST, label: "Name of the layout" }, (text) => {
    naming = { at, text };
    repaintControls();
  }, (text) => {
    // Nobody types any more once SETUP has left the screen: what comes after that is dropped.
    const taken = naming !== null && text !== null;
    naming = null;
    // Enter and a click elsewhere take what is typed. Esc leaves the name as it was.
    if (taken) takeName(at, text);
    refresh();
    repaintControls();
  }, naming.text);
}

/** A click on SAVE: the windows of the screen go into the place, with the name in its field, also while it is typed. */
function savePlace(at) {
  const typedName = naming?.at === at ? naming.text : settings.layouts()[at]?.name ?? drafts.get(at) ?? "";
  if (settings.saveLayout(at, typedName, layoutsView.read(SCREEN)) !== null) drafts.delete(at);
}

/**
 * The bright outline on the key under the mouse.
 * @param {Element|null} el  a [data-setup] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  repaintControls();
}

/**
 * A click on a key of SETUP.
 * @param {Element} el  the [data-setup] element that was hit
 * @param {() => void} refresh  repaints the window at once, for a change that no update from the game brings
 */
export function clickControl(el, refresh) {
  const name = el.getAttribute("data-setup");
  const to = el.getAttribute("data-to") === "1";
  // Any other key takes the question of RESET SETTINGS back.
  if (name !== "reset") settings.forgetReset();

  if (name === "mode") settings.setMode(el.getAttribute("data-to"));
  else if (name === "sight") settings.setSight(el.getAttribute("data-to"));
  else if (name === "dim") settings.stepDim(Number(el.getAttribute("data-step")));
  else if (name === "shift") settings.setShift(to);
  else if (name === "stop") settings.setStop(el.getAttribute("data-stop"), to);
  else if (name === "minutes") typeMinutes(refresh);
  else if (name === "copy") address.copy();
  else if (name === "name") typeName(placeOf(el), refresh);
  else if (name === "save") savePlace(placeOf(el));
  else if (name === "start") settings.setStart(startOf(el));
  else if (name === "signal") settings.setSignal(el.getAttribute("data-to"));
  else if (name === "value") settings.setStartValue(el.getAttribute("data-value"), el.getAttribute("data-to"));
  else if (name === "field") typeValue(el.getAttribute("data-value"), refresh);
  else settings.pressReset();
  refresh();

  // The hold of a stop ends by the clock. In a pause no update comes to show it, so the window looks once more by itself.
  if (name === "stop" || name === "reset") setTimeout(refresh, settings.STOP_HOLD_MS + LOOK_LATE_MS);
}

/**
 * A click that is on no key of SETUP: it takes the question of RESET SETTINGS back.
 * @param {() => void} refresh  repaints the window at once
 */
export function clickAway(refresh) {
  if (settings.forgetReset()) refresh();
}
