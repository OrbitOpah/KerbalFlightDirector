// The pictures of the POWER window: the chart, the rows of the sources and the loads with their cells, and the controls,
// which take the clicks and the typing for the model (charge.js): the span field, its presets, the two scroll arrows,
// the arrow heads and name buttons of the rows, and the strip.

import * as charge from "./charge.js";
import { GLIDE_MIN_PX, NO_DATA_COLOUR, NO_DATA_TEXT } from "./constants.js";
import { startEntry } from "./entry.js";
import { startGlide, stopGlide } from "./glide.js";
import { display, lineOf, partsOf, px, set, write } from "./svg.js";

// The span in min, and what the chart, the rows and the strip show: the fields chart, rows and strip of charge.update().
const SPAN = "kfd.power.span";
const CHART = "kfd.power.chart";
const ROWS = "kfd.power.rows";
const STRIP = "kfd.power.strip";
// The span field holds this many digits.
const SPAN_DIGITS = 4;

// The clicked pictures as read from the drawing, null before POWER was first shown.
let spanView = null;
let rowsView = null;
let stripView = null;
// The control under the mouse, and the digits being typed. typed: null = nobody is typing.
let hovered = null;
let typed = null;

/** Seconds back from now as the chart writes them: hours, minutes and seconds, a part that is 0 left out. */
function agoText(seconds) {
  const total = Math.round(seconds);
  const parts = [[Math.floor(total / 3600), "h"], [Math.floor(total % 3600 / 60), "m"], [total % 60, "s"]];
  return "-" + parts.filter(([count]) => count > 0).map(([count, unit]) => `${count}${unit}`).join(" ");
}

/** A number on the chart's axis, with the decimals its step needs. */
function tickText(value, step) {
  return value === 0 ? "0" : value.toFixed(step >= 1 ? 0 : step >= 0.1 ? 1 : 2);
}

/**
 * Puts the sliding parts of a picture where the update has them, or lets them glide there from where they stood.
 * Now is at the left end of a picture and time runs to the right, so the parts slide to the right.
 * @param {number} shift  where the parts belong, px to the right of where they are drawn
 * @param {number} moved  how far the picture has come since the last update, px
 */
function slideTo(view, shift, moved) {
  if (moved < GLIDE_MIN_PX) {
    stopGlide(view);
    set(view.slide, "transform", `translate(${Math.round(shift)},0)`);
    return;
  }
  const place = (t) => set(view.slide, "transform", `translate(${px(shift - (1 - t) * moved)},0)`);
  // Placed at once as well: the parts already show the new update, and must not flash at its end before the first frame.
  place(0);
  startGlide(view, place);
}

// The stretches of columns that have data, as [first, end) pairs. NaN = no data.
function runsOf(values) {
  const runs = [];
  let first = -1;
  for (let column = 0; column <= values.length; column += 1) {
    const has = column < values.length && !Number.isNaN(values[column]);
    if (has && first < 0) first = column;
    if (!has && first >= 0) {
      runs.push([first, column]);
      first = -1;
    }
  }
  return runs;
}

// The stepped edge along the tops of the columns first to end: its corners, from the oldest on. A corner only where the
// height changes, so a steady rate is two points.
function stepsOf(values, [first, end], xOf, yOf) {
  const points = [];
  let y;
  for (let column = first; column < end; column += 1) {
    const next = yOf(values[column]);
    if (next === y) continue;
    if (y !== undefined) points.push([xOf(column), y]);
    points.push([xOf(column), next]);
    y = next;
  }
  points.push([xOf(end), y]);
  return points;
}

// Makes the chart taller by a count of px: the top line of its scale stays, the 0 line goes down by all of it and the
// lines between by their share, on whole px.
function stretchChart(view, taller) {
  if (taller === view.taller) return;
  view.taller = taller;
  const steps = view.lines.length;
  view.lines.forEach((line, at) => set(line, "transform", `translate(0,${Math.round(taller * (steps - at) / steps)})`));
  set(view.side, "y2", view.zero + taller);
}

function paintChart(view) {
  const span = view.read(SPAN);
  const chart = view.read(CHART);
  // Every row place that is not taken is room for the chart.
  const taller = (view.read(ROWS)?.free ?? 0) * view.grow;
  const zero = view.zero + taller;
  stretchChart(view, taller);
  // The labels stand at even parts of the span, the oldest last. "now" at the left end is drawn.
  const parts = view.timeLabels.length;
  if (span !== undefined) view.timeLabels.forEach((el, at) => write([el], agoText(span * 60 * (at + 1) / parts)));

  display([...view.slide, ...view.tickLabels], chart !== undefined);
  if (chart === undefined) {
    stopGlide(view);
    return;
  }
  view.tickLabels.forEach((el, at) => write([el], tickText(chart.step * at, chart.step)));

  const wide = view.width / chart.columns;
  // The columns are counted from the oldest, which stands at the right end.
  const xOf = (column) => view.x + view.width - (column - chart.spare) * wide;
  const heightOf = (rate) => rate / chart.top * (zero - view.top);
  // On whole px, where the level stretches of the 2 px line and of the bands are sharp.
  const lineY = (rate) => Math.round(zero - heightOf(rate));
  const bandY = lineY;

  const runs = runsOf(chart.gen);
  set(view.gen, "d", runs.map((run) => lineOf(stepsOf(chart.gen, run, xOf, lineY))).join(""));
  view.bands.forEach((el, at) => {
    const top = chart.stacks[at];
    display([el], top !== undefined);
    if (top === undefined) return;
    const under = chart.stacks[at - 1];
    const shape = (run) => {
      const floor = under === undefined
        ? [[xOf(run[0]), bandY(0)], [xOf(run[1]), bandY(0)]]
        : stepsOf(under, run, xOf, bandY);
      return lineOf([...stepsOf(top, run, xOf, bandY), ...floor.reverse()]) + "Z";
    };
    set([el], "d", runs.map(shape).join(""));
  });
  slideTo(view, -chart.shift * wide, chart.moved * wide);
}

/**
 * Reads the chart. On its group: data-x and data-width, the span from now at its left end in px, data-zero and
 * data-top, the y of 0 and of the top of the axis as drawn, and data-grow, the px it grows for a row place not taken.
 * A piece that stands on a line of the scale carries data-line, the line's number from 0 up.
 * @param {SVGGElement} el  the group with data-plot="power-chart"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readChartPlot(el, read) {
  const parts = partsOf(el);
  const mark = (name) => Number(el.getAttribute(name));
  return {
    names: [CHART, SPAN, ROWS],
    read,
    x: mark("data-x"),
    width: mark("data-width"),
    zero: mark("data-zero"),
    top: mark("data-top"),
    grow: mark("data-grow"),
    // The px the chart is taller than drawn.
    taller: 0,
    // The lines of the scale that move, from the 0 line up: the pieces on each. The top line has no entry.
    lines: parts("tick-label").slice(1).map((_, at) => [...el.querySelectorAll(`[data-line="${at}"]`)]),
    side: parts("side"),
    slide: parts("slide"),
    // A pool of bands, used from the first one up. Each keeps the colour it is drawn in.
    bands: parts("band"),
    gen: parts("gen"),
    tickLabels: parts("tick-label"),
    timeLabels: parts("time-label"),
    frame: 0,
    show: paintChart,
    stop: stopGlide,
  };
}

// The arrow head and the name button of a kind's row, as the row and the mouse have them.
function paintRowControls(place) {
  const row = place.row;
  if (row === undefined || row.part) return;
  display(place.headShut, !row.open);
  display(place.headOpen, row.open);
  for (const head of [...place.headShut, ...place.headOpen]) {
    head.style.stroke = head.getAttribute(hovered === place.openEl ? "data-color-hover" : "data-color-off");
  }
  if (!row.switched) return;
  const state = row.on ? "data-color-on" : "data-color-off";
  for (const box of place.switchBox) {
    box.style.fill = box.getAttribute(state);
    box.style.stroke = box.getAttribute(hovered === place.switchEl ? "data-color-hover" : state);
  }
  for (const name of place.switchName) name.style.fill = name.getAttribute(state);
}

// The name of a kind's row: a plain word, or a button for a kind that can be switched.
function paintName(place, row) {
  if (row.name === place.shownName && row.switched === place.shownSwitched) return;
  place.shownName = row.name;
  place.shownSwitched = row.switched;
  display(place.name, !row.switched);
  display(place.switch, row.switched);
  write(row.switched ? place.switchName : place.name, row.name);
  // Both are measured while the word is displayed. The box is as wide as the word and the room the drawing leaves on
  // each side of it. The click area that opens the kind reaches over a plain word: a button takes its own clicks.
  if (row.switched) set(place.switchBox, "width", Math.round(place.switchName[0].getComputedTextLength()) + place.pad);
  set(place.hit, "width", place.hitWidth + (row.switched ? 0 : place.nameGap + Math.round(place.name[0].getComputedTextLength())));
}

// One row place. row: its entry in the model's rows, undefined for a place that is not taken. colours: the kind place
// whose colours the row has, which for a kind is its own place.
function paintRow(place, row, colours) {
  display([place.el], row !== undefined);
  place.row = row;
  if (row === undefined) return;

  if (place.colours !== colours) {
    // A part row that changes sides: everything it shows is painted again.
    place.colours = colours;
    place.shownText = undefined;
    place.shownCells = [];
  }
  if (row.part) write(place.name, row.name);
  else paintName(place, row);
  paintRowControls(place);

  const text = row.text ?? NO_DATA_TEXT;
  if (text !== place.shownText) {
    place.shownText = text;
    write(place.number, text);
    for (const el of place.number) el.style.fill = row.text === undefined ? NO_DATA_COLOUR : colours.numberColour;
  }
  // Only the cells whose shade changed are touched: most updates change none.
  place.cells.forEach((cell, at) => {
    const shade = row.cells[at];
    if (shade === place.shownCells[at]) return;
    place.shownCells[at] = shade;
    cell.style.display = shade < 0 ? "none" : "inline";
    if (shade >= 0) cell.style.fill = colours.shades[shade];
  });
}

function paintArrows(view) {
  const rows = view.read(ROWS);
  for (const arrow of view.arrows) {
    // An arrow that cannot scroll further is the outline of a control that cannot be used.
    const usable = rows?.[arrow.name] === true;
    const mark = usable ? "data-color-off" : "data-color-gone";
    arrow.box.style.fill = arrow.box.getAttribute(usable ? "data-color-off" : "data-color-gone-fill");
    arrow.box.style.stroke = arrow.box.getAttribute(hovered === arrow.el && usable ? "data-color-hover" : mark);
    arrow.head.style.stroke = arrow.head.getAttribute(mark);
  }
}

function paintRows(view) {
  const rows = view.read(ROWS);
  const sources = rows?.sources ?? [];
  const loads = rows?.loads ?? [];
  const pitch = view.rowPitch;
  // The rows stand on the bottom of their room: a row place that is not taken moves all of them one row down. The loads
  // are drawn under a full set of source places, and stand a row higher for each of those that no row takes.
  const down = (rows?.free ?? 0) * pitch;
  const loadsDown = rows === undefined ? 0 : down + (sources.length - view.sources.length) * pitch;
  set(view.loadsPart, "transform", `translate(0,${loadsDown})`);

  // A kind goes into the next kind place of its list and a part type into the next part place, each moved to where its
  // row stands. y: where the first row of the list stands. inside: how far the list's own places are moved as one.
  const spare = [...view.parts];
  const fill = (list, places, y, inside) => {
    const kinds = [...places];
    list.forEach((row, at) => {
      const place = row.part ? spare.shift() : kinds.shift();
      paintRow(place, row, places[0]);
      set([place.el], "transform", `translate(0,${y + at * pitch - place.top - (row.part ? 0 : inside)})`);
    });
    for (const place of kinds) paintRow(place, undefined);
  };
  fill(sources, view.sources, view.sources[0].top + down, 0);
  fill(loads, view.loads, view.loads[0].top + loadsDown, loadsDown);
  for (const place of spare) paintRow(place, undefined);

  write(view.count, rows?.count ?? "");
  paintArrows(view);
  if (rows === undefined) stopGlide(view);
  else slideTo(view, -rows.shift * view.pitch, rows.moved * view.pitch);
}

// What a kind place and a part place share. The cells are the children of the part "cells"; the drawing has the newest
// cell first. top: the y of the row place the piece is drawn in.
function readPlace(el, top) {
  const parts = partsOf(el);
  return {
    el,
    top,
    name: parts("name"),
    number: parts("number"),
    cells: [...parts("cells")[0].children].reverse(),
    // The row it shows, as the model handed it over, and the kind place whose colours it has. undefined = nothing yet.
    row: undefined,
    colours: undefined,
    // What it shows now. undefined and an empty list: nothing yet, which forces the first paint.
    shownName: undefined,
    shownSwitched: undefined,
    shownText: undefined,
    shownCells: [],
  };
}

// The place of a kind's row. Its part "cells" carries the colours of the cells: data-color-0 for a cell that gave or
// took nothing, data-color-1 to data-color-4 from dark to light. The part rows under the kind have the same colours.
function readRow(el) {
  const parts = partsOf(el);
  const [open, hit, switchEl, switchBox, switchName, cells] = ["open", "hit", "switch", "switch-box", "switch-name", "cells"].map(parts);
  const place = readPlace(el, Number(cells[0].children[0].getAttribute("y")));
  const x = (piece) => Number(piece[0].getAttribute("x"));
  return {
    ...place,
    openEl: open[0],
    hit,
    // The click area as drawn covers the arrow head, px, and this far behind it the name starts.
    hitWidth: Number(hit[0].getAttribute("width")),
    nameGap: x(place.name) - x(hit) - Number(hit[0].getAttribute("width")),
    headShut: parts("head-shut"),
    headOpen: parts("head-open"),
    switch: switchEl,
    switchEl: switchEl[0],
    switchBox,
    switchName,
    // The room between the box and the word, on both sides, px.
    pad: 2 * (x(switchName) - x(switchBox)),
    // Colour as drawn, to put back after the grey of no data.
    numberColour: place.number[0].style.fill,
    shades: [0, 1, 2, 3, 4].map((shade) => cells[0].getAttribute(`data-color-${shade}`)),
  };
}

/**
 * Reads the rows: the places of the sources and of the loads in the order of the drawing, the places of the part rows,
 * which carry data-row-y, the y of the row place they are drawn in, the count behind "Loads" and the two scroll arrows.
 * @param {SVGGElement} el  the group with data-plot="power-rows"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readRowsPlot(el, read) {
  const parts = partsOf(el);
  const placesOf = (kind) => [...el.querySelectorAll(`[data-row="${kind}"]`)];
  const sources = placesOf("source").map(readRow);
  rowsView = {
    names: [ROWS],
    read,
    sources,
    loads: placesOf("load").map(readRow),
    parts: placesOf("part").map((place) => readPlace(place, Number(place.getAttribute("data-row-y")))),
    // Every row's cells slide as one.
    slide: parts("cells"),
    // From one cell to the next, px.
    pitch: Number(sources[0].cells[0].getAttribute("x")) - Number(sources[0].cells[1].getAttribute("x")),
    // The Loads line and the load places as one part, and the px from one row to the next.
    loadsPart: parts("loads"),
    rowPitch: sources[1].top - sources[0].top,
    count: parts("count"),
    arrows: ["up", "down"].map((name) => {
      const arrowEl = el.querySelector(`[data-power="${name}"]`);
      return { el: arrowEl, name, box: arrowEl.querySelector('[data-part="box"]'), head: arrowEl.querySelector('[data-part="arrow"]') };
    }),
    frame: 0,
    show: paintRows,
    stop: stopGlide,
  };
  return rowsView;
}

// One button of the strip. state: "on" = lit, "off" = it can be pressed, "gone" = the outline of a control that cannot be used.
function paintButton(button, state) {
  const mark = `data-color-${state}`;
  button.box.style.fill = button.box.getAttribute(state === "gone" ? "data-color-gone-fill" : mark);
  button.box.style.stroke = button.box.getAttribute(hovered === button.el && state !== "gone" ? "data-color-hover" : mark);
  button.text.style.fill = button.text.getAttribute(mark);
}

function paintStrip(view) {
  const strip = view.read(STRIP);
  // The model has the pair of the fuel cells only with a fuel cell aboard.
  display(view.pair, view.pairNames.every((name) => strip?.has(name)));
  for (const button of view.buttons) paintButton(button, strip?.get(button.name) ?? "gone");
}

/**
 * Reads the strip. A button carries data-set, its name in the strip of charge.update(). The part "fcell" holds what
 * shows only with a fuel cell aboard.
 * @param {SVGGElement} el  the group with data-plot="power-strip"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readPowerStripPlot(el, read) {
  const pair = partsOf(el)("fcell");
  const buttons = [...el.querySelectorAll('[data-power="set"]')].map((button) => ({
    el: button,
    name: button.getAttribute("data-set"),
    box: button.querySelector('[data-part="box"]'),
    text: button.querySelector('[data-part="text"]'),
  }));
  stripView = {
    names: [STRIP],
    read,
    buttons,
    pair,
    pairNames: buttons.filter((button) => pair[0].contains(button.el)).map((button) => button.name),
    show: paintStrip,
  };
  return stripView;
}

function paintSpan(view) {
  const minutes = view.read(SPAN);
  // Typing starts on an empty field: an old number left standing reads as if the new digits went behind it.
  write(view.number, typed !== null ? typed : String(minutes));
  display(view.caret, typed !== null);
  // The cursor line blinks while a number is on its way in: half a second on, half off. The browser runs it, no code per blink.
  if (typed !== null && view.blink === null) {
    view.blink = view.caret.map((el) => el.animate({ opacity: [1, 0] }, { duration: 1000, iterations: Infinity, easing: "steps(2, jump-none)" }));
  } else if (typed === null && view.blink !== null) {
    for (const run of view.blink) run.cancel();
    view.blink = null;
  }
  // Bright outline while typing and under the mouse. Otherwise the field's own colour: no outline to see.
  for (const el of view.field) {
    const lit = typed !== null || hovered === view.entry;
    el.style.stroke = el.getAttribute(lit ? "data-color-hover" : "data-color-off");
  }
  for (const preset of view.presets) {
    // No preset is lit while a number is on its way in.
    const state = typed === null && minutes === preset.minutes ? "data-color-on" : "data-color-off";
    preset.box.style.fill = preset.box.getAttribute(state);
    preset.box.style.stroke = preset.box.getAttribute(hovered === preset.el ? "data-color-hover" : state);
    preset.text.style.fill = preset.text.getAttribute(state);
  }
}

/**
 * Reads the span field and its presets. A preset carries data-minutes, the span it sets.
 * @param {SVGGElement} el  the group with data-plot="power-span"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readSpanPlot(el, read) {
  const parts = partsOf(el);
  spanView = {
    names: [SPAN],
    read,
    entry: el.querySelector('[data-power="span"]'),
    field: parts("field"),
    number: parts("number"),
    caret: parts("caret"),
    blink: null,
    presets: [...el.querySelectorAll('[data-power="preset"]')].map((preset) => ({
      el: preset,
      minutes: Number(preset.getAttribute("data-minutes")),
      box: preset.querySelector('[data-part="box"]'),
      text: preset.querySelector('[data-part="text"]'),
    })),
    show: paintSpan,
    // The window left the screen: a number half typed goes with it.
    stop: () => { typed = null; },
  };
  return spanView;
}

/** Repaints the clicked pictures. Cheap, and it saves keeping track of which of them changed. */
function repaintControls() {
  if (spanView !== null) paintSpan(spanView);
  if (stripView !== null) paintStrip(stripView);
  if (rowsView === null) return;
  paintArrows(rowsView);
  for (const place of [...rowsView.sources, ...rowsView.loads]) paintRowControls(place);
}

/**
 * The bright outline on the control under the mouse.
 * @param {Element|null} el  a [data-power] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  repaintControls();
}

/**
 * A click on a control: the span field, a preset, a scroll arrow, the arrow head or the name button of a row, or a
 * button of the strip.
 * @param {Element} el  the [data-power] element that was hit
 * @param {() => void} refresh  repaints the window at once, for a change that no update from the game brings
 */
export function clickControl(el, refresh) {
  const name = el.getAttribute("data-power");
  if (name === "preset") {
    charge.setSpan(Number(el.getAttribute("data-minutes")));
    refresh();
    return;
  }
  if (name === "up" || name === "down") {
    charge.scroll(name === "up" ? -1 : 1);
    refresh();
    return;
  }
  if (name === "set") {
    charge.press(el.getAttribute("data-set"));
    return;
  }
  if (name === "open" || name === "switch") {
    const kind = [...rowsView.sources, ...rowsView.loads].find((place) => place.openEl === el || place.switchEl === el).row.kind;
    if (name === "switch") {
      charge.switchKind(kind);
      return;
    }
    charge.open(kind);
    refresh();
    return;
  }

  // The field: the number is typed. The first digit replaces the old number.
  typed = "";
  repaintControls();
  startEntry({ digits: SPAN_DIGITS, label: "Span in minutes" }, (text) => {
    typed = text;
    repaintControls();
  }, (text) => {
    typed = null;
    // Enter with digits takes the number. Esc, a click elsewhere, or Enter on nothing: the old one stays.
    if (text !== null && text !== "") charge.setSpan(Number(text));
    refresh();
    repaintControls();
  });
}
