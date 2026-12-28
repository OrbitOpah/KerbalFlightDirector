// Writes to pieces of the drawing. A part is a list of elements, and each helper touches the page only where the value
// changed: every touch makes the browser repaint, and most updates bring the same value. And it measures a text by its
// letters, which in the page's typeface are all as wide as each other.

import { CHAR_WIDE } from "./constants.js";

/** A place on the screen as text. Two decimals are plenty, and keep the markup short. */
export function px(number, decimals = 2) {
  const scale = 10 ** decimals;
  return String(Math.round(number * scale) / scale);
}

/** As px, with one decimal: what the graphs of ASCENT and the Relmo of RNDZ are drawn with. */
export function px1(number) {
  return px(number, 1);
}

/** "M x,y L x,y ..." through the points. */
export function lineOf(points) {
  return "M" + points.map((p) => `${px(p[0])},${px(p[1])}`).join("L");
}

export function set(els, name, value) {
  const text = String(value);
  for (const el of els) {
    if (el.getAttribute(name) !== text) el.setAttribute(name, text);
  }
}

export function setStyle(els, name, value) {
  for (const el of els) {
    if (el.style[name] !== value) el.style[name] = value;
  }
}

/** Shows or hides a part. "inline" is how CSS says "shown" for an SVG piece. */
export function display(els, on) {
  setStyle(els, "display", on ? "inline" : "none");
}

/** Colours a part from a mark of its own: data-color-on or data-color-off. */
export function colour(els, property, on) {
  for (const el of els) el.style[property] = el.getAttribute(on ? "data-color-on" : "data-color-off");
}

export function write(els, text) {
  for (const el of els) {
    if (el.textContent !== text) el.textContent = text;
  }
}

/** The parts of one picture, found by data-part inside its own group only. */
export function partsOf(el) {
  return (name) => [...el.querySelectorAll(`[data-part="${name}"]`)];
}

/** Place and size of a rect as drawn: { x, y, w, h } in px of the drawing. */
export function rectOf(el) {
  return {
    x: Number(el.getAttribute("x")),
    y: Number(el.getAttribute("y")),
    w: Number(el.getAttribute("width")),
    h: Number(el.getAttribute("height")),
  };
}

/** A text piece with the colour it is drawn in. */
export function textOf(el) {
  return { el, fill: el.style.fill };
}

/** A text piece that is cut or placed by its letters: with its size and where it is drawn, px. */
export function wordOf(el) {
  return { ...textOf(el), size: parseFloat(el.style.fontSize), x: Number(el.getAttribute("x")) };
}

/** How wide a text of this many letters is at this size, px. */
export function wideOf(letters, size) {
  return letters * CHAR_WIDE * size;
}

/** How many letters of this size a room of so many px holds. */
export function lettersIn(room, size) {
  return Math.max(0, Math.floor(room / (CHAR_WIDE * size) + 0.001));
}
