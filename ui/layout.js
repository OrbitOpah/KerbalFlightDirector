// Decides what sits in the four slots: shifts each window to its place, hides the rest, shows a placeholder for a button
// that has no window yet, blows one window up over the whole area, and opens the window that lies over all four slots.
// Needs the drawing on the page.

import * as telemetry from "./telemetry.js";
import * as settings from "./settings.js";
import { showWindow, hideWindow } from "./binder.js";
import { display, rectOf } from "./svg.js";

// What is on screen at the very first start: settings.js has what a later one begins with. Per slot (the data-frame of its
// ground): the data-name of a window, the data-button of a button without a window (the placeholder), or null for empty.
const DEFAULT_LAYOUT = {
  tl: null,
  tr: null,
  bl: null,
  br: "prop",
};

// A window is a group that carries both marks. data-slot = the slot it is drawn in.
const WINDOW_MARKS = "[data-name][data-slot]";

// The window that lies over the four slots carries data-over in place of a slot. SETUP is the one.
const OVER_MARKS = "[data-name][data-over]";

// An expanded window is drawn at exactly twice its size. Four slots together are 2.01 x one slot,
// but at 2.01 the 3 px lines land between pixels and smear. At 2 they are a clean 6 px.
const EXPAND_SCALE = 2;

// Slot name -> { x, y, w, h, frameEl } of its ground, in drawing px, read from the drawing.
const slots = new Map();

// Window name -> { el, home }. home = the slot the window is drawn in.
const windows = new Map();

// Category -> { label, names }. A category is a button: its data-button. label = the text on the button.
// names = the windows drawn for it. A window belongs to the category in front of the first "-" of its name.
const categories = new Map();

// Slot -> { el, nameEl }: one copy of the placeholder per slot, already shifted into place.
const placeholders = new Map();

// Slot -> the expand control in its corner.
const expandControls = new Map();

// The ground of an expanded window with its place and size, and the control that shrinks it again.
// null in a drawing that has none.
let full = null;
let shrinkControl = null;

// Slot -> what is in it now: a window name, a category shown as placeholder, or null.
const current = new Map();

// The slot whose window fills the whole area, or null for the four-slot view.
let expanded = null;

// The window that lies over the four slots: { el, name }, its name that of its key. null in a drawing without one.
let over = null;
// true while it is open. What is in the slots stays as it is, and is back when it closes.
let overOpen = false;

function categoryOf(name) {
  return name.split("-")[0];
}

/** The windows drawn for a category. Empty for a button without a window. */
export function windowsOf(category) {
  return categories.get(category)?.names ?? [];
}

/** What is in the four slots now: per slot the name of a window, of a key without one, or null. */
export function shown() {
  return Object.fromEntries(current);
}

/** The text on the key a window belongs to: CTRL for the window ctrl. */
export function labelOf(name) {
  return categories.get(categoryOf(name))?.label ?? name;
}

/** The slot a window or placeholder is in, or null when it is not on screen. */
export function slotOf(name) {
  for (const [slot, inSlot] of current) {
    if (inSlot === name) return slot;
  }
  return null;
}

/** Place and size of a slot: { x, y, w, h } in drawing px. undefined for a name that is no slot. */
export function placeOf(slot) {
  return slots.get(slot);
}

/** True while one window fills the whole area. */
export function isExpanded() {
  return expanded !== null;
}

/** The slot whose window fills the whole area. null = all four slots show. */
export function expandedSlot() {
  return expanded;
}

/** True for the key of the window that lies over the four slots. */
export function opensOver(category) {
  return over !== null && over.name === category;
}

/** True while the window that lies over the four slots is open. */
export function isOverOpen() {
  return overOpen;
}

/**
 * Puts a group that is drawn in one slot where it belongs now.
 * @param {string} home   the slot it is drawn in
 * @param {string|null} slot  the slot to show it in, or null for expanded over the whole area
 */
function position(el, home, slot) {
  const from = slots.get(home);
  // translate and scale are CSS properties of their own. They stack on a transform Inkscape
  // may have put on the group. Setting transform would wipe that out.
  if (slot !== null) {
    const to = slots.get(slot);
    el.style.scale = "1";
    el.style.translate = `${to.x - from.x}px ${to.y - from.y}px`;
    return;
  }
  // The browser scales around the drawing's corner (0, 0), not around the window: a point p lands on
  // translate + scale x p. Sideways the scaled slot goes in the middle. Its top lies on the top: bar on bar.
  const x = full.x + (full.w - EXPAND_SCALE * from.w) / 2 - EXPAND_SCALE * from.x;
  const y = full.y - EXPAND_SCALE * from.y;
  el.style.scale = String(EXPAND_SCALE);
  el.style.translate = `${x}px ${y}px`;
}

/** Makes the screen match current, expanded and overOpen. */
function apply() {
  // An expansion ends by itself when its slot no longer holds a window.
  if (expanded !== null && !windows.has(current.get(expanded))) expanded = null;

  // While one window is expanded, the other three are not displayed. Their keys go back to Telemachus.
  // Under the window that lies over the slots none of the four is.
  const displayed = (slot) => !overOpen && (expanded === null || slot === expanded);

  // Show first, hide after: a key that a coming and a going window share then never drops to zero users,
  // and Telemachus hears nothing about it.
  for (const [slot, name] of current) {
    const win = windows.get(name);
    // Empty slot, or a placeholder.
    if (win === undefined || !displayed(slot)) continue;
    position(win.el, win.home, slot === expanded ? null : slot);
    display([win.el], true);
    showWindow(win.el, name);
  }
  for (const [name, win] of windows) {
    const slot = slotOf(name);
    if (slot !== null && displayed(slot)) continue;
    display([win.el], false);
    hideWindow(win.el);
  }

  // A name in a slot that is no window is a category without one: the placeholder gets the button's text.
  for (const [slot, holder] of placeholders) {
    const name = current.get(slot);
    const wanted = name !== null && !windows.has(name) && expanded === null && !overOpen;
    if (wanted && holder.nameEl !== null) holder.nameEl.textContent = categories.get(name).label;
    display([holder.el], wanted);
  }

  for (const [slot, box] of slots) {
    display([box.frameEl], expanded === null);
    const control = expandControls.get(slot);
    if (control !== undefined) display([control], expanded === null && !overOpen && windows.has(current.get(slot)));
  }
  if (full !== null) display([full.el], expanded !== null);
  if (shrinkControl !== null) display([shrinkControl], expanded !== null && !overOpen);

  if (over !== null) {
    display([over.el], overOpen);
    if (overOpen) showWindow(over.el, over.name);
    else hideWindow(over.el);
  }

  // The key count is taken before the current-stage keys join: they come one update after a window that needs them is shown.
  const where = [...current].map(([slot, name]) => {
    const note = expanded === null || name === null ? "" : slot === expanded ? " (expanded)" : " (not displayed)";
    return `${slot} ${name ?? "empty"}${note}`;
  });
  const overNote = overOpen ? ` Over them: ${over.name}.` : "";
  console.info(`KFD: layout ${where.join(", ")}.${overNote} Telemachus is asked for ${telemetry.wantedCount()} keys.`);
}

/** After a change of a slot: settings.js keeps the screen as it is now, for the next start, and the screen is made to match. */
function applyChange() {
  settings.leaveScreen(shown());
  apply();
}

/**
 * Puts a window in a slot. A category without a window goes in by its own name and shows the placeholder.
 * @param {string} slot  tl, tr, bl or br
 */
export function place(name, slot) {
  const from = slotOf(name);
  if (from === slot) return;
  // Whatever sat in the target is replaced: it closes. No swapping.
  // A window that was already on screen leaves its old slot empty.
  if (from !== null) current.set(from, null);
  current.set(slot, name);
  // A choice in a picker closes the window that lies over the slots.
  overOpen = false;
  // A change in a slot that is not displayed would go unseen. Back to four slots.
  if (slot !== expanded) expanded = null;
  applyChange();
}

export function clear(slot) {
  if (current.get(slot) === null) return;
  current.set(slot, null);
  overOpen = false;
  if (slot !== expanded) expanded = null;
  applyChange();
}

/** Blows the window of a slot up over the whole area. Does nothing for an empty slot or a placeholder. */
export function expand(slot) {
  if (full === null || !windows.has(current.get(slot))) return;
  expanded = slot;
  apply();
}

/** Back to the four-slot view. */
export function shrink() {
  if (expanded === null) return;
  expanded = null;
  apply();
}

/** Opens the window that lies over the four slots, or closes it when it is open. */
export function toggleOver() {
  if (over === null) return;
  overOpen = !overOpen;
  apply();
}

export function closeOver() {
  if (!overOpen) return;
  overOpen = false;
  apply();
}

function readLayout(layout) {
  for (const slot of Object.keys(layout)) {
    if (slots.has(slot)) continue;
    console.warn(`KFD: the layout names slot "${slot}". The drawing has: ${[...slots.keys()].join(", ")}.`);
  }

  for (const slot of slots.keys()) {
    const name = layout[slot] ?? null;
    if (name === null) continue;

    const placeholder = categories.has(name) && windowsOf(name).length === 0;
    if (!windows.has(name) && !placeholder) {
      console.warn(
        `KFD: the layout puts "${name}" in slot ${slot}, and the drawing has no such window. ` +
        `Windows: ${[...windows.keys()].join(", ")}.`
      );
      continue;
    }
    // A window is one group in the drawing. It cannot be in two places.
    if (slotOf(name) !== null) {
      console.warn(`KFD: the layout has "${name}" in two slots. It stays in ${slotOf(name)}, ${slot} is empty.`);
      continue;
    }
    current.set(slot, name);
  }
}

/**
 * Puts a whole layout on the screen in place of what is there: four slots, none expanded, no window over them.
 * @param {object} layout  per slot the name of a window, of a key without one, or null
 */
export function showLayout(layout) {
  for (const slot of slots.keys()) current.set(slot, null);
  readLayout(layout);
  overOpen = false;
  expanded = null;
  applyChange();
}

function readSlots(drawing) {
  for (const frameEl of drawing.querySelectorAll("[data-frame]")) {
    const slot = frameEl.getAttribute("data-frame");
    slots.set(slot, { ...rectOf(frameEl), frameEl });
    current.set(slot, null);
  }
}

function readButtons(drawing) {
  for (const button of drawing.querySelectorAll("[data-button]")) {
    const label = button.querySelector("text").textContent.trim();
    categories.set(button.getAttribute("data-button"), { label, names: [] });
  }
}

// A layer hidden in Inkscape, to get at the window drawn under it, would hide its window on the page as well.
// So every layer around a window is shown.
function showLayers(el, drawing) {
  for (let layer = el.parentNode; layer !== drawing; layer = layer.parentNode) display([layer], true);
}

function readWindows(drawing) {
  // Windows are found by data- attribute, not by id: Inkscape renames ids on paste.
  for (const el of drawing.querySelectorAll(WINDOW_MARKS)) {
    const name = el.getAttribute("data-name");
    const home = el.getAttribute("data-slot");

    // Without a real home slot the shift is unknown, and of two windows on one name neither is the right one.
    // Either way it is hidden: example numbers that look live are worse than a hole.
    if (!slots.has(home) || windows.has(name)) {
      const why = windows.has(name) ? "another window has that name" : `its data-slot "${home}" is no slot`;
      console.warn(`KFD: window "${name}" is left out: ${why}.`, el);
      display([el], false);
      continue;
    }
    windows.set(name, { el, home });
    showLayers(el, drawing);

    // A window's name has to start with the data-button of its button.
    const category = categories.get(categoryOf(name));
    if (category === undefined) {
      console.warn(`KFD: window "${name}" fits no button. Buttons: ${[...categories.keys()].join(", ")}.`, el);
    } else {
      category.names.push(name);
    }
  }

  // A live piece outside every window and every key is never driven: its example number stays on screen and looks
  // real. A key's own pieces are driven by picker.js.
  const strays = [...drawing.querySelectorAll("[data-live]")]
    .filter((el) => el.closest(`${WINDOW_MARKS}, ${OVER_MARKS}, [data-button]`) === null);
  if (strays.length > 0) {
    console.warn(`KFD: ${strays.length} live pieces sit outside every window and stay as drawn.`, strays);
  }
}

/** The window that lies over the four slots. It stays where it is drawn, and is not displayed until its key opens it. */
function readOver(drawing) {
  const el = drawing.querySelector(OVER_MARKS);
  if (el === null) return;
  over = { el, name: el.getAttribute("data-name") };
  display([el], false);
  showLayers(el, drawing);
}

// The placeholder is drawn once. Two buttons without a window can be on screen at the same
// time, so every slot gets its own copy.
function copyPlaceholder(drawing) {
  const template = drawing.querySelector("[data-placeholder]");
  if (template === null || !slots.has(template.getAttribute("data-slot"))) {
    console.warn("KFD: the drawing has no placeholder. A button without a window opens an empty slot.");
    return;
  }
  display([template], false);
  for (const slot of slots.keys()) {
    const el = template.cloneNode(true);
    // An id may exist once on a page. The copies go without.
    el.removeAttribute("id");
    el.querySelectorAll("[id]").forEach((part) => part.removeAttribute("id"));
    position(el, template.getAttribute("data-slot"), slot);
    display([el], false);
    drawing.append(el);
    placeholders.set(slot, { el, nameEl: el.querySelector('[data-part="name"]') });
  }
}

/** The ground of an expanded window, and the controls that expand and shrink. */
function readExpandParts(drawing) {
  const fullEl = drawing.querySelector("[data-full-frame]");
  if (fullEl === null) {
    console.warn("KFD: the drawing has no ground for an expanded window. Windows cannot be expanded.");
    return;
  }
  // The ground stays where it is drawn, under the windows. Appended like the other parts it would cover them.
  full = { ...rectOf(fullEl.querySelector('[data-part="ground"]')), el: fullEl };
  for (const el of drawing.querySelectorAll("[data-expand]")) {
    expandControls.set(el.getAttribute("data-expand"), el);
    drawing.append(el);
  }
  shrinkControl = drawing.querySelector("[data-shrink]");
  if (shrinkControl !== null) drawing.append(shrinkControl);
}

/**
 * Reads slots, buttons, windows and the UI parts from the drawing and shows what the page starts with.
 * @param {SVGSVGElement} drawing  the drawing as it sits on the page
 */
export function startLayout(drawing) {
  readSlots(drawing);
  readButtons(drawing);
  readWindows(drawing);
  readOver(drawing);
  // Every UI part is appended to the drawing itself. That takes it out of its layer, which may be
  // hidden in Inkscape, and paints it on top of the windows.
  copyPlaceholder(drawing);
  readExpandParts(drawing);
  readLayout(settings.startScreen() ?? DEFAULT_LAYOUT);
  applyChange();
}
