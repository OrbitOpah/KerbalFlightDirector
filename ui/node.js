// The pictures of the NODE window: the time bar of the picked node with its burn on it, and the controls, which light up,
// go grey and take the clicks and the typing for the model (plan.js).

import * as plan from "./plan.js";
import { startEntry } from "./entry.js";
import { display, partsOf, setStyle, write } from "./svg.js";
import { barX, paintBlock, paintTicks, placeMarks, readBar } from "./timebar.js";

// The bar of the picked node: { bar, node, burn }, times in s from now. No value = no node, or none ahead.
const TRACK = "kfd.node.track";
// The names of the controls that do something now, a space between two, and the step that is set.
const KEYS = "kfd.node.keys";
const STEP = "kfd.node.step";
// The typed height of Make node, km. A setting of the window and no value of the game: its text is written here.
const HEIGHT = "kfd.node.height";
// The data-plan of the box that height is typed into.
const HEIGHT_FIELD = "height";
// A typed burn: up to 9999.9 m/s either way, which is what its box holds with the cursor line behind it.
const BURN_SHAPE = { digits: 4, decimals: 1, signed: true, label: "Burn in m/s" };
// The typed height: up to 9999 km, which is what its box holds with the cursor line behind it.
const HEIGHT_SHAPE = { digits: 4, label: "Height in km" };

// The controls as read from the drawing, null before NODE was first shown. And the control under the mouse, or null.
let controlsView = null;
let hovered = null;
// The value box being typed into and its text so far: { field, text }. null = nobody is typing.
let typing = null;

function paintBar(view) {
  const track = view.read(TRACK);
  display(view.lineOff, track === undefined);
  // Everything else sits in one group. The example in the drawing must never pass for live.
  display(view.live, track !== undefined);
  if (track === undefined) return;

  const xOf = barX(view, track.bar);
  paintTicks(view, track.bar);
  const shown = new Map();
  const mark = view.marks.get("node");
  if (mark !== undefined) shown.set(mark, { x: xOf(track.node), rank: 0 });
  placeMarks(view, shown);
  paintBlock(view, track.bar, xOf, view.burn, view.burnBox, track.burn);
}

/**
 * Reads the time bar of the picked node.
 * @param {SVGGElement} el  the group with data-plot="node-time"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readPlanBarPlot(el, read) {
  const parts = partsOf(el);
  return {
    ...readBar(el),
    names: [TRACK],
    read,
    lineOff: parts("line-off"),
    live: parts("live"),
    burn: parts("burn"),
    burnBox: parts("burn-box"),
    show: paintBar,
  };
}

// A value box that takes typing. While a number is on its way in, the typed text and a blinking cursor line stand in
// for the value.
function paintField(field, usable) {
  // The node went while its number was typed: the typing ends with it.
  if (!usable && typing?.field === field) typing = null;
  const entering = typing?.field === field;
  display(field.number, !entering);
  display([...field.typed, ...field.caret], entering);
  if (entering) write(field.typed, typing.text);
  // Half a second on, half off. The browser runs it, no code per blink.
  if (entering && field.blink === null) {
    const blink = { duration: 1000, iterations: Infinity, easing: "steps(2, jump-none)" };
    field.blink = field.caret.map((el) => el.animate({ opacity: [1, 0] }, blink));
  } else if (!entering && field.blink !== null) {
    for (const run of field.blink) run.cancel();
    field.blink = null;
  }
  // Bright outline while typing and under the mouse. Otherwise none: the box is a value box like the others.
  const lit = entering || (usable && hovered === field.el);
  for (const el of field.outline) setStyle([el], "stroke", el.getAttribute(lit ? "data-color-hover" : "data-color-off"));
}

function paintControls(view) {
  const usable = (view.read(KEYS) ?? "").split(" ");
  const step = view.read(STEP);
  for (const control of view.controls) {
    const gone = !usable.includes(control.name);
    // A step preset is lit while its step is the one set.
    const on = control.step !== null && control.step === step;
    const mark = gone ? "data-color-gone" : on ? "data-color-on" : "data-color-off";
    control.box.style.fill = control.box.getAttribute(gone ? "data-color-gone-fill" : mark);
    // Bright outline under the mouse and while its number is typed, but not on a control that does nothing.
    const lit = !gone && (hovered === control.el || typing?.field.el === control.el);
    control.box.style.stroke = control.box.getAttribute(lit ? "data-color-hover" : mark);
    control.text.style.fill = control.text.getAttribute(mark);
  }
  const height = view.read(HEIGHT);
  for (const field of view.fields) {
    if (field.name === HEIGHT_FIELD && height !== undefined) write(field.number, String(height));
    paintField(field, usable.includes(field.name));
  }
}

/**
 * Reads the controls of the window: every element with data-plan that has a box to paint, and the value boxes that take
 * typing, which have a cursor line. A row of the plan has neither. The typed height is both.
 * @param {SVGGElement} el  the group with data-plot="node-controls"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readControlsPlot(el, read) {
  const all = [...el.querySelectorAll("[data-plan]")].map((each) => ({ el: each, name: each.getAttribute("data-plan") }));
  controlsView = {
    names: [KEYS, STEP, HEIGHT],
    read,
    controls: all.map((control) => ({
      ...control,
      // data-step on a step preset: the step it sets. null on every other control.
      step: control.el.hasAttribute("data-step") ? Number(control.el.getAttribute("data-step")) : null,
      box: control.el.querySelector('[data-part="box"]'),
      text: control.el.querySelector('[data-part="text"]'),
    })).filter((control) => control.box !== null && control.text !== null),
    fields: all.map((control) => {
      const parts = partsOf(control.el);
      const [outline, typed, caret] = ["field", "typed", "caret"].map(parts);
      // The number that gives way to the typing: the live value of a handle, or the own text of the typed height.
      const number = [...parts("number"), ...parts("text")];
      return { ...control, outline, number, typed, caret, blink: null };
    }).filter((field) => field.caret.length > 0),
    show: paintControls,
    // The window left the screen: a number half typed goes with it.
    stop: () => { typing = null; },
  };
  return controlsView;
}

/**
 * The bright outline on the control under the mouse.
 * @param {Element|null} el  a [data-plan] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  if (controlsView !== null) paintControls(controlsView);
}

// Typing into a value box. The first key replaces the old number, as in every typed field of the page.
function startTyping(field, refresh) {
  const mine = { field, text: "" };
  // An entry that is open elsewhere ends in this call, before this one is set.
  startEntry(field.name === HEIGHT_FIELD ? HEIGHT_SHAPE : BURN_SHAPE, (text) => {
    if (typing !== mine) return;
    mine.text = text;
    paintControls(controlsView);
  }, (text) => {
    if (typing !== mine) return;
    typing = null;
    // Enter with a number takes it. Esc, a click elsewhere, or Enter on no number: the old one stays.
    if (text !== null && text !== "" && Number.isFinite(Number(text))) plan.enter(field.name, Number(text));
    refresh();
    paintControls(controlsView);
  });
  typing = mine;
  paintControls(controlsView);
}

/**
 * A click on a control, on a value box that takes typing, or on a row of the plan.
 * @param {Element} el  the [data-plan] element that was hit
 * @param {() => void} refresh  repaints the window at once: the page changes its own plan before the game answers
 */
export function clickControl(el, refresh) {
  const name = el.getAttribute("data-plan");
  const field = controlsView?.fields.find((each) => each.el === el);
  if (field === undefined) {
    plan.press(name, Number(el.getAttribute("data-step")));
    refresh();
  } else if ((controlsView.read(KEYS) ?? "").split(" ").includes(name)) {
    startTyping(field, refresh);
  }
}
