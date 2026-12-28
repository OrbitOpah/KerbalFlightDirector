// The pictures of the ASCENT window: the climb with its corridor, the strip beside it, the pitch graph, the target box and LOG.
// Drawn from what flight.js works out.

import * as flight from "./flight.js";
import { startEntry } from "./entry.js";
import { NO_DATA_COLOUR, NO_DATA_TEXT } from "./constants.js";
import { DEG, clamp } from "./maths.js";
import { display, partsOf, px1, set, write } from "./svg.js";

const TRACK = "kfd.ascent.track";
const TARGET = "kfd.ascent.target";
const LOG = "kfd.ascent.log";

// A line ahead stops this far short of its end, px: there its arrowhead starts. As long as the heads are drawn.
const HEAD_PX = 13;
// Where the word sits against the tip of the line ahead, px. And how far under the top of the graph it stays at least.
const WORD_RIGHT = 10;
const WORD_LEFT = 6;
const WORD_DOWN = 5;
const WORD_TOP = 15;
// Room the word ("now") takes, px: three letters of 14 px bold.
const WORD_WIDE = 27;
// A line of 14 px text reaches this far above and below its baseline, px. And one of its letters is this wide.
const TEXT_UP = 11;
const TEXT_DOWN = 3;
const LABEL_CHAR_PX = 8.43;
// A level line is drawn up to this share of the height. Higher up its words would sit in the words at the top.
const LEVEL_ROOM = 0.9;
// The name of a level line starts this far in from the axis, px. On a body without air NO ATMOSPHERE stands in the
// top corner: within WORDS_DEEP px of the top the name steps aside to LEVEL_ASIDE.
const LEVEL_IN = 8;
const LEVEL_ASIDE = 250;
const WORDS_DEEP = 28;
// The strip shows air density from 1 down to this, kg/m3, on a log scale: 4 decades.
const RHO_FLOOR = 1e-4;
// Below this many px between vessel and ground the arrow of the clearance strip has no room.
const ARROW_MIN_PX = 20;
// The typed target has room for this many digits.
const TARGET_DIGITS = 4;

/** 0.5 for a line of odd width, 0 for an even one: what to add to a whole px so the line does not smear. */
function crisp(els) {
  return els.length > 0 && Math.round(parseFloat(els[0].style.strokeWidth)) % 2 === 1 ? 0.5 : 0;
}

/** A line through points as path data. A null in the list lifts the pen: the next point starts a new line. */
function lineData(points, X, Y) {
  let data = "";
  let pen = "M";
  for (const point of points) {
    if (point === null) {
      pen = "M";
      continue;
    }
    data += `${pen}${px1(X(point))},${px1(Y(point))}`;
    pen = "L";
  }
  return data;
}

/** A tick value without the dust of binary fractions: 0.30000000000000004 reads 0.3. */
function tidy(value) {
  return String(Number(value.toPrecision(6)));
}

/** The numbers every picture carries: its box in px of the home slot. */
function boxOf(el) {
  const number = (mark) => Number(el.getAttribute(mark));
  return { x0: number("data-x0"), y0: number("data-y0"), w: number("data-w"), h: number("data-h") };
}

function paintScale(view, frame) {
  const { x0, y0, w, h } = view;
  let marks = "";
  let used = 0;
  for (let value = 0; value <= frame.top * 1.0001; value += frame.yStep) {
    // Half px: the ticks are 3 px lines, and on a whole px they smear.
    const y = Math.round(y0 + h - value / frame.top * h);
    marks += `M${px1(x0 - 8)},${y + 0.5}H${px1(x0 - 2)}`;
    const label = view.yLabels[used];
    if (label !== undefined) {
      // 5 px down: the number sits level with its tick, not on top of it.
      set([label], "y", px1(y + 5));
      write([label], tidy(value));
      used += 1;
    }
  }
  display(view.yLabels.slice(0, used), true);
  display(view.yLabels.slice(used), false);
  set(view.yTicks, "d", marks);

  marks = "";
  used = 0;
  for (let value = 0; value <= frame.width * 1.0001; value += frame.xStep) {
    const x = Math.round(x0 + value / frame.width * w);
    marks += `M${x - 0.5},${px1(y0 + h + 2)}v6`;
    const label = view.xLabels[used];
    if (label !== undefined) {
      // The number at the far end is set flush with the end of the axis. Centred it would run into the strip.
      const atEnd = value > frame.width * 0.98;
      label.style.textAnchor = atEnd ? "end" : "middle";
      set([label], "x", px1(atEnd ? x + 2 : x));
      write([label], tidy(value));
      used += 1;
    }
  }
  display(view.xLabels.slice(0, used), true);
  display(view.xLabels.slice(used), false);
  set(view.xTicks, "d", marks);
}

/**
 * Where a line stops being seen: its last point, or the place where it first leaves the box of the graph.
 * @param {{x: number, y: number}[]} points  px
 * @param {object} box  x0, y0, w, h
 * @returns {{x: number, y: number, cut: boolean}} cut = the line goes on outside
 */
function endInside(points, box) {
  const inside = (point) => point.x >= box.x0 && point.x <= box.x0 + box.w && point.y >= box.y0 && point.y <= box.y0 + box.h;
  for (let i = 1; i < points.length; i++) {
    if (inside(points[i])) continue;
    const a = points[i - 1];
    const b = points[i];
    // How far along a -> b each edge is crossed. The nearest one is where the line leaves.
    let share = 1;
    if (b.x > box.x0 + box.w) share = Math.min(share, (box.x0 + box.w - a.x) / (b.x - a.x));
    if (b.x < box.x0) share = Math.min(share, (box.x0 - a.x) / (b.x - a.x));
    if (b.y < box.y0) share = Math.min(share, (box.y0 - a.y) / (b.y - a.y));
    if (b.y > box.y0 + box.h) share = Math.min(share, (box.y0 + box.h - a.y) / (b.y - a.y));
    share = Math.max(0, share);
    return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, cut: true };
  }
  const last = points[points.length - 1];
  return { x: last.x, y: last.y, cut: false };
}

/**
 * A line on the screen with its last stretch taken off.
 * @param {{x: number, y: number}[]} points  px
 * @param {number} off  px to take off the end
 * @returns {{points: object[], at: {x: number, y: number}}|null} the shorter line and where it now ends.
 *   null when the line is not longer than what should come off
 */
function shortened(points, off) {
  let left = off;
  for (let i = points.length - 1; i > 0; i--) {
    const a = points[i - 1];
    const b = points[i];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length > left) {
      const at = { x: b.x + (a.x - b.x) * left / length, y: b.y + (a.y - b.y) * left / length };
      return { points: [...points.slice(0, i), at], at };
    }
    left -= length;
  }
  return null;
}

/** One level line across the graph with its words, or nothing when it is off the scale. */
function paintLevel(view, line, label, value, top, text, corner) {
  const shown = value !== null && value !== undefined && value > 0 && value <= LEVEL_ROOM * top;
  display([...line, ...label], shown);
  if (!shown) return;
  const y = Math.round(view.y0 + view.h - value / top * view.h) + crisp(line);
  set(line, "y1", y);
  set(line, "y2", y);
  // data-lift on the label: px from the line to the baseline. Minus = above the line.
  for (const el of label) {
    const base = y + Number(el.getAttribute("data-lift"));
    set([el], "y", px1(base));
    set([el], "x", px1(view.x0 + (corner && base - TEXT_UP < view.y0 + WORDS_DEEP ? LEVEL_ASIDE : LEVEL_IN)));
  }
  write(label, text);
}

/** The corridor and the reference path down its middle, or nothing on a body without a rule. */
function paintCorridor(view, track, X, Y) {
  const has = track.ref !== null;
  display([...view.bands, ...view.ref], has);
  if (!has) return;
  // Outer band first, as they are drawn: each next one sits on top of the last.
  view.bands.forEach((band, i) => set([band], "d", `${lineData(track.bands[i], X, Y)}Z`));
  set(view.ref, "d", lineData(track.ref.points, X, Y));
}

/** Ground already flown over, as a filled shape down to the axis. Below sea level it is cut at the axis. */
function paintTerrain(view, ground, X, Y) {
  display(view.terrain, ground.length > 1);
  if (ground.length <= 1) return;
  const base = px1(view.y0 + view.h);
  const top = ground.map((point) => `L${px1(X(point))},${px1(Y({ h: Math.max(point.h, 0) }))}`).join("");
  set(view.terrain, "d", `M${px1(X(ground[0]))},${base}${top}L${px1(X(ground[ground.length - 1]))},${base}Z`);
}

/** The vessel's box, and the dotted line at its altitude across the graph and the strip. */
function paintShip(view, ship, X, Y) {
  display([...view.ship, ...view.altLine], ship !== null);
  if (ship === null) return;
  // Whole px: the box is drawn on the half px around it.
  const sx = Math.round(X(ship));
  const sy = Math.round(Y(ship));
  set(view.ship, "transform", `translate(${sx},${sy})`);
  set(view.altLine, "d", `M${px1(view.x0)},${sy + crisp(view.altLine)}H${px1(view.stripEnd)}`);
}

/**
 * The line ahead of the vessel with its arrowhead.
 * @param {object} part  line, head and word of that line, from readProfilePlot
 * @param {object[]|null} points  km, from flight.js
 * @returns {{word: Element[], x: number, y: number}|null} where the line ends on screen, for its word. null = no line
 */
function paintLineAhead(view, part, points, X, Y) {
  const has = points !== null && points.length > 1;
  display([...part.line, ...part.head, ...part.word], has);
  if (!has) return null;
  const onScreen = points.map((point) => ({ x: X(point), y: Y(point) }));
  // A line that runs out of the graph gets no arrowhead, and its word sits where it leaves.
  const end = endInside(onScreen, view);
  // The line stops where the head begins: the white head is hollow, and a line through it would fill it in.
  const neck = end.cut ? null : shortened(onScreen, HEAD_PX);
  display(part.head, neck !== null);
  if (neck === null) {
    set(part.line, "d", lineData(points, X, Y));
  } else {
    set(part.line, "d", lineData(neck.points, (point) => point.x, (point) => point.y));
    // The head is drawn pointing right with its tip at 0,0. Turned the way the last stretch runs.
    const turn = Math.atan2(end.y - neck.at.y, end.x - neck.at.x) / DEG;
    set(part.head, "transform", `translate(${px1(end.x)},${px1(end.y)}) rotate(${px1(turn)})`);
  }
  return { word: part.word, x: end.x, y: end.y };
}

/**
 * Puts the word beside the end of the line.
 * @returns {object} the box the word takes, px: x0, x1, y0, y1
 */
function placeWord(view, end) {
  const { x0, y0, w, h } = view;
  const y = Math.min(y0 + h - 3, Math.max(end.y + WORD_DOWN, y0 + WORD_TOP));
  // No room to the right: the word goes to the left of the end, on top of its own line.
  const flip = end.x + WORD_RIGHT + WORD_WIDE > x0 + w;
  const x = flip ? end.x - WORD_LEFT : end.x + WORD_RIGHT;
  for (const el of end.word) el.style.textAnchor = flip ? "end" : "start";
  set(end.word, "x", px1(x));
  set(end.word, "y", px1(y));
  return { x0: flip ? x - WORD_WIDE : x, x1: flip ? x : x + WORD_WIDE, y0: y - TEXT_UP, y1: y + TEXT_DOWN };
}

/** A word that lands on the name of a level line wins: the name is left out until the word has moved on. */
function hideCoveredNames(view, word) {
  for (const label of [...view.atmoLabel, ...view.targetLabel, ...view.peakLabel]) {
    if (label.style.display === "none") continue;
    const x = Number(label.getAttribute("x"));
    const y = Number(label.getAttribute("y"));
    const box = { x0: x, x1: x + label.textContent.length * LABEL_CHAR_PX, y0: y - TEXT_UP, y1: y + TEXT_DOWN };
    const hit = word.x0 < box.x1 && box.x0 < word.x1 && word.y0 < box.y1 && box.y0 < word.y1;
    if (hit) display([label], false);
  }
}

/** The line ahead: where the nose held as it is leads. */
function paintAhead(view, ahead, X, Y) {
  display(view.ahead, ahead !== null);
  if (ahead === null) return;
  const end = paintLineAhead(view, view.now, ahead, X, Y);
  if (end !== null) hideCoveredNames(view, placeWord(view, end));
}

/** The coast: a dotted line up to the Ap, and the Ap itself. */
function paintCoast(view, coast, X, Y) {
  display([...view.coast, ...view.ap], coast !== null);
  if (coast === null) return;
  set(view.coastArc, "d", lineData(coast.points, X, Y));
  const ax = Math.round(X(coast.ap));
  const ay = Math.round(Y(coast.ap));
  set(view.ap, "transform", `translate(${ax},${ay})`);
  write(view.apLabel, `Ap ${coast.ap.h.toFixed(1)}`);
}

function paintProfile(view) {
  const track = view.read(TRACK);
  display(view.live, track !== undefined);
  if (track === undefined) {
    display([...view.yLabels, ...view.xLabels], false);
    set([...view.yTicks, ...view.xTicks], "d", "");
    view.scaleKey = "";
    view.refKey = "";
    return;
  }

  const frame = track.frame;
  const { x0, y0, w, h } = view;
  const X = (point) => x0 + point.x / frame.width * w;
  const Y = (point) => y0 + h - point.h / frame.top * h;

  // The scale and the corridor only change when the graph steps out or the target moves. Not at every update.
  const scaleKey = `${frame.width}|${frame.top}|${frame.xStep}|${frame.yStep}`;
  if (scaleKey !== view.scaleKey) {
    view.scaleKey = scaleKey;
    paintScale(view, frame);
  }
  const refKey = `${track.refKey}|${scaleKey}`;
  if (refKey !== view.refKey) {
    view.refKey = refKey;
    paintCorridor(view, track, X, Y);
  }

  // The top corner is taken on a body without air only.
  const corner = !track.air;
  paintLevel(view, view.atmoLine, view.atmoLabel, track.atmo, frame.top, `atm ${tidy(track.atmo ?? 0)} km`, corner);
  paintLevel(view, view.targetLine, view.targetLabel, track.target, frame.top, `target ${tidy(track.target)} km`, corner);
  paintLevel(view, view.peakLine, view.peakLabel, track.peak, frame.top, `highest peak ${(track.peak ?? 0).toFixed(1)} km`, corner);

  // The flown line, and from its last point on to where the vessel is right now.
  const ship = track.ship;
  set(view.flown, "d", lineData(ship === null ? track.path : [...track.path, ship], X, Y));
  paintTerrain(view, track.terrain, X, Y);
  paintShip(view, ship, X, Y);
  paintAhead(view, track.ahead, X, Y);
  paintCoast(view, track.coast, X, Y);
}

/**
 * Reads the main graph: its box and its moving parts.
 * @param {SVGGElement} el  the group with data-plot="ascent-profile"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readProfilePlot(el, read) {
  const parts = partsOf(el);
  return {
    el,
    names: [TRACK],
    read,
    ...boxOf(el),
    // The dotted line at the vessel's altitude runs on to here: the far side of the strip.
    stripEnd: Number(el.getAttribute("data-strip-end")),
    live: parts("live"),
    yTicks: parts("y-ticks"),
    xTicks: parts("x-ticks"),
    yLabels: parts("y-label"),
    xLabels: parts("x-label"),
    bands: parts("band"),
    ref: parts("ref"),
    atmoLine: parts("atmo-line"),
    atmoLabel: parts("atmo-label"),
    targetLine: parts("target-line"),
    targetLabel: parts("target-label"),
    peakLine: parts("peak-line"),
    peakLabel: parts("peak-label"),
    terrain: parts("terrain"),
    flown: parts("flown"),
    altLine: parts("alt-line"),
    ship: parts("ship"),
    ahead: parts("ahead"),
    now: { line: parts("now-line"), head: parts("now-head"), word: parts("now-word") },
    coast: parts("coast"),
    coastArc: parts("coast-arc"),
    ap: parts("ap"),
    apLabel: parts("ap-label"),
    // What is drawn now. Empty = nothing yet.
    scaleKey: "",
    refKey: "",
    show: paintProfile,
  };
}

/** The strip on a body with air: density over altitude on a log scale, and the vessel on that curve. */
function paintAirStrip(view, track, Y) {
  const { x0, y0, w, h } = view;
  const top = track.frame.top;
  // Every decade of density is the same width. Thinner than the floor sits on the left edge.
  const decades = -Math.log10(RHO_FLOOR);
  const X = (rho) => x0 + clamp(Math.log10(Math.max(rho, RHO_FLOOR) / RHO_FLOOR) / decades, 0, 1) * w;
  const has = track.curve !== undefined && track.curve.length > 1;
  display([...view.curve, ...view.fill], has);
  const curveKey = `${track.body}|${top}|${has}`;
  if (has && curveKey !== view.curveKey) {
    let data = "";
    let alt = 0;
    for (let i = 0; i < track.curve.length; i++) {
      alt = i * track.curveStep;
      if (alt > top) break;
      data += `${i === 0 ? "M" : "L"}${px1(X(track.curve[i]))},${px1(Y(alt))}`;
    }
    set(view.curve, "d", data);
    // The same line, closed along the left edge: the dark fill under the curve.
    set(view.fill, "d", `${data}L${px1(x0)},${px1(Y(Math.min(alt, top)))}L${px1(x0)},${px1(y0 + h)}Z`);
  }
  view.curveKey = curveKey;
  const shown = track.rho !== undefined && track.alt <= top;
  display(view.airShip, shown);
  if (shown) set(view.airShip, "transform", `translate(${Math.round(X(track.rho))},${Math.round(Y(track.alt))})`);
}

/** The strip without air: the ground under the vessel as a block, the vessel at its altitude, an arrow down between them. */
function paintGroundStrip(view, track, Y) {
  const { x0, y0, w, h } = view;
  const shipY = Math.round(Y(track.alt));
  const ground = track.ground;
  const groundY = ground === undefined ? y0 + h : Math.round(Y(ground));
  display(view.block, ground !== undefined && ground > 0);
  set(view.block, "y", groundY);
  set(view.block, "height", Math.max(0, y0 + h - groundY));
  display(view.blockTop, ground !== undefined);
  set(view.blockTop, "d", `M${px1(x0)},${groundY + 0.5}H${px1(x0 + w)}`);
  set(view.groundShip, "transform", `translate(${Math.round(x0 + w / 2)},${shipY})`);
  const room = groundY - shipY;
  display(view.arrow, ground !== undefined && room >= ARROW_MIN_PX);
  // From under the box to just above the ground. The head is drawn pointing down at 0,0.
  set(view.arrowLine, "d", `M${px1(x0 + w / 2)},${shipY + 7}V${groundY - 4}`);
  set(view.arrowHead, "transform", `translate(${px1(x0 + w / 2)},${groundY - 2})`);
}

/** Draws the strip: the body's air over altitude with the vessel on it, or the ground under the vessel. */
function paintStrip(view) {
  const track = view.read(TRACK);
  display(view.air, track !== undefined && track.air);
  display(view.ground, track !== undefined && !track.air);
  if (track === undefined) {
    view.curveKey = "";
    return;
  }
  const top = track.frame.top;
  const Y = (alt) => view.y0 + view.h - clamp(alt, 0, top) / top * view.h;
  if (track.air) paintAirStrip(view, track, Y);
  else paintGroundStrip(view, track, Y);
}

/**
 * Reads the strip beside the main graph. It shares the altitude axis of the main graph.
 * @param {SVGGElement} el  the group with data-plot="ascent-strip"
 * @param {(name: string) => *} read
 */
export function readStripPlot(el, read) {
  const parts = partsOf(el);
  return {
    el,
    names: [TRACK],
    read,
    ...boxOf(el),
    air: parts("air"),
    curve: parts("curve"),
    fill: parts("fill"),
    airShip: parts("air-ship"),
    ground: parts("ground"),
    block: parts("block"),
    blockTop: parts("block-top"),
    groundShip: parts("ground-ship"),
    arrow: parts("arrow"),
    arrowLine: parts("arrow-line"),
    arrowHead: parts("arrow-head"),
    curveKey: "",
    show: paintStrip,
  };
}

/** Draws one small graph: the flown part, what is expected ahead, and where now is. */
function paintGraph(view) {
  const track = view.read(TRACK);
  const graphs = track === undefined ? null : track.graphs;
  // A graph that flight.js hands no series for stays empty.
  const graph = graphs === null ? null : graphs[view.which] ?? null;
  display(view.live, graph !== null);
  // The band round zero belongs to the angle against the airflow. No air, no band.
  display(view.band, track !== undefined && track.air && view.which === "pitch");
  if (graph === null) {
    // No graph, and still a scale: data-idle on each number says what it reads then.
    for (const el of [...view.topLabel, ...view.bottomLabel]) write([el], el.getAttribute("data-idle"));
    return;
  }

  const { x0, y0, w, h } = view;
  const X = (t) => x0 + clamp(t / graphs.span, 0, 1) * w;
  const Y = (value) => y0 + h - (clamp(value, graph.min, graph.max) - graph.min) / (graph.max - graph.min) * h;
  // The ends of the scale. The pitch graph runs both ways from zero and gets its signs written out.
  // \u2212 is the minus sign of the drawing, as wide as the plus.
  write(view.topLabel, view.which === "pitch" ? `+${tidy(graph.max)}` : tidy(graph.max));
  write(view.bottomLabel, view.which === "pitch" ? `\u2212${tidy(-graph.min)}` : tidy(graph.min));

  // A sample without a value lifts the pen, like a hole in the flown line of the main graph.
  const flown = graph.points.map(([t, value]) => (value === undefined ? null : { t, value }));
  set(view.flown, "d", lineData(flown, (point) => X(point.t), (point) => Y(point.value)));
  const ahead = graph.ahead.map(([t, value]) => ({ t, value }));
  display(view.ahead, ahead.length > 1);
  set(view.ahead, "d", lineData(ahead, (point) => X(point.t), (point) => Y(point.value)));

  const now = graphs.now;
  const flying = now > 0;
  display(view.nowLine, flying);
  display(view.dot, flying && graph.value !== undefined);
  if (flying) {
    const x = Math.round(X(now)) + crisp(view.nowLine);
    set(view.nowLine, "x1", x);
    set(view.nowLine, "x2", x);
    if (graph.value !== undefined) set(view.dot, "transform", `translate(${Math.round(X(now))},${Math.round(Y(graph.value))})`);
  }
}

/**
 * Reads a small graph. data-graph says which series of track.graphs it draws.
 * @param {SVGGElement} el  the group with data-plot="ascent-graph"
 * @param {(name: string) => *} read
 */
export function readGraphPlot(el, read) {
  const parts = partsOf(el);
  return {
    el,
    names: [TRACK],
    read,
    ...boxOf(el),
    which: el.getAttribute("data-graph"),
    live: parts("live"),
    band: parts("band"),
    topLabel: parts("top-label"),
    bottomLabel: parts("bottom-label"),
    flown: parts("flown"),
    ahead: parts("ahead"),
    nowLine: parts("now-line"),
    dot: parts("dot"),
    show: paintGraph,
  };
}

// The target box and LOG are clicked, so they are kept here for the click handlers. One of each in the drawing.
let targetView = null;
let logView = null;
// The control under the mouse, and the digits being typed. typed: null = nobody is typing.
let hovered = null;
let typed = null;

function paintTarget(view) {
  const info = view.read(TARGET);
  // No vessel: two grey dashes in the field and no presets. Typing with nothing to set ends here too.
  // Typing starts on an empty field: an old number left standing reads as if the new digits went behind it.
  const text = info === undefined ? NO_DATA_TEXT : typed !== null ? typed : String(info.km);
  write(view.number, text);
  for (const el of view.number) el.style.fill = info === undefined ? NO_DATA_COLOUR : view.numberColour;
  // The cursor line blinks while a number is on its way in: half a second on, half off. The browser runs it, no code per blink.
  const entering = typed !== null && info !== undefined;
  display(view.caret, entering);
  if (entering && view.blink === null) {
    view.blink = view.caret.map((el) => el.animate({ opacity: [1, 0] }, { duration: 1000, iterations: Infinity, easing: "steps(2, jump-none)" }));
  } else if (!entering && view.blink !== null) {
    for (const run of view.blink) run.cancel();
    view.blink = null;
  }
  // Bright outline while typing and under the mouse. Otherwise the field's own green: no outline to see.
  for (const el of view.field) {
    const lit = typed !== null || hovered === view.entry;
    el.style.stroke = el.getAttribute(lit ? "data-color-hover" : "data-color-off");
  }
  view.presets.forEach((preset, i) => {
    const value = info === undefined ? undefined : info.presets[i];
    display([preset.el], value !== undefined);
    if (value === undefined) return;
    write([preset.text], String(value));
    // No preset is lit while a number is on its way in.
    const on = typed === null && value === info.km;
    const state = on ? "data-color-on" : "data-color-off";
    preset.box.style.fill = preset.box.getAttribute(state);
    preset.box.style.stroke = preset.box.getAttribute(hovered === preset.el ? "data-color-hover" : state);
    preset.text.style.fill = preset.text.getAttribute(state);
  });
}

/**
 * @param {SVGGElement} el  the group with data-plot="ascent-target"
 * @param {(name: string) => *} read
 */
export function readTargetPlot(el, read) {
  const parts = partsOf(el);
  const number = parts("number");
  targetView = {
    el,
    names: [TARGET],
    read,
    entry: el.querySelector("[data-entry]"),
    field: parts("field"),
    caret: parts("caret"),
    blink: null,
    number,
    // Colour as drawn, to put back after the grey of no data.
    numberColour: number[0]?.style.fill ?? "#ffffff",
    presets: [...el.querySelectorAll("[data-preset]")].map((preset) => ({
      el: preset,
      box: preset.querySelector('[data-part="preset-box"]'),
      text: preset.querySelector('[data-part="preset-text"]'),
    })),
    show: paintTarget,
    // The window left the screen: a number half typed goes with it.
    stop: () => { typed = null; },
  };
  return targetView;
}

/** Draws LOG: gone while nothing is recorded, else the count of flights a click would save. */
function paintLog(view) {
  const count = view.read(LOG);
  const has = typeof count === "number" && count > 0;
  display([view.el], has);
  if (has) write(view.count, `LOG ${count}`);
  for (const el of view.backing) el.style.stroke = el.getAttribute(hovered === view.el ? "data-color-hover" : "data-color-off");
}

/**
 * @param {SVGGElement} el  the group with data-plot="ascent-log"
 * @param {(name: string) => *} read
 */
export function readLogPlot(el, read) {
  const parts = partsOf(el);
  logView = { el, names: [LOG], read, count: parts("count"), backing: parts("backing"), show: paintLog };
  return logView;
}

/** Repaints the two clicked pictures. Cheap, and it saves keeping track of which of them changed. */
function repaintControls() {
  if (targetView !== null) paintTarget(targetView);
  if (logView !== null) paintLog(logView);
}

/**
 * The bright outline on the control under the mouse.
 * @param {Element|null} el  a [data-entry], [data-preset] or [data-log] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  repaintControls();
}

/** Hands the log to the browser as a download. No server in this: the file is made on the page. */
function saveLog() {
  const file = flight.logFile();
  if (file === null) return;
  // \ufeff in front tells Excel the text is UTF-8. Without it a vessel name with a letter outside a to z
  // comes out as the wrong letters.
  const url = URL.createObjectURL(new Blob(["\ufeff", file.text], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(url);
  console.info(`KFD: flight log saved as ${file.name}.`);
}

/**
 * A click on the target field, a preset or LOG.
 * @param {Element} el  the [data-entry], [data-preset] or [data-log] element that was hit
 * @param {() => void} refresh  repaints the window at once, for a change that no update from the game brings
 */
export function clickControl(el, refresh) {
  if (el.hasAttribute("data-log")) {
    saveLog();
    return;
  }
  const info = flight.current()?.target;
  // No vessel, no target to set.
  if (info === undefined || info === null) return;

  if (el.hasAttribute("data-preset")) {
    const value = info.presets[Number(el.getAttribute("data-preset"))];
    if (value !== undefined) flight.setTarget(value);
    refresh();
    return;
  }

  // The field: the number is typed. The first digit replaces the old number.
  typed = "";
  repaintControls();
  startEntry({ digits: TARGET_DIGITS, label: "Target orbit in km" }, (text) => {
    typed = text;
    repaintControls();
  }, (text) => {
    typed = null;
    // Enter with digits takes the number. Esc, a click elsewhere, or Enter on nothing: the old one stays.
    if (text !== null && text !== "") flight.setTarget(Number(text));
    refresh();
    repaintControls();
  });
}
