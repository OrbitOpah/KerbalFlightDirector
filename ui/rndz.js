// The two pictures of the RNDZ window, both drawn from kfd.rndz.track, and its node buttons (approach.js).
// Time bar: from now to a bit past the lit pass, with the nodes, Pe, Ap, the passes of the table and the brake burn on it.
// Relmo: the path of the vessel as seen from the target, which sits still where the two dotted lines cross.

import * as approach from "./approach.js";
import { LENGTH_UNITS } from "./constants.js";
import { display, partsOf, px1, set, write } from "./svg.js";
import { barX, paintBlock, paintDims, paintTicks, placeMarks, readBar, tickScale } from "./timebar.js";
import { pick } from "./wordplace.js";

const TRACK = "kfd.rndz.track";
// The node each button would make now, by the data-node of the button. A button without one cannot be used.
const NODES = "kfd.rndz.nodes";

// The node buttons as read from the drawing, null before RNDZ was first shown. And the button under the mouse, or null.
let nodeView = null;
let hovered = null;

// Words over the marks of the bar that would touch: the one earlier in this list stays.
const WORD_RANK = ["ca", "pass-1", "pass-2", "pass-3", "an", "dn", "ap", "pe"];
// The marks whose word holds a live number. Its width changes, so it is measured again at every paint.
const LIVE_WORDS = ["ca", "pass-1", "pass-2", "pass-3"];

// The lines of the Relmo keep this far from the edge of the box, px.
const EDGE = 14;
// The target keeps at least this far from the sides and from top and bottom, px: room for the two lines that cross on it.
const TARGET_ROOM_X = 46.5;
const TARGET_ROOM_Y = 14;
// An axis never spans less than this, m. First value, not tuned: closer in, the wobble of the elements would fill the picture.
const SPAN_LEAST = 200;
// The most steps between labelled ticks, along and up. The labels along are wider than those up are high.
const STEPS_ALONG = 6.5;
const STEPS_UP = 3.5;
// The steps between labelled ticks, times a power of ten.
const STEP_RUNGS = [1, 2, 5, 10];
// An axis counts in m under 1 km, then in the first of km, Mm and Gm that keeps its numbers under this.
const UNIT_FULL = 10000;
// A number on the Below axis this close to its top, px, would touch the name of the axis. It is left out.
const NAME_CLEAR = 6;
// A tick starts this far outside the box, px, where the 3 px axis ends, and is this long. As the ticks of ASCENT.
const TICK_OUT = 3;
const TICK_LONG = 6;
// A number on the Below axis sits this far under the height of its tick, px: level with it, not on top of it.
const LABEL_DOWN = 4.5;

// A ring this close, px, to the vessel or to the end of the line ahead would sit on that mark. It is left out.
const RING_CLEAR = 16;
// A word that can do without is left out when its best place is closer than this to something else, px.
const WORD_TOUCH = 5;
// Room a word takes: the height of capitals at 14 and at 20 px, and what the marks themselves cover, px each side.
const SMALL_HIGH = 10;
const LARGE_HIGH = 15;
const TARGET_HALF = 10;
const SHIP_HALF = 8;
const RING_HALF = 6;
// The places tried for a word next to a mark, in this order: [sideways, up or down] with 1 = right or down, 0 = centred.
const CORNERS = [[1, -1], [-1, -1], [1, 1], [-1, 1]];
const OVER_FIRST = [[0, -1], [0, 1], ...CORNERS];
// How far a word stands from its mark, px [sideways, up or down]: from a ring, from the place of a pass, from the vessel.
const RING_GAP = [10, 7];
const PASS_GAP = [10, 9];
const SHIP_GAP = [14, 9];
// The four corners again as the callout tries them: down and to the right first, as drawn.
const CALLOUT_ORDER = [2, 0, 3, 1];
// The line from the lit pass to its words: where it starts and ends, px from the pass, before it is turned to a corner.
const LEADER_FROM = [9.5, 2.5];
const LEADER_TO = [33.5, 24];
// The plate behind those words is this much larger than the text, px each side. And this much more at the bottom, for the
// tail of a letter.
const PLATE_PAD = 4;
const PLATE_TAIL = 3;
// A word may stand this far above the box, px: the strip between the box and the rule over it is empty but for the name of the axis.
const WORD_OVER = 12;
// The name of the Behind axis stands inside the box, in a bottom corner: this far in from the side and up from the bottom, px.
// The lines stop NAME_ROW short of the bottom edge, so they pass over the name and not through it.
const NAME_IN = 2.5;
const NAME_UP = 7;
const NAME_ROW = 8;

/** The nearest half pixel: where a line of 1 or 3 px has to sit to stay sharp. */
function half(number) {
  return Math.round(number - 0.5) + 0.5;
}

function paintBar(view) {
  const track = view.read(TRACK);
  // No track: no target, no rendezvous to show, or no data. The words in "none" say which.
  display([...view.lineOff, ...view.none], track === undefined);
  // Everything else sits in one group. The example in the drawing must never pass for live.
  display(view.live, track !== undefined);
  if (track === undefined) return;

  const { bar } = track;
  const xOf = barX(view, bar);
  paintTicks(view, bar);

  const shown = new Map();
  for (const { at, what } of track.marks) {
    const mark = view.marks.get(what);
    if (mark !== undefined) shown.set(mark, { x: xOf(at), rank: WORD_RANK.indexOf(what) });
  }
  for (const what of LIVE_WORDS) {
    const mark = view.marks.get(what);
    if (mark !== undefined) mark.width = 0;
  }
  placeMarks(view, shown);
  paintDims(view, bar, xOf, track.dims);
  paintBlock(view, bar, xOf, view.brake, view.brakeBox, track.brake);
}

/**
 * Fits one axis to its side of the box, so that everything from low to high shows and the target keeps its room.
 * @param {number} low   m, 0 or under: the far end on the side of the axis that reads negative
 * @param {number} high  m, 0 or over
 * @param {number} from  px, the edge of the box where the axis starts
 * @param {number} to    px, the edge where it ends
 * @param {number} room  px the target keeps to both edges
 * @returns {{zero: number, scale: number}} px of the target, and px per m
 */
function fit(low, high, from, to, room) {
  // Too short a span is widened around its middle.
  const short = Math.max(SPAN_LEAST - (high - low), 0);
  const first = low - short / 2;
  const last = high + short / 2;
  let scale = (to - from - 2 * EDGE) / (last - first);
  let zero = from + EDGE - first * scale;
  // The target too close to one end: it is put at its distance, and the far end of the span on the other edge.
  if (zero < from + room) {
    zero = from + room;
    scale = (to - EDGE - zero) / last;
  } else if (zero > to - room) {
    zero = to - room;
    scale = (zero - from - EDGE) / -first;
  }
  return { zero, scale };
}

/**
 * The labelled ticks of one axis.
 * @param {number} most  the most steps between ticks the axis has room for
 * @param {number} finer  0, or 1 for the step one below the one that fits `most`
 * @returns {{unit: string, ticks: {at: number, text: string}[]}} the unit the axis counts in; per tick its px and number
 */
function ticksOn(axis, from, to, most, finer) {
  // What the two edges of the box stand for, m.
  const low = (from - axis.zero) / axis.scale;
  const high = (to - axis.zero) / axis.scale;
  const far = Math.max(-low, high);
  let unit = far < 1000 ? 0 : 1;
  while (far / 1000 ** unit >= UNIT_FULL && unit < LENGTH_UNITS.length - 1) unit += 1;
  const size = 1000 ** unit;

  // The step: the first of 1, 2 and 5 times a power of ten that leaves no more than `most` steps.
  const least = (high - low) / size / most;
  let power = 10 ** Math.floor(Math.log10(least));
  let rung = STEP_RUNGS.findIndex((count) => count * power >= least) - finer;
  // Under 1 times a power of ten comes 5 times the power below.
  if (rung < 0) {
    rung = STEP_RUNGS.length - 2;
    power /= 10;
  }
  const step = power * STEP_RUNGS[rung];
  // A step under 1 needs decimals: 0.5 one, 0.05 two. 1e-9 covers log10(0.1) coming out a hair above -1.
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));

  const ticks = [];
  // Counted in whole steps: a sum of 0.1 steps drifts.
  for (let i = Math.ceil(low / size / step - 1e-9); i * step <= high / size * (1 + 1e-9); i += 1) {
    ticks.push({ at: axis.zero + axis.scale * i * step * size, text: i === 0 ? "0" : (i * step).toFixed(decimals) });
  }
  return { unit: LENGTH_UNITS[unit], ticks };
}

/** Writes numbers into a pool of label pieces and hides the spare ones. place(el, tick) puts one where it belongs. */
function fillLabels(labels, ticks, place) {
  labels.forEach((el, i) => {
    const tick = ticks[i];
    display([el], tick !== undefined);
    if (tick === undefined) return;
    write([el], tick.text);
    place(el, tick);
  });
}

function paintAxes(view, X, Y) {
  const along = ticksOn(X, view.left, view.right, STEPS_ALONG, 0);
  set(view.xTicks, "d", along.ticks.map((tick) => `M${half(tick.at)},${view.bottom + TICK_OUT}v${TICK_LONG}`).join(""));
  fillLabels(view.xLabels, along.ticks, (el, tick) => set([el], "x", half(tick.at)));
  write(view.xUnit, along.unit);

  const numbered = (ticks) => ticks.filter((tick) => tick.at >= view.top + NAME_CLEAR);
  let up = ticksOn(Y, view.top, view.bottom, STEPS_UP, 0);
  // One number says nothing about the scale: then the step below is taken, when the drawing has the labels for it.
  if (numbered(up.ticks).length < 2) {
    const fine = ticksOn(Y, view.top, view.bottom, STEPS_UP, 1);
    const count = numbered(fine.ticks).length;
    if (count >= 2 && count <= view.yLabels.length) up = fine;
  }
  const tickFrom = view.left - TICK_OUT - TICK_LONG;
  set(view.yTicks, "d", up.ticks.map((tick) => `M${tickFrom},${half(tick.at)}h${TICK_LONG}`).join(""));
  fillLabels(view.yLabels, numbered(up.ticks), (el, tick) => set([el], "y", half(tick.at) + LABEL_DOWN));
  write(view.yUnit, up.unit);
}

/** The boxes a word of a size can take around a point, one per entry of places. gap = px between the point and the word. */
function boxesAround([x, y], wide, high, gapX, gapY, places) {
  return places.map(([side, drop]) => [
    side === 0 ? x - wide / 2 : side > 0 ? x + gapX : x - gapX - wide,
    drop > 0 ? y + gapY : y - gapY - high,
    wide,
    high,
  ]);
}

/**
 * Puts a word into the clearest of the boxes offered. The word is drawn from its left end, on its baseline, on whole px.
 * @param {boolean} needed  false = a word that is left out when even its best place touches something
 * @param {number[]} [own]  the box of the mark the word belongs to: it does not count as in the way
 */
function placeWord(view, scene, key, els, boxes, needed, own) {
  const [choice, score] = pick(view, scene, key, boxes, own);
  const shown = needed || score >= WORD_TOUCH;
  display(els, shown);
  if (!shown) return;
  const [x, y, , high] = boxes[choice];
  set(els, "x", Math.round(x));
  set(els, "y", Math.round(y + high));
  scene.taken.push(boxes[choice]);
}

/** The boxes for a small word next to a point: see boxesAround. Measured, so the word has to be displayed. */
function wordBoxes(els, point, [gapX, gapY], places) {
  display(els, true);
  return boxesAround(point, els[0].getComputedTextLength(), SMALL_HIGH, gapX, gapY, places);
}

/**
 * The closest approach called out: a line from the lit pass to "CA" and its number, on a plate that hides what is behind.
 * Left out where it would sit on the vessel or on another mark: the number stands in the column as well.
 */
function paintCallout(view, scene, point) {
  display(view.ca, point !== undefined);
  if (point === undefined || view.caWords.length === 0) return;

  // getBBox and not getComputedTextLength: Chrome leaves the dx gaps between "CA", the number and the unit out of the length.
  const wide = view.caWords[0].getBBox().width;
  // The words sit level with the end of the line: its end points at the middle of their height.
  const boxes = CORNERS.map(([side, drop]) => [
    side > 0 ? point[0] + LEADER_TO[0] + PLATE_PAD : point[0] - LEADER_TO[0] - PLATE_PAD - wide,
    point[1] + drop * LEADER_TO[1] - LARGE_HIGH / 2,
    wide,
    LARGE_HIGH,
  ]);
  const [picked, score] = pick(view, scene, "ca", CALLOUT_ORDER.map((i) => boxes[i]));
  if (score < WORD_TOUCH) {
    display(view.ca, false);
    return;
  }
  const choice = CALLOUT_ORDER[picked];
  const [side, drop] = CORNERS[choice];
  const high = LARGE_HIGH;
  // The words on whole px, as every text.
  const x = Math.round(boxes[choice][0]);
  const baseline = Math.round(boxes[choice][1] + high);
  const plate = [x - PLATE_PAD, baseline - high - PLATE_PAD, wide + 2 * PLATE_PAD, high + 2 * PLATE_PAD + PLATE_TAIL];

  const from = [point[0] + side * LEADER_FROM[0], point[1] + drop * LEADER_FROM[1]];
  const to = [point[0] + side * LEADER_TO[0], point[1] + drop * LEADER_TO[1]];
  set(view.caLeader, "x1", px1(from[0]));
  set(view.caLeader, "y1", px1(from[1]));
  set(view.caLeader, "x2", px1(to[0]));
  set(view.caLeader, "y2", px1(to[1]));
  set(view.caWords, "x", x);
  set(view.caWords, "y", baseline);
  set(view.caPlate, "x", px1(plate[0]));
  set(view.caPlate, "y", px1(plate[1]));
  set(view.caPlate, "width", px1(plate[2]));
  set(view.caPlate, "height", px1(plate[3]));

  // The words that come after keep clear of the plate and of the line to it: the line counts as its two ends and its middle.
  scene.taken.push(plate);
  scene.dots.push(...from, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, ...to);
}

/** The rings on the line ahead: one at each labelled tick of the time bar, with the same word. */
function paintRings(view, scene, track, place) {
  const { ahead } = track;
  const coast = ahead[ahead.length - 1][0];
  const scale = tickScale(track.bar.t1 - track.bar.t0);
  const [shipX, shipY] = place(ahead[0]);
  const [endX, endY] = place(ahead[ahead.length - 1]);

  view.rings.forEach((ring, i) => {
    const t = (i + 1) * scale.step;
    // The points of the line are evenly spread in time, so a time is a place in the list.
    const spot = Math.min(t / coast, 1) * (ahead.length - 1);
    const before = ahead[Math.min(Math.floor(spot), ahead.length - 2)];
    const after = ahead[Math.min(Math.floor(spot) + 1, ahead.length - 1)];
    const part = spot - Math.floor(spot);
    const [x, y] = place([t, before[1] + (after[1] - before[1]) * part, before[2] + (after[2] - before[2]) * part]);
    ring.shown = t < coast
      && Math.hypot(x - shipX, y - shipY) >= RING_CLEAR
      && Math.hypot(x - endX, y - endY) >= RING_CLEAR;
    display([ring.el], ring.shown);
    if (!ring.shown) return;

    set(ring.shape, "cx", px1(x));
    set(ring.shape, "cy", px1(y));
    write(ring.word, `${(i + 1) * scale.count}${scale.unit}`);
    ring.at = [x, y];
    ring.box = [x - RING_HALF, y - RING_HALF, 2 * RING_HALF, 2 * RING_HALF];
    scene.taken.push(ring.box);
  });
  // The words after all the rings: a word must not land on the next ring.
  view.rings.forEach((ring, i) => {
    if (!ring.shown || ring.word.length === 0) return;
    placeWord(view, scene, `ring-${i}`, ring.word, wordBoxes(ring.word, ring.at, RING_GAP, CORNERS), false, ring.box);
  });
}

/** The box a mark covers, for the words to keep clear of: [x, y, wide, high] around its middle. */
function boxOf([x, y], reach) {
  return [x - reach, y - reach, 2 * reach, 2 * reach];
}

/**
 * The words of the Relmo, each where it is clear of the lines, of the marks and of the words placed before it.
 * @param {number[]} dots    x, y, x, y ... of every point of the two lines, px
 * @param {number[]} target  where the target is, px
 * @param {number[]} ship    where the vessel is, px
 */
function paintWords(view, track, place, dots, target, ship) {
  const shipBox = boxOf(ship, SHIP_HALF);
  const scene = {
    left: view.left, right: view.right, top: view.top - WORD_OVER, bottom: view.bottom, dots,
    // The name of the Below axis stands over the box, where a word may reach.
    taken: [boxOf(target, TARGET_HALF), shipBox, ...view.yName.map((el) => {
      const box = el.getBBox();
      return [box.x, box.y, box.width, box.height];
    })],
  };

  // The name of the Behind axis: in the right corner as drawn, or in the left one when the target or the vessel sits in the right.
  // The lines do not count here: the fit keeps them above the name.
  if (view.xName.length > 0) {
    const wide = view.xName[0].getComputedTextLength();
    const y = view.bottom - NAME_UP - SMALL_HIGH;
    const corners = [[view.right - NAME_IN - wide, y, wide, SMALL_HIGH], [view.left + NAME_IN, y, wide, SMALL_HIGH]];
    placeWord(view, { ...scene, dots: [] }, "name", view.xName, corners, true);
  }

  paintCallout(view, scene, track.litAt === undefined ? undefined : place([0, ...track.litAt]));
  if (track.beforeAt === undefined) {
    display(view.pass, false);
  } else if (view.pass.length > 0) {
    const boxes = wordBoxes(view.pass, place([0, ...track.beforeAt]), PASS_GAP, OVER_FIRST);
    placeWord(view, scene, "pass", view.pass, boxes, false);
  }
  if (view.now.length > 0) placeWord(view, scene, "now", view.now, wordBoxes(view.now, ship, SHIP_GAP, CORNERS), true, shipBox);
  paintRings(view, scene, track, place);
}

function paintRelmo(view) {
  const track = view.read(TRACK);
  display(view.live, track !== undefined);
  if (track === undefined) return;
  const { behind, ahead } = track;

  // What has to fit: both lines, and the target at 0, 0.
  let [left, right, top, bottom] = [0, 0, 0, 0];
  for (const [, x, y] of [...behind, ...ahead]) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const X = fit(left, right, view.left, view.right, TARGET_ROOM_X);
  const Y = fit(top, bottom, view.top, view.bottom - NAME_ROW, TARGET_ROOM_Y);
  // The target on the half pixel sideways and on the whole pixel up and down: the 1 px and the 2 px line through it stay sharp.
  X.zero = half(X.zero);
  Y.zero = Math.round(Y.zero);
  const place = ([, x, y]) => [X.zero + X.scale * x, Y.zero + Y.scale * y];

  paintAxes(view, X, Y);
  set(view.level, "y1", Y.zero);
  set(view.level, "y2", Y.zero);
  set(view.abeam, "x1", X.zero);
  set(view.abeam, "x2", X.zero);
  set(view.target, "transform", `translate(${X.zero},${Y.zero})`);

  // Both lines in px. dots collects every point of them, for the words to keep clear of.
  const dots = [];
  const lineData = (points) => points.map((point, i) => {
    const [x, y] = place(point);
    dots.push(x, y);
    return `${i === 0 ? "M" : "L"}${px1(x)},${px1(y)}`;
  }).join("");
  set(view.behind, "d", lineData(behind));
  set(view.ahead, "d", lineData(ahead));

  const ship = place(ahead[0]);
  set(view.ship, "transform", `translate(${px1(ship[0])},${px1(ship[1])})`);
  paintWords(view, track, place, dots, [X.zero, Y.zero], ship);
}

/**
 * Reads the time bar of RNDZ: what every bar has, and the parts only this one has.
 * @param {SVGGElement} el  the group with data-plot="rndz-time"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readPassBarPlot(el, read) {
  const parts = partsOf(el);
  return {
    ...readBar(el),
    names: [TRACK],
    read,
    none: parts("none"),
    lineOff: parts("line-off"),
    live: parts("live"),
    brake: parts("brake"),
    brakeBox: parts("brake-box"),
    show: paintBar,
  };
}

/**
 * Reads the Relmo: its box and its moving parts.
 * @param {SVGGElement} el  the group with data-plot="rndz-relmo"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readRelmoPlot(el, read) {
  const number = (mark) => Number(el.getAttribute(mark));
  const parts = partsOf(el);
  return {
    el,
    names: [TRACK],
    read,
    // The box the lines are drawn in, px in the home slot. The axes run along its left and its bottom.
    left: number("data-left"),
    right: number("data-right"),
    top: number("data-top"),
    bottom: number("data-bottom"),
    live: parts("live"),
    xTicks: parts("x-ticks"),
    yTicks: parts("y-ticks"),
    xLabels: parts("x-label"),
    yLabels: parts("y-label"),
    xUnit: parts("x-unit"),
    yUnit: parts("y-unit"),
    xName: parts("x-name"),
    yName: parts("y-name"),
    level: parts("level"),
    abeam: parts("abeam"),
    ahead: parts("ahead"),
    behind: parts("behind"),
    // Each ring with what the last paint did with it: shown or not, its centre, and the box it covers.
    rings: parts("ring").map((ring) => ({
      el: ring,
      shape: [...ring.querySelectorAll('[data-part="ring-shape"]')],
      word: [...ring.querySelectorAll('[data-part="word"]')],
      shown: false, at: [0, 0], box: [0, 0, 0, 0],
    })),
    pass: parts("pass"),
    ca: parts("ca"),
    caLeader: parts("ca-leader"),
    caWords: parts("ca-words"),
    caPlate: parts("ca-plate"),
    target: parts("target"),
    ship: parts("ship"),
    now: parts("now"),
    // Word -> the place it was given at the last paint, as an index into the places tried.
    spots: new Map(),
    show: paintRelmo,
  };
}

function paintNodes(view) {
  const nodes = view.read(NODES);
  for (const button of view.buttons) {
    const gone = nodes?.[button.name] === undefined;
    const mark = gone ? "data-color-gone" : "data-color-off";
    button.box.style.fill = button.box.getAttribute(gone ? "data-color-gone-fill" : mark);
    // Bright outline under the mouse, but not on a button that does nothing.
    button.box.style.stroke = button.box.getAttribute(hovered === button.el && !gone ? "data-color-hover" : mark);
    button.text.style.fill = button.text.getAttribute(mark);
  }
}

/**
 * Reads the node buttons PLANE, XFER and BRAKE.
 * @param {SVGGElement} el  the group with data-plot="rndz-node"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readNodePlot(el, read) {
  nodeView = {
    el,
    names: [NODES],
    read,
    buttons: [...el.querySelectorAll("[data-node]")].map((buttonEl) => ({
      el: buttonEl,
      name: buttonEl.getAttribute("data-node"),
      box: buttonEl.querySelector('[data-part="box"]'),
      text: buttonEl.querySelector('[data-part="text"]'),
    })),
    show: paintNodes,
  };
  return nodeView;
}

/**
 * The bright outline on the node button under the mouse.
 * @param {Element|null} el  a [data-node] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  if (nodeView !== null) paintNodes(nodeView);
}

/**
 * A click on a node button: the plugin makes the node the button stands for now.
 * @param {Element} el  the [data-node] element that was hit
 */
export function clickControl(el) {
  const node = nodeView?.read(NODES)?.[el.getAttribute("data-node")];
  // A button that cannot be used does nothing.
  if (node !== undefined) approach.makeNode(node);
}
