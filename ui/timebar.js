// The time bar ORBIT, RNDZ and NODE share: a stretch of time as a line with ticks, marks that carry a word, dimension lines
// from the vessel with the time to an event, and the block of a burn. Each window says what is on its bar; this file draws it.

import { DAY_S, YEAR_S, spanText } from "./clock.js";
import { clamp } from "./maths.js";
import { display, partsOf, px, set, write } from "./svg.js";

// Tick scale of the bar: the first step that gives no more than MAX_LABELS labels wins. A short bar names a count of its own.
// Unit letter, its size in s, and the counts tried. 6.5 leaves the last label a bit of room.
const MAX_LABELS = 6.5;
const STEPS = [
  ["s", 1, [1, 2, 5, 10, 20, 30]],
  ["m", 60, [1, 2, 5, 10, 20, 30]],
  ["h", 3600, [1, 2, 3]],
  ["d", DAY_S, [1, 2, 5, 10, 20, 50, 100, 200]],
  ["y", YEAR_S, [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]],
].flatMap(([unit, size, counts]) => counts.map((count) => ({ unit, count, step: count * size })));
// Each step is split in 5 by the small ticks.
const TICK_SPLIT = 5;
// A label this close to the right end of the bar, px, would sit under the end mark. It is left out.
const LABEL_CLEAR = 25;
// Past 6500 years the scale runs out of steps. The tick loop stops here rather than draw ten thousand of them.
const TICKS_MAX = 200;

// Air between two words, px each side.
const WORD_GAP = 3;

// The plate behind a number, px of air left and right of the text. Its fill is a pattern of black
// bars (the drawing's choice): an upright line behind a number shows as dots, not as a line through the digits.
const PLATE_PAD = 5;
// Under this length, px, the two arrow heads of a line would poke through each other. They are left out.
const HEADS_FROM = 18;

// The block of a burn reaches at least this far to each side of its middle, px: far out it is a second wide, and this much
// still shows around the ring it is centred on.
const BLOCK_HALF_LEAST = 7.5;

/** The step between two labelled ticks on a bar that spans a time, s: { unit, count, step }. */
export function tickScale(span, most = MAX_LABELS) {
  // No step fits a lap of more than 6500 years: the largest is used.
  return STEPS.find((entry) => span / entry.step <= most) ?? STEPS[STEPS.length - 1];
}

/** x on the bar for a time, as a function. Snapped to the half pixel the bar is drawn on, so the 3 px ticks stay sharp. */
export function barX(view, bar) {
  return (t) => Math.round(view.x0 + (view.x1 - view.x0) * (t - bar.t0) / (bar.t1 - bar.t0) - 0.5) + 0.5;
}

/** The ticks of a bar that runs from bar.t0 to bar.t1, and their labels. The labels count from the left end. */
export function paintTicks(view, bar) {
  const span = bar.t1 - bar.t0;
  const scale = tickScale(span, view.labelsMost);

  // Same scale as last time: nothing to redraw. On a coasting orbit that is every update.
  const key = `${scale.step} ${span}`;
  if (key === view.ticksKey) return;
  view.ticksKey = key;

  const small = scale.step / TICK_SPLIT;
  // Snapped to the half pixel, as the bar: a 1 px line between two pixels is a grey smear.
  const xOf = (i) => Math.round(view.x0 + (view.x1 - view.x0) * i * small / span - 0.5) + 0.5;
  let big = "";
  let little = "";
  const labels = [];
  for (let i = 0; i * small <= span * (1 + 1e-9) && i < TICKS_MAX; i += 1) {
    const x = xOf(i);
    if (i % TICK_SPLIT !== 0) {
      little += `M ${x},${view.tickY} V ${view.tickY + view.tickMinor} `;
      continue;
    }
    big += `M ${x},${view.tickY} V ${view.tickY + view.tickMajor} `;
    // No label at the start, where the start mark is, and none under the end mark.
    if (i > 0 && x < view.x1 - LABEL_CLEAR) labels.push([x, `${(i / TICK_SPLIT) * scale.count}${scale.unit}`]);
  }
  set(view.ticksMajor, "d", big);
  set(view.ticksMinor, "d", little);

  // The labels are drawn once in the drawing, as many as can ever be needed. The spare ones hide.
  view.tickLabels.forEach((el, i) => {
    display([el], labels[i] !== undefined);
    if (labels[i] === undefined) return;
    set([el], "x", labels[i][0]);
    write([el], labels[i][1]);
  });
}

/**
 * Puts marks on the bar and hides the rest. Words that would touch: the one with the lower rank stays, the other
 * mark keeps its shape and loses its word.
 * @param {Map<object, {x: number, rank: number}>} shown  the marks to show, out of view.marks
 */
export function placeMarks(view, shown) {
  for (const mark of view.marks.values()) display([mark.el], shown.has(mark));
  for (const [mark, { x }] of shown) set([mark.el], "transform", `translate(${x},${view.y})`);

  const taken = [];
  const byRank = [...shown].sort((a, b) => a[1].rank - b[1].rank);
  for (const [mark, { x }] of byRank) {
    if (mark.word === null) continue;
    display([mark.word], true);
    // Measured the first time the word is on screen, and again after width was set back to 0. A hidden text measures 0.
    if (!(mark.width > 0)) mark.width = mark.word.getComputedTextLength();
    const left = x - mark.width / 2 - WORD_GAP;
    const right = x + mark.width / 2 + WORD_GAP;
    const clash = taken.some(([l, r]) => left < r && l < right);
    display([mark.word], !clash);
    if (!clash) taken.push([left, right]);
  }
}

/**
 * Puts the number of one dimension line in its place: centred over the line, always.
 * @param {object} tag   label, value and plate of one event, from readBar
 * @param {number} from  x of the vessel
 * @param {number} to    x of the event
 * @param {number} y     height of the line
 */
function placeTag(view, tag, text, from, to, y) {
  if (!(tag.labelWidth > 0)) tag.labelWidth = tag.label.getComputedTextLength();
  if (tag.text !== text) {
    tag.value.textContent = text;
    tag.text = text;
    tag.valueWidth = tag.value.getComputedTextLength();
    set(tag.plate, "x", px(-tag.labelWidth - PLATE_PAD));
    set(tag.plate, "width", px(tag.labelWidth + tag.gap + tag.valueWidth + 2 * PLATE_PAD));
  }
  const width = tag.labelWidth + tag.gap + tag.valueWidth;

  // One rule and no second choice of place: a climbing Ap rescales the bar at every update, and the number would hop.
  // A line shorter than its number: the number hangs over both ends, and is pushed in at the two edges.
  const min = view.x0 - view.reachLeft;
  const max = view.x1 + view.reach - width;
  const left = clamp((from + to - width) / 2, min, max);
  // The tag is drawn around the joint between label and value: the label ends there, the value starts after the gap.
  set([tag.el], "transform", `translate(${Math.round(left + tag.labelWidth)},${px(y - view.tagLift)})`);
}

/**
 * The dimension lines: from the vessel to each event, with the time to it.
 * @param {{at: number, what: string}[]} ahead  the events, nearest first, no more than the bar has lines.
 *   what = the data-event of the number that goes on the line
 */
export function paintDims(view, bar, xOf, ahead) {
  for (const [event, tag] of view.tags) display([tag.el], ahead.some((mark) => mark.what === event));

  const from = xOf(bar.now);
  view.dims.forEach((dim, i) => {
    const mark = ahead[i];
    display([dim.el], mark !== undefined);
    if (mark === undefined) return;

    const to = xOf(mark.at);
    set(dim.line, "x1", from);
    set(dim.line, "x2", to);
    set(dim.from, "x1", from);
    set(dim.from, "x2", from);
    set(dim.to, "x1", to);
    set(dim.to, "x2", to);
    display([...dim.headFrom, ...dim.headTo], to - from >= HEADS_FROM);
    set(dim.headFrom, "transform", `translate(${from},${dim.y})`);
    set(dim.headTo, "transform", `translate(${to},${dim.y})`);

    const tag = view.tags.get(mark.what);
    if (tag !== undefined) placeTag(view, tag, spanText(mark.at - bar.now), from, to, dim.y);
  });
}

/**
 * A burn as a block on the bar, cut at the two ends of the bar.
 * @param {Element[]} block  the group of the block
 * @param {Element[]} boxes  its rects: each gets the same place and width
 * @param {number[]|undefined} burn  [start, end] of the burn on the bar's clock, s. undefined = none to show
 */
export function paintBlock(view, bar, xOf, block, boxes, burn) {
  display(block, burn !== undefined);
  if (burn === undefined) return;
  const middle = xOf((burn[0] + burn[1]) / 2);
  const perSecond = (view.x1 - view.x0) / (bar.t1 - bar.t0);
  // The middle is on a half pixel, as every mark. Half a pixel more or less to each side puts both edges on whole
  // pixels, where the 2 px outline is sharp.
  const reach = Math.max(Math.round((burn[1] - burn[0]) / 2 * perSecond - 0.5) + 0.5, BLOCK_HALF_LEAST);
  const left = Math.max(middle - reach, Math.ceil(view.x0));
  const right = Math.min(middle + reach, Math.floor(view.x1));
  set(boxes, "x", left);
  set(boxes, "width", right - left);
}

/**
 * Reads what every time bar has: its fixed numbers, ticks, marks, dimension lines and their numbers.
 * @param {SVGGElement} el  the group of the bar
 */
export function readBar(el) {
  const number = (mark) => Number(el.getAttribute(mark));
  const parts = partsOf(el);
  return {
    el,
    // The two ends of the bar and its height, px in the home slot.
    x0: number("data-x0"),
    x1: number("data-x1"),
    y: number("data-y"),
    // How far past the right and the left end a number may run. Right is the data column, left the window frame.
    reach: number("data-reach"),
    reachLeft: number("data-reach-left"),
    // Top of the ticks and their two lengths.
    tickY: number("data-tick-y"),
    tickMajor: number("data-tick-major"),
    tickMinor: number("data-tick-minor"),
    // How far the baseline of a number sits above its dimension line.
    tagLift: number("data-tag-lift"),
    // The most labels the bar has room for. A bar without the mark is a long one.
    labelsMost: el.hasAttribute("data-labels-most") ? number("data-labels-most") : MAX_LABELS,
    ticksMajor: parts("ticks-major"),
    ticksMinor: parts("ticks-minor"),
    tickLabels: parts("tick-label"),
    ship: parts("ship"),
    // data-mark -> the mark, its word (null for a mark without one) and the width of the word.
    marks: new Map(parts("mark").map((mark) => [
      mark.getAttribute("data-mark"),
      { el: mark, word: mark.querySelector('[data-part="word"]'), width: 0 },
    ])),
    // The dimension lines, nearest the bar first. data-y = the height of each.
    dims: parts("dim").map((dim) => {
      const inside = partsOf(dim);
      return {
        el: dim,
        y: Number(dim.getAttribute("data-y")),
        line: inside("dim-line"),
        from: inside("dim-from"),
        to: inside("dim-to"),
        headFrom: inside("dim-head-from"),
        headTo: inside("dim-head-to"),
      };
    }),
    // data-event -> the label, the number and the plate that go on a dimension line to that event.
    // gap = the room between the two, as drawn: the x of the value.
    tags: new Map(parts("tag").flatMap((tag) => {
      const label = tag.querySelector('[data-part="tag-label"]');
      const value = tag.querySelector('[data-part="tag-value"]');
      // A tag that lost one of its two texts in the drawing is left out. Its line then goes without a number.
      if (label === null || value === null) return [];
      return [[tag.getAttribute("data-event"), {
        el: tag, label, value, gap: Number(value.getAttribute("x")), text: undefined, labelWidth: 0, valueWidth: 0,
        // No plate in the drawing: the number still works, with lines through it.
        plate: [...tag.querySelectorAll('[data-part="tag-plate"]')],
      }]];
    })),
    // The scale drawn now. Empty = none yet.
    ticksKey: "",
  };
}
