// The menu of the key LAYOUT: the eight places a layout is kept in, the windows of the screen as they are now, and the name
// and the keys that save them into a place. A click on a place puts its windows on the screen.
// Needs the menu in the "UI parts" layer of the drawing.

import * as layout from "./layout.js";
import * as settings from "./settings.js";
import { CHAR_WIDE } from "./constants.js";
import { startEntry } from "./entry.js";
import { display, partsOf, px, set, write } from "./svg.js";

// px. The size of the text the name is typed in, and how far behind its last letter the cursor line stands.
const NAME_TEXT_PX = 18;
const CARET_GAP = 3;

// What startMenu found in the drawing. null in a drawing without a menu.
let menu = null;
// true while the menu is on the screen.
let shown = false;
// The name in the field. typing = it is being typed, before = what stood there when the typing began.
let name = "";
let typing = false;
let before = "";
// The control under the mouse, or null.
let hovered = null;

/** A place or a key of Save as: its group, and the place it stands for, counted from 0. */
function placeOf(el) {
  return { el, at: Number(el.getAttribute("data-at")) - 1 };
}

function readPlace(el) {
  const parts = partsOf(el);
  return { ...placeOf(el), name: parts("name"), empty: parts("empty"), panes: parts("pane"), words: parts("word"), hover: parts("hover") };
}

function readSave(el) {
  return { ...placeOf(el), box: el.querySelector('[data-part="box"]'), text: el.querySelector('[data-part="text"]') };
}

/** The window a pane or its word stands for in a layout, or null: data-where names its slot. */
function windowOf(el, slots) {
  return slots[el.getAttribute("data-where")] ?? null;
}

/** True where two layouts have the same window in every slot of the screen. */
function same(a, b) {
  return Object.keys(layout.shown()).every((slot) => (a[slot] ?? null) === (b[slot] ?? null));
}

/** A pane: lit or dark with a window in its slot, an outline without one. */
function paintPane(el, window, lit) {
  const colour = el.getAttribute(lit ? "data-color-on" : "data-color-off");
  el.style.fill = window === null ? el.getAttribute("data-color-gone-fill") : colour;
  el.style.stroke = window === null ? el.getAttribute("data-color-off") : colour;
}

function writeWord(el, window) {
  write([el], window === null ? "" : layout.labelOf(window));
}

/**
 * One of the eight places.
 * @param {{name: string, slots: object}|null} held  the layout in it, null for an empty place
 * @param {boolean} lit  its windows are the ones on the screen
 */
function paintPlace(place, held, lit) {
  const slots = held?.slots ?? {};
  write(place.name, held?.name ?? "");
  display(place.name, held !== null);
  display(place.empty, held === null);
  for (const el of place.panes) paintPane(el, windowOf(el, slots), lit);
  for (const el of place.words) writeWord(el, windowOf(el, slots));
  // An empty place opens nothing, so it gets no outline under the mouse.
  display(place.hover, held !== null && hovered === place.el);
}

/** A key of Save as. state: "on" = its place holds the screen, "off", or "gone" = the outline of a key that cannot be used. */
function paintSave(save, state) {
  const mark = `data-color-${state}`;
  save.box.style.fill = save.box.getAttribute(state === "gone" ? "data-color-gone-fill" : mark);
  save.box.style.stroke = save.box.getAttribute(state !== "gone" && hovered === save.el ? "data-color-hover" : mark);
  save.text.style.fill = save.text.getAttribute(mark);
}

function paintName() {
  write(menu.text, name);
  const bright = typing || hovered === menu.fieldEl;
  for (const el of menu.field) el.style.stroke = el.getAttribute(bright ? "data-color-hover" : "data-color-off");
  set(menu.caret, "x", px(menu.textX + [...name].length * NAME_TEXT_PX * CHAR_WIDE + CARET_GAP));
  // The cursor line blinks while a name is typed: half a second on, half off. The browser runs it, no code per blink.
  display(menu.caret, typing);
  if (typing && menu.blink === null) {
    const blink = { duration: 1000, iterations: Infinity, easing: "steps(2, jump-none)" };
    menu.blink = menu.caret.map((el) => el.animate({ opacity: [1, 0] }, blink));
  } else if (!typing && menu.blink !== null) {
    for (const run of menu.blink) run.cancel();
    menu.blink = null;
  }
}

function paint() {
  const now = layout.shown();
  const kept = settings.layouts();
  const holds = kept.map((held) => held !== null && same(held.slots, now));
  for (const place of menu.places) paintPlace(place, kept[place.at], holds[place.at]);

  // The screen as it is now: dashed while no place holds it, lit once one does. Two places can hold the same: the first is named.
  const first = holds.indexOf(true);
  write(menu.nowState, first < 0 ? "not saved" : `saved as ${first + 1}`);
  display(menu.drafts, first < 0);
  display(menu.saved, first >= 0);
  for (const el of menu.saved) paintPane(el, windowOf(el, now), true);
  for (const el of menu.nowWords) writeWord(el, windowOf(el, now));

  paintName();
  // A screen without a window is no layout: nothing to save.
  const nothing = settings.holdsNothing(now);
  for (const save of menu.saves) paintSave(save, nothing ? "gone" : holds[save.at] ? "on" : "off");
}

/** True for the key the menu belongs to: the one whose data-button the menu names in its data-menu. */
export function opensMenu(category) {
  return menu !== null && menu.key === category;
}

export function isMenuOpen() {
  return shown;
}

/** Shows the menu. Its field gets the name of the place that holds the screen, or nothing. */
export function openMenu() {
  if (menu === null) return;
  const now = layout.shown();
  name = settings.layouts().find((held) => held !== null && same(held.slots, now))?.name ?? "";
  shown = true;
  display([menu.el], true);
  paint();
}

export function closeMenu() {
  if (!shown) return;
  shown = false;
  typing = false;
  hovered = null;
  // Stops the cursor line.
  paintName();
  display([menu.el], false);
}

/** A click on the field: the name is typed, from what stands there. */
function typeName() {
  before = name;
  typing = true;
  paint();
  startEntry({ letters: settings.NAME_MOST, label: "Name of the layout" }, (text) => {
    name = text;
    paint();
  }, (text) => {
    typing = false;
    // Esc puts back what stood there. Enter and a click elsewhere keep what is typed, so a key of Save as takes it.
    name = text ?? before;
    if (shown) paint();
  }, name);
}

/** A click on a key of Save as: the windows of the screen go into its place with the name, over what was there. */
function save(at) {
  const saved = settings.saveLayout(at, name, layout.shown());
  if (saved === null) return;
  name = saved;
  paint();
}

/**
 * The bright outline on the control under the mouse.
 * @param {Element|null} el  a [data-layout] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  if (shown) paint();
}

/**
 * A click on a control of the menu.
 * @param {Element} el  the [data-layout] element that was hit
 * @returns {boolean} true when a layout went onto the screen: the menu has done its job
 */
export function clickControl(el) {
  const kind = el.getAttribute("data-layout");
  const { at } = placeOf(el);
  if (kind === "name") typeName();
  else if (kind === "save") save(at);
  if (kind !== "place") return false;

  const held = settings.layouts()[at];
  if (held === null) return false;
  layout.showLayout(held.slots);
  return true;
}

/**
 * Finds the menu in the drawing and takes it off the screen until its key opens it.
 * Runs after startLayout(): the menu asks layout.js what is in the slots.
 * @param {SVGSVGElement} drawing  the drawing as it sits on the page
 */
export function startMenu(drawing) {
  const el = drawing.querySelector("[data-menu]");
  if (el === null) return;
  display([el], false);
  const parts = partsOf(el);
  const fieldEl = el.querySelector('[data-layout="name"]');
  if (fieldEl === null) {
    console.warn("KFD: the menu of the layouts has no field for the name. Its key does not open it.");
    return;
  }
  const field = partsOf(fieldEl);
  const text = field("text");
  menu = {
    el,
    key: el.getAttribute("data-menu"),
    places: [...el.querySelectorAll('[data-layout="place"]')].map(readPlace),
    saves: [...el.querySelectorAll('[data-layout="save"]')].map(readSave),
    nowState: parts("now-state"),
    drafts: parts("now-draft"),
    saved: parts("now-saved"),
    nowWords: parts("now-word"),
    fieldEl,
    field: field("field"),
    text,
    // Where the name starts as drawn: the cursor line is placed from here.
    textX: Number(text[0]?.getAttribute("x")),
    caret: field("caret"),
    // The runs of the blinking cursor line. null = it does not blink.
    blink: null,
  };
  // Last in the drawing = painted on top of the windows. It also gets the menu out of its layer, which may be hidden in Inkscape.
  drawing.append(el);
}
