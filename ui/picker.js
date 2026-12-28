// Everything the mouse does: the buttons and their picker (a small map of the four slots, a click on a pane puts the
// window there), the key that opens the menu of the layouts, the expand, shrink and close controls, and the controls inside
// a window or the menu: their own files work those. Needs the "UI parts" layer of the drawing.

import * as layout from "./layout.js";
import * as layoutmenu from "./layoutmenu.js";
import * as ascent from "./ascent.js";
import * as attitude from "./attitude.js";
import * as rndz from "./rndz.js";
import * as node from "./node.js";
import * as power from "./power.js";
import * as land from "./land.js";
import * as xfer from "./xfer.js";
import * as slice from "./slice.js";
import * as status from "./status.js";
import * as track from "./track.js";
import * as sci from "./sci.js";
import * as setup from "./setup.js";
import { refreshNow, showWindow } from "./binder.js";
import { display, partsOf, rectOf, set } from "./svg.js";

// px. Half of a 3 px line: the outline of a rect reaches this far past its x and y.
const HALF_LINE = 1.5;

// px between a key and its picker, as between every two boxes of the screen.
const KEY_GAP = 8;

// The keys: { el, name, over, menu, textEl, edgeOn, edgeOff, where, whereAll, panes, area, inTopBar }. area = the key's box in drawing px.
// name = what its panes place: its window, or its own name. over, menu = no picker: it opens the window over the slots, or the menu.
let buttons = [];

// The outline round the slot a hovered pane stands for. null in a drawing without one.
let slotHover = null;

// The picker as drawn: { el, box, panes }. null in a drawing without one.
let template = null;

// The key whose picker is open, or null.
let open = null;

// The pane under the mouse, or null.
let hovered = null;

const CONTROLS = "[data-expand], [data-shrink], [data-close]";

// The control under the mouse, or null.
let hoveredControl = null;

// The control that is dragged, with the file that works it: { el, owner }. null = no drag.
let dragged = null;

// The controls inside the windows: the marks that find them in the drawing, and the file that takes their clicks and the pointer.
// A file with wheelControl or pressControl gets the wheel and the drags too, one with clickAway every click on none of its controls.
const IN_WINDOWS = [
  // The target field of ASCENT, its presets and LOG.
  { marks: "[data-entry], [data-preset], [data-log]", owner: ascent },
  // The aim buttons of FLIGHT, its SAS / GUIDE switch and its invert buttons.
  { marks: "[data-aim], [data-aimmode], [data-invert]", owner: attitude },
  // The node buttons of RNDZ.
  { marks: "[data-node]", owner: rndz },
  // The controls of NODE and the rows of its flight plan.
  { marks: "[data-plan]", owner: node },
  // The controls of POWER: its span field and every button, arrow and arrow head.
  { marks: "[data-power]", owner: power },
  // The keys of LAND: the seven of its bottom row, and Range and Site under its scope.
  { marks: "[data-land]", owner: land },
  // The controls of XFER: the page, trip and action buttons, the scroll arrows, and the rows with their arrow heads.
  { marks: "[data-xfer]", owner: xfer },
  // The controls of ENTRY: ARM, DEPLOY and AEROBRAKE.
  { marks: "[data-reentry]", owner: slice },
  // The log and the crew of STATUS with their scroll bars, and the arrows of its broken parts.
  { marks: "[data-status]", owner: status },
  // The keys of TRACK's bar, and its map, where a click picks.
  { marks: "[data-track]", owner: track },
  // The keys of SCI: its page keys, the arrow keys of its two lists, the keys of a row and those under the tables.
  { marks: "[data-sci]", owner: sci },
  // The keys of SETUP.
  { marks: "[data-setup]", owner: setup },
];

function paintPanes() {
  for (const pane of template.panes) {
    const lit = layout.slotOf(open.name) === pane.slot;
    const colour = pane.el.getAttribute(lit ? "data-color-on" : "data-color-off");
    pane.el.style.fill = colour;
    // The outline has the pane's own colour until the mouse is on it. Same size either way.
    pane.el.style.stroke = pane.el === hovered ? pane.el.getAttribute("data-color-hover") : colour;
  }
}

/**
 * The hover preview: an outline round one slot.
 * @param {string|null} slot  null = no preview
 */
function paintSlotHover(slot) {
  if (slotHover === null) return;
  const place = slot === null ? undefined : layout.placeOf(slot);
  if (place !== undefined) {
    set(slotHover, "x", place.x + HALF_LINE);
    set(slotHover, "y", place.y + HALF_LINE);
  }
  display(slotHover, place !== undefined);
}

/** Every key shows whether its window is on screen, and in which slot: one lit pane of four, or one block when it fills the area. */
function paintButtons() {
  for (const button of buttons) {
    const slot = layout.slotOf(button.name);
    const on = button.menu ? layoutmenu.isMenuOpen() : button.over ? layout.isOverOpen() : slot !== null;
    button.textEl.style.fill = button.textEl.getAttribute(on ? "data-color-on" : "data-color-off");
    display(button.edgeOn, on);
    display(button.edgeOff, !on);
    display(button.where, on);
    display(button.whereAll, slot !== null && slot === layout.expandedSlot());
    for (const pane of button.panes) {
      const lit = pane.getAttribute("data-where") === slot;
      pane.style.fill = pane.getAttribute(lit ? "data-color-on" : "data-color-off");
    }
  }
}

function closePicker() {
  if (open === null) return;
  template.el.style.display = "none";
  open = null;
  hovered = null;
  paintSlotHover(null);
}

function openPicker(button) {
  closePicker();
  if (template === null) return;

  const area = button.area;
  const box = template.box;
  // Centred on the middle of the key. Rounded to whole px: the template is drawn on the
  // half-pixel grid, and a fraction would smear its 3 px lines.
  const dx = Math.round(area.x + area.w / 2 - (box.x + box.w / 2));
  // Top keys: hangs under the key. Bottom keys: stands over it.
  const top = button.inTopBar ? area.y + area.h + KEY_GAP + HALF_LINE : area.y - KEY_GAP - HALF_LINE - box.h;

  template.el.style.translate = `${dx}px ${top - box.y}px`;
  template.el.style.display = "inline";
  open = button;
  paintPanes();
}

/** Takes the menu of the layouts off the screen: its key goes dark with it. */
function closeMenu() {
  if (!layoutmenu.isMenuOpen()) return;
  layoutmenu.closeMenu();
  paintButtons();
}

/** A click on a pane of the open picker. */
function choose(paneEl) {
  const pane = template.panes.find((candidate) => candidate.el === paneEl);
  // A lit pane means the window is there already: the click closes it.
  if (layout.slotOf(open.name) === pane.slot) layout.clear(pane.slot);
  else layout.place(open.name, pane.slot);
  closePicker();
  paintButtons();
}

/** Makes one pane the hovered one, or none with null. */
function hover(paneEl) {
  if (open === null || paneEl === hovered) return;
  hovered = paneEl;
  paintPanes();
  // While one window fills the area, or lies over it, the four slots are not on screen: nothing to outline.
  const noSlots = layout.isExpanded() || layout.isOverOpen();
  paintSlotHover(hovered === null || noSlots ? null : hovered.getAttribute("data-pane"));
}

/** Lights the brackets of the expand or shrink control under the mouse, or the cross of the close control. null = of none. */
function hoverControl(controlEl) {
  if (controlEl === hoveredControl) return;
  const paint = (el, attribute) => {
    for (const line of el.querySelectorAll('[data-part="bracket"], [data-part="cross"]')) line.style.stroke = line.getAttribute(attribute);
  };
  if (hoveredControl !== null) paint(hoveredControl, "data-color-off");
  if (controlEl !== null) paint(controlEl, "data-color-hover");
  hoveredControl = controlEl;
}

/** The close control of the window that lies over the slots: its key goes dark with it. */
function closeOver() {
  layout.closeOver();
  paintButtons();
}

/** A click on a key, or with button undefined on nothing at all: the picker and the menu open and close. */
function clickKey(button) {
  // The key of the window over the slots has no picker: a click opens that window, the next one closes it.
  if (button !== undefined && button.over) {
    closePicker();
    closeMenu();
    layout.toggleOver();
    paintButtons();
    return;
  }
  // The key of the menu: a click opens it, the next one closes it.
  if (button !== undefined && button.menu) {
    closePicker();
    if (layoutmenu.isMenuOpen()) layoutmenu.closeMenu();
    else layoutmenu.openMenu();
    paintButtons();
    return;
  }
  closeMenu();
  // Anywhere else closes the picker and the menu. So does the key that opened the picker.
  if (button === undefined || open === button) {
    closePicker();
    return;
  }
  openPicker(button);
}

// One click handler for the whole drawing.
function onClick(event) {
  for (const { marks, owner } of IN_WINDOWS) {
    if (owner.clickAway !== undefined && event.target.closest(marks) === null) owner.clickAway(refreshNow);
  }

  const paneEl = event.target.closest("[data-pane]");
  if (paneEl !== null) {
    choose(paneEl);
    return;
  }
  // Inside the picker and next to a pane: a miss by a hair. The picker stays.
  if (event.target.closest("[data-picker]") !== null) return;

  const inMenuEl = event.target.closest("[data-layout]");
  if (inMenuEl !== null) {
    // A layout that went onto the screen closes the menu, as a choice closes the picker. Typing and saving leave it open.
    if (layoutmenu.clickControl(inMenuEl)) layoutmenu.closeMenu();
    paintButtons();
    // SETUP shows the places too, and it can be open under the menu: what was saved here reaches it at once.
    if (layout.isOverOpen()) refreshNow();
    return;
  }
  // Inside the menu and on none of its controls: the menu stays as well.
  if (event.target.closest("[data-menu]") !== null) return;

  const controlEl = event.target.closest(CONTROLS);
  if (controlEl !== null) {
    closePicker();
    closeMenu();
    // The control is about to leave the screen. It must not come back still lit.
    hoverControl(null);
    // data-expand holds the slot. The shrink control has no such mark.
    const slot = controlEl.getAttribute("data-expand");
    if (slot !== null) layout.expand(slot);
    else if (controlEl.hasAttribute("data-close")) closeOver();
    else layout.shrink();
    paintButtons();
    return;
  }

  for (const { marks, owner } of IN_WINDOWS) {
    const inWindowEl = event.target.closest(marks);
    if (inWindowEl === null) continue;
    closePicker();
    closeMenu();
    owner.clickControl(inWindowEl, refreshNow, pointIn(inWindowEl, event));
    return;
  }

  const buttonEl = event.target.closest("[data-button]");
  clickKey(buttons.find((candidate) => candidate.el === buttonEl));
}

function onPointerOver(event) {
  hover(event.target.closest("[data-pane]"));
  hoverControl(event.target.closest(CONTROLS));
  layoutmenu.hoverControl(event.target.closest("[data-layout]"));
  for (const { marks, owner } of IN_WINDOWS) owner.hoverControl(event.target.closest(marks));
}

function onPointerLeave() {
  hover(null);
  hoverControl(null);
  layoutmenu.hoverControl(null);
  for (const { owner } of IN_WINDOWS) owner.hoverControl(null);
}

/** The control inside a window an event hit, with the file that works it: { el, owner }. null = none. */
function controlAt(event) {
  for (const { marks, owner } of IN_WINDOWS) {
    const el = event.target.closest(marks);
    if (el !== null) return { el, owner };
  }
  return null;
}

/** Where the pointer is, in the px a control is drawn in: its window may be moved to another slot, or blown up. */
function pointIn(el, event) {
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(el.getScreenCTM().inverse());
  return { x: point.x, y: point.y };
}

function onWheel(event) {
  const hit = controlAt(event);
  // With Ctrl the wheel is the browser's zoom.
  if (hit === null || event.ctrlKey) return;
  hit.owner.wheelControl?.(hit.el, event.deltaY, event.deltaMode === WheelEvent.DOM_DELTA_LINE, refreshNow);
}

function onPointerDown(event) {
  const hit = controlAt(event);
  if (hit === null || event.button !== 0 || hit.owner.pressControl === undefined) return;
  if (!hit.owner.pressControl(hit.el, pointIn(hit.el, event), refreshNow)) return;
  dragged = hit;
  // The drag goes on when the pointer leaves the control, and ends when the button comes up anywhere.
  event.currentTarget.setPointerCapture(event.pointerId);
}

function onPointerMove(event) {
  if (dragged !== null) dragged.owner.dragControl(pointIn(dragged.el, event), refreshNow);
}

function onPointerUp() {
  if (dragged === null) return;
  dragged.owner.releaseControl();
  dragged = null;
}

function readTemplate(el) {
  return {
    el,
    // The outline as drawn. openPicker() works out the move from here.
    box: rectOf(el.querySelector('[data-part="box"]')),
    // slot = the slot the pane stands for.
    panes: [...el.querySelectorAll("[data-pane]")].map((paneEl) => ({ el: paneEl, slot: paneEl.getAttribute("data-pane") })),
  };
}

function readButton(el, middle) {
  const parts = partsOf(el);
  const category = el.getAttribute("data-button");
  // The first rect of a key is its box.
  const area = rectOf(el.querySelector("rect"));
  return {
    el,
    name: layout.windowsOf(category)[0] ?? category,
    over: layout.opensOver(category),
    menu: layoutmenu.opensMenu(category),
    textEl: el.querySelector("text"),
    edgeOn: parts("edge-on"),
    edgeOff: parts("edge-off"),
    where: parts("where"),
    whereAll: parts("where-all"),
    panes: [...el.querySelectorAll("[data-where]")],
    area,
    inTopBar: area.y + area.h / 2 < middle,
  };
}

/**
 * Finds the keys, the picker, the menu of the layouts and the slot outline in the drawing and starts listening for clicks.
 * Runs after startLayout(): it asks layout.js which windows exist.
 * @param {SVGSVGElement} drawing  the drawing as it sits on the page
 */
export function startPicker(drawing) {
  // A key above the middle of the drawing is in the top row.
  const middle = drawing.viewBox.baseVal.height / 2;
  // Before the keys are read: one of them is the key of the menu.
  layoutmenu.startMenu(drawing);
  buttons = [...drawing.querySelectorAll("[data-button]")].map((el) => readButton(el, middle));

  const hoverEl = drawing.querySelector("[data-slot-hover]");
  if (hoverEl !== null) {
    slotHover = [hoverEl];
    // Last in the drawing = painted on top of the windows.
    drawing.append(hoverEl);
  }

  const templateEl = drawing.querySelector("[data-picker]");
  if (templateEl === null) {
    console.warn("KFD: the drawing has no picker. The buttons do nothing.");
  } else {
    template = readTemplate(templateEl);
    templateEl.style.display = "none";
    // Last in the drawing = painted on top of the windows. It also gets the picker out of
    // its layer, which may be hidden in Inkscape.
    drawing.append(templateEl);
  }

  // A key's own live pieces stay live from page load on, whatever is on screen. POWER's LOW reads charge.js, whose keys
  // are asked for from page load anyway.
  for (const button of buttons) {
    if (button.el.querySelector("[data-live]") === null) continue;
    showWindow(button.el, `key ${button.el.getAttribute("data-button")}`);
  }

  // A key takes one window. A second one drawn for it has no pane to open it.
  for (const button of buttons) {
    const category = button.el.getAttribute("data-button");
    const lost = layout.windowsOf(category).slice(1);
    if (lost.length > 0) console.warn(`KFD: no pane of the picker opens ${lost.join(", ")}. Key ${category} takes one window.`);
  }

  drawing.addEventListener("click", onClick);
  drawing.addEventListener("pointerover", onPointerOver);
  drawing.addEventListener("pointerleave", onPointerLeave);
  // passive: the page never stops the wheel, so the browser need not wait for the answer.
  drawing.addEventListener("wheel", onWheel, { passive: true });
  drawing.addEventListener("pointerdown", onPointerDown);
  drawing.addEventListener("pointermove", onPointerMove);
  drawing.addEventListener("pointerup", onPointerUp);
  drawing.addEventListener("pointercancel", onPointerUp);

  paintButtons();
}
