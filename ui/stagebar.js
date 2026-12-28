// The picture of the STAGE window: the bar of the delta-v left with a box per stage and its delta-v over it, the numbers
// of the presses with their marks and dotted lines, a plate under each press for what falls at it, the scale under it and
// the fuel legend. It draws from the model (staging.js).

import { CHAR_WIDE, DRAW_MIN_PX } from "./constants.js";
import { startGlide, stopGlide, stopPicture } from "./glide.js";
import { colour, display, partsOf, px, rectOf, set, write } from "./svg.js";

// What the bar is drawn from: the field bar of staging.update().
const BAR = "kfd.stage.bar";

// The game renews the numbers of the stage that burns every 0.2 s (read in its code). A glide lasts as long, ms: one
// that lasted a single update would move the bar and let it stand in turns.
const GLIDE_MS = 200;
// When the bar has stood still this long, ms, it is drawn on the pixel grid again, where its lines are sharp.
const SETTLE_MS = 300;
// A change that moves the bar by more than this in one update, px, is no burn: the game has planned its stages anew.
const JUMP_FROM_PX = 20;

// A 3 px line stands on a half pixel, where its edges are sharp. The joints of the bar are whole pixels.
const HALF = 0.5;
// The colours of a stage stand this far inside the middle of its outline, px, and the two colours of a stage that burns
// two fuels this far apart.
const FILL_INSET = 4.5;
const FILL_BETWEEN = 1;
// The fill parts of the drawing a stage is painted with, by its fuel look (staging.js).
const FILLS = { fuox: ["fu", "ox"], fu: ["fu"], sf: ["sf"], xe: ["xe"], mp: ["mp"], other: ["other"] };

// The delta-v of a stage stands over its box when the box is this much wider than the number, px.
const DIM_ROOM = 14;
// Its dimension line lies this far over the room of the bar, px, and ends this far inside the middle of each outline.
const DIM_ABOVE = 10;
const DIM_INSET = 1;
// The open head at each end of a dimension line, px: how long, and half how wide.
const HEAD_LONG = 8;
const HEAD_HALF = 4;

// The first number of a press stands this far right of the bar's left end at the least, px: clear of the word "now".
const FLAG_FROM = 22;
// The count of the presses left out, "+5", has this room at the right end of the row, px.
const FLAG_MORE = 40;
// Two numbers stand this far apart at the least, px, and a number this far clear of the marks of the next one.
const FLAG_APART = 44;
const FLAG_CLEAR = 8;
// The green box of the next press is this much wider than its number, px.
const FLAG_BOX_PAD = 10;
// From one mark of a press to the next, px, and the room between two marks.
const MARK_PITCH = 18;
const MARK_BETWEEN = 4;
// The dotted line of a press starts this far under the baseline of its number, px, runs straight down for the second
// number and has bent over to its place on the bar after the third.
const LEAD_BELOW = 28;
const LEAD_STRAIGHT = 3;
const LEAD_BEND = 12;
// The numbers that are too close are pushed apart in rounds, until none moves by more than the second number, px.
const SPREAD_ROUNDS = 800;
const SPREAD_DONE_PX = 0.05;

// A plate is this wide, px, and two plates stand this far apart at the least.
const PLATE_WIDE = 22;
const PLATE_APART = 24;
// A plate is this tall per t that falls, px, and this tall at the least. When the heaviest would be taller than the third
// number, all plates shrink together.
const PLATE_PX_PER_T = 2.4;
const PLATE_LEAST = 3;
const PLATE_MOST = 44;
// The top of a plate lies this far under the room of the bar, px: its 2 px outline then meets the outline of the bar.
const PLATE_BELOW = 1.5;
// The mass of a plate stands under it on the first of this many lines that is free. Its baseline lies this far under the
// plate, px, the next line this far on, and no line comes nearer to the scale than the fourth number.
const MASS_LINES = 3;
const MASS_BELOW = 15;
const MASS_LINE = 14;
const MASS_OVER_SCALE = 8;
// The room a mass takes, px: this far over and under its baseline, and this far beside its text.
const MASS_HIGH = 11;
const MASS_DEEP = 2;
const MASS_CLEAR = 2;

// The numbers of the scale stand this far apart at the least, px, at a step of 1, 2 or 5 times a power of ten.
const NUMBERS_APART = 110;
const STEP_LEADS = [1, 2, 5];
// Under this delta-v, m/s, the scale has its 0 and nothing else.
const SCALE_FROM = 0.5;
// A tick reaches this far under the middle of the scale's line, px: at a number, and between two numbers.
const TICK_LONG = 5.5;
const TICK_SHORT = 3.5;
// From this number up a whole number has a comma, as every number of the page with five digits.
const COMMA_FROM = 10000;

function boxPath(left, top, width, height) {
  return `M${px(left)},${px(top)}h${px(width)}v${px(height)}h${px(-width)}z`;
}

function wholeText(value) {
  return value >= COMMA_FROM ? value.toLocaleString("en-US") : String(value);
}

function sumOf(list) {
  return list.reduce((sum, value) => sum + value, 0);
}

// True when two boxes lie on each other. A box is its left, right, top and bottom, px.
function overlap(a, b) {
  return a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2];
}

// The boxes of the stages: one outline per stage between its two joints, and its colours inside where there is room.
function layStages(view, bar, spans) {
  const { y, h } = view.room;
  const fills = Object.fromEntries(Object.keys(view.fills).map((name) => [name, ""]));
  const onBar = [];
  let edge = "";
  let edgeNow = "";
  bar.stages.forEach((stage, at) => {
    const [left, right] = spans[at];
    if (right <= left) return;

    const outline = boxPath(left + HALF, y, right - left, h);
    if (stage.burning) edgeNow += outline;
    else edge += outline;

    const colours = FILLS[stage.look];
    for (const name of colours) {
      if (name !== "other" && !onBar.includes(name)) onBar.push(name);
    }
    const width = right - left - 2 * FILL_INSET;
    if (width <= 0) return;
    const tall = (h - 2 * FILL_INSET - (colours.length - 1) * FILL_BETWEEN) / colours.length;
    colours.forEach((name, row) => {
      fills[name] += boxPath(left + HALF + FILL_INSET, y + FILL_INSET + row * (tall + FILL_BETWEEN), width, tall);
    });
  });
  for (const [name, d] of Object.entries(fills)) set(view.fills[name], "d", d);
  set(view.edge, "d", edge);
  set(view.edgeNow, "d", edgeNow);
  return onBar;
}

// The delta-v of each stage over its box, on a dimension line from joint to joint, where the box is wide enough for it.
// The number is the one the stage has now, also while its box glides.
function layDims(view, bar, spans, snap) {
  const y = view.room.y - DIM_ABOVE;
  let lines = "";
  let heads = "";
  let used = 0;
  bar.stages.forEach((stage, at) => {
    const [left, right] = spans[at];
    const text = wholeText(Math.round(stage.dv));
    const label = view.dimLabels[used];
    if (label === undefined || right - left < text.length * view.dimChar + DIM_ROOM) return;
    used += 1;
    const from = left + HALF + DIM_INSET;
    const to = right + HALF - DIM_INSET;
    lines += `M${px(from)},${px(y)}H${px(to)}`;
    heads += `M${px(from + HEAD_LONG)},${px(y - HEAD_HALF)}L${px(from)},${px(y)}L${px(from + HEAD_LONG)},${px(y + HEAD_HALF)}`;
    heads += `M${px(to - HEAD_LONG)},${px(y - HEAD_HALF)}L${px(to)},${px(y)}L${px(to - HEAD_LONG)},${px(y + HEAD_HALF)}`;
    display([label], true);
    set([label], "x", px(snap((left + right) / 2 + HALF)));
    write([label], text);
  });
  display(view.dimLabels.slice(used), false);
  set(view.dimLines, "d", lines);
  set(view.dimHeads, "d", heads);
}

// The fuel legend: the fuels on the bar in the order they come on it, from the left, each moved from where it is drawn.
function layFuels(view, onBar) {
  view.fuels.forEach((fuel, drawnAt) => {
    const at = onBar.indexOf(fuel.name);
    display([fuel.el], at >= 0);
    if (at >= 0) set([fuel.el], "transform", `translate(${px((at - drawnAt) * view.fuelPitch)},0)`);
  });
}

// Writes the number and the marks of a press into a place, and hands back how wide the two are, px.
function fillFlag(place, press, locked) {
  display([place.el], true);
  const number = String(press.n);
  if (number !== place.shownNumber || !(place.numberWidth > 0)) {
    write(place.number, number);
    place.shownNumber = number;
    // Measured while the number is displayed: a text that is not measures 0.
    place.numberWidth = place.number[0].getComputedTextLength();
  }
  // An even width, so a box round a whole pixel has both its edges on whole pixels.
  const boxWidth = 2 * Math.ceil((place.numberWidth + FLAG_BOX_PAD) / 2);
  set(place.box, "width", boxWidth);
  set(place.box, "x", -boxWidth / 2);
  if (place.dark !== locked) {
    colour(place.box, "fill", !locked);
    // Only the number of the next press stands on a box and has a colour for each state.
    if (place.box.length > 0) colour(place.number, "fill", !locked);
    place.dark = locked;
  }

  for (const [kind, mark] of place.marks) {
    const at = press.kinds.indexOf(kind);
    display([mark], at >= 0);
    if (at >= 0) set([mark], "transform", `translate(${px((at - (press.kinds.length - 1) / 2) * MARK_PITCH)},0)`);
  }
  return Math.max(boxWidth, press.kinds.length * MARK_PITCH - MARK_BETWEEN);
}

/**
 * Moves places along a line until each stands its gap from the next, as little as needed, and all are inside the line.
 * @param {number[]} xs    where each wants to stand, px, in their order. Changed in place
 * @param {number[]} gaps  the least distance from each to the next, px: one less than xs
 */
function spreadOut(xs, gaps, left, right) {
  const before = xs.map((_, at) => sumOf(gaps.slice(0, at)));
  const after = xs.map((_, at) => sumOf(gaps.slice(at)));
  for (let round = 0; round < SPREAD_ROUNDS; round += 1) {
    let moved = false;
    gaps.forEach((gap, at) => {
      const miss = gap - (xs[at + 1] - xs[at]);
      if (miss <= SPREAD_DONE_PX) return;
      xs[at] -= miss / 2;
      xs[at + 1] += miss / 2;
      moved = true;
    });
    for (let at = 0; at < xs.length; at += 1) xs[at] = Math.max(xs[at], left + before[at]);
    for (let at = xs.length - 1; at >= 0; at -= 1) xs[at] = Math.min(xs[at], right - after[at]);
    if (!moved) return;
  }
}

// The numbers of the presses: each over its place on the bar, or as near as the others let it, with a dotted line down to
// that place. The presses that find no room in the row are left out, the last ones first, and counted at its right end.
function layFlags(view, bar, pressAt, snap) {
  const { x, y, w } = view.room;
  const most = Math.min(bar.presses.length, view.flags.length);
  const wide = bar.presses.slice(0, most).map((press, at) => fillFlag(view.flags[at], press, bar.locked));
  const gapsOf = (count) => wide.slice(1, count).map((width, at) => Math.max(FLAG_APART, (wide[at] + width) / 2 + FLAG_CLEAR));
  const rightOf = (count) => x + w - (count < bar.presses.length ? FLAG_MORE : 0);
  const fits = (count) => sumOf(gapsOf(count)) <= rightOf(count) - x - FLAG_FROM;
  let count = most;
  while (count > 1 && !fits(count)) count -= 1;

  const joints = bar.presses.slice(0, count).map(pressAt);
  const xs = [...joints];
  spreadOut(xs, gapsOf(count), x + FLAG_FROM, rightOf(count));
  view.flags.forEach((place, at) => {
    if (at >= count) {
      display([place.el], false);
      return;
    }
    const stands = snap(xs[at]);
    set([place.el], "transform", `translate(${px(stands)},0)`);
    const top = place.numberY + LEAD_BELOW;
    const lead = `M0,${top}V${top + LEAD_STRAIGHT}L${px(joints[at] - stands)},${top + LEAD_STRAIGHT + LEAD_BEND}V${px(y)}`;
    set(place.lead, "d", lead);
  });
  const more = bar.presses.length - count;
  display(view.more, more > 0);
  if (more > 0) write(view.more, `+${more}`);
}

// The mass under each plate, the next press first: on the first line under its plate where it runs into no plate and no
// other mass. One that finds no such line is left out.
function layMasses(view, plates, top) {
  const lowest = view.axisY - MASS_OVER_SCALE;
  const taken = plates.map((plate) => [plate.x - PLATE_WIDE / 2, plate.x + PLATE_WIDE / 2, top - PLATE_BELOW, plate.bottom + 1]);
  let used = 0;
  plates.forEach((plate, own) => {
    const label = view.masses[used];
    if (label === undefined) return;
    const text = plate.press.falls.toFixed(2);
    const half = text.length * view.massChar / 2 + MASS_CLEAR;
    for (let line = 0; line < MASS_LINES; line += 1) {
      const base = plate.bottom + MASS_BELOW + line * MASS_LINE;
      if (base > lowest) return;
      const box = [plate.x - half, plate.x + half, base - MASS_HIGH, base + MASS_DEEP];
      if (taken.some((other, at) => at !== own && overlap(box, other))) continue;
      taken.push(box);
      used += 1;
      display([label.el], true);
      set([label.el], "x", px(plate.x));
      set([label.el], "y", px(base));
      write([label.el], text);
      if (label.white !== plate.next) {
        colour([label.el], "fill", plate.next);
        label.white = plate.next;
      }
      return;
    }
  });
  display(view.masses.slice(used).map((label) => label.el), false);
}

// The plates: under each press at which something falls a hatched plate as tall as that mass, the one of the next press
// with a white outline. Those that find no room side by side are left out, the last ones first.
function layPlates(view, bar, falls, pressAt, snap) {
  const { x, y, w, h } = view.room;
  const drops = bar.presses.map((press, at) => ({ press, mass: falls[at], next: at === 0 }))
    .filter((drop) => drop.press.falls !== undefined)
    .slice(0, Math.floor(w / PLATE_APART) + 1);
  const heaviest = Math.max(0, ...drops.map((drop) => drop.mass));
  const pxPerT = heaviest * PLATE_PX_PER_T > PLATE_MOST ? PLATE_MOST / heaviest : PLATE_PX_PER_T;
  const xs = drops.map((drop) => pressAt(drop.press));
  spreadOut(xs, drops.slice(1).map(() => PLATE_APART), x, x + w);

  const top = y + h + PLATE_BELOW;
  let grounds = "";
  let edges = "";
  let edgeNext = "";
  const plates = drops.map((drop, at) => {
    const middle = snap(xs[at]);
    const tall = Math.max(PLATE_LEAST, snap(drop.mass * pxPerT));
    const path = boxPath(middle - PLATE_WIDE / 2, top, PLATE_WIDE, tall);
    grounds += path;
    if (drop.next) edgeNext += path;
    else edges += path;
    return { press: drop.press, next: drop.next, x: middle, bottom: top + tall };
  });
  set(view.plateGrounds, "d", grounds);
  set(view.plates, "d", edges);
  set(view.plateNext, "d", edgeNext);
  layMasses(view, plates, top);
}

function stepOf(most, room) {
  for (let power = 10; ; power *= 10) {
    const lead = STEP_LEADS.find((one) => one * power * room / most >= NUMBERS_APART);
    if (lead !== undefined) return lead * power;
  }
}

// The scale: 0 at the left end of the bar and the delta-v left at its right end, a number per step and a tick between two.
function layScale(view, left, jointOf) {
  const step = left > SCALE_FROM ? stepOf(left, view.room.w) : 0;
  const numbers = step > 0 ? Math.floor(left / step) : 0;
  let long = "";
  let short = "";
  for (let at = 0; at <= numbers; at += 1) {
    long += `M${px(jointOf(at * step) + HALF)},${px(view.axisY)}v${TICK_LONG}`;
    if (step > 0 && (at + 0.5) * step <= left) short += `M${px(jointOf((at + 0.5) * step))},${px(view.axisY)}v${TICK_SHORT}`;
  }
  set(view.ticks, "d", long);
  set(view.ticksSmall, "d", short);
  view.labels.forEach((label, at) => {
    display([label], at <= numbers);
    if (at > numbers) return;
    set([label], "x", px(jointOf(at * step) + HALF));
    write([label], wholeText(at * step));
  });
}

/**
 * Draws the bar for a scene.
 * @param {number[]} scene  the delta-v of each stage of view.bar in m/s, then the t that fall at each of its presses
 * @param {boolean} onGrid  true = every place is a whole pixel. In a glide the places lie between the pixels, or the bar
 *   would move in steps
 */
function draw(view, scene, onGrid) {
  const bar = view.bar;
  const { x, w } = view.room;
  const dvs = scene.slice(0, bar.stages.length);
  const left = sumOf(dvs);
  const pxPerMs = left > 0 ? w / left : 0;
  const snap = onGrid ? Math.round : (at) => at;
  const jointOf = (dv) => snap(x + dv * pxPerMs);
  let burnt = 0;
  const spans = dvs.map((dv) => {
    const from = jointOf(burnt);
    burnt += dv;
    return [from, jointOf(burnt)];
  });
  // A press stands where the stages that burn out before it end.
  const pressAt = (press) => (press.burnt === 0 ? jointOf(0) : spans[press.burnt - 1][1]);

  view.onGrid = onGrid;
  layFuels(view, layStages(view, bar, spans));
  layDims(view, bar, spans, snap);
  layFlags(view, bar, pressAt, snap);
  layPlates(view, bar, scene.slice(bar.stages.length), pressAt, snap);
  layScale(view, left, jointOf);
}

// Puts the bar where its numbers are at once, on the pixel grid.
function standAt(view, bar, to) {
  stopGlide(view);
  view.bar = bar;
  view.target = to;
  view.drawn = to;
  draw(view, to, true);
}

// Takes the bar from where it is drawn to new numbers, at an even speed. Once there it waits, and at the end of the wait
// it is drawn on the pixel grid.
function glideBar(view, to) {
  const from = view.drawn;
  let arrived = false;
  startGlide(view, (t) => {
    if (arrived && t < 1) return;
    const share = Math.min(1, t * (GLIDE_MS + SETTLE_MS) / GLIDE_MS);
    arrived = share === 1;
    view.drawn = arrived ? to : from.map((start, at) => start + (to[at] - start) * share);
    draw(view, view.drawn, t === 1);
  }, GLIDE_MS + SETTLE_MS);
}

// What the bar is made of besides its numbers: another shape has nothing to glide from.
function shapeOf(bar) {
  const stages = bar.stages.map((stage) => `${stage.n}${stage.look}${stage.burning}`);
  const presses = bar.presses.map((press) => `${press.n}${press.kinds}${press.falls === undefined ? "" : "+"}`);
  return `${bar.locked}|${stages}|${presses}`;
}

function paint(view) {
  const bar = view.read(BAR);
  const live = bar?.live === true;
  display(view.withData, live);
  if (!live) {
    stopBar(view);
    return;
  }

  const stages = bar.stages.length;
  const to = [...bar.stages.map((stage) => stage.dv), ...bar.presses.map((press) => press.falls ?? 0)];
  // How far the bar moves from a scene to the new one at the most, px, on the scale of the one with more delta-v.
  const apart = (from) => {
    const most = Math.max(sumOf(to.slice(0, stages)), sumOf(from.slice(0, stages)));
    const pxPerMs = most > 0 ? view.room.w / most : 0;
    return sumOf(to.map((end, at) => Math.abs(end - from[at]) * (at < stages ? pxPerMs : PLATE_PX_PER_T)));
  };
  const shape = shapeOf(bar);
  if (view.drawn === null || shape !== view.shape || apart(view.target) > JUMP_FROM_PX) {
    view.shape = shape;
    standAt(view, bar, to);
    return;
  }

  const step = apart(view.target);
  view.bar = bar;
  view.target = to;
  // The same numbers as at the last update: a glide that runs goes on to its end.
  if (step === 0) return;
  // A bar on the grid that moves too slowly for a glide stays there, and moves a whole pixel at a time.
  if (view.onGrid && step < DRAW_MIN_PX) standAt(view, bar, to);
  else if (apart(view.drawn) >= DRAW_MIN_PX) glideBar(view, to);
}

// Stops the glide and forgets what is drawn: the next show puts the bar straight in its place.
function stopBar(view) {
  stopPicture(view);
  view.shape = null;
}

// One place for the number of a press: the page moves it as a whole, so its parts are drawn round x = 0.
function readFlag(el) {
  const parts = partsOf(el);
  const number = parts("number");
  return {
    el,
    number,
    numberY: Number(number[0].getAttribute("y")),
    // Only the place of the next press has a box.
    box: parts("box"),
    marks: parts("mark").map((mark) => [mark.getAttribute("data-kind"), mark]),
    lead: parts("lead"),
    // What it shows now, and how wide that is, px. undefined = nothing yet.
    shownNumber: undefined,
    numberWidth: undefined,
    // true = its box has the colour of locked staging. undefined = as drawn.
    dark: undefined,
  };
}

// How wide one character of a text piece is, px.
function charOf(el) {
  return CHAR_WIDE * parseFloat(el.style.fontSize);
}

/**
 * Reads the bar: the part "room" is where the bar stands, "with-data" everything that shows only with delta-v numbers. The
 * places for numbers and words are used in the order of the drawing: "flag", "dim-label", "mass", "tick-label", "fuel".
 * @param {SVGGElement} el  the group with data-plot="stage-bar"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readStageBarPlot(el, read) {
  const parts = partsOf(el);
  const fuels = parts("fuel").map((fuel) => ({
    el: fuel,
    name: fuel.getAttribute("data-fuel"),
    x: rectOf(partsOf(fuel)("colour")[0]).x,
  }));
  const dimLabels = parts("dim-label");
  const masses = parts("mass");
  return {
    names: [BAR],
    read,
    room: rectOf(parts("room")[0]),
    axisY: Number(parts("axis")[0].getAttribute("y1")),
    withData: parts("with-data"),
    fills: Object.fromEntries([...new Set(Object.values(FILLS).flat())].map((name) => [name, parts(`fill-${name}`)])),
    edge: parts("edge"),
    edgeNow: parts("edge-now"),
    dimLines: parts("dim-lines"),
    dimHeads: parts("dim-heads"),
    dimLabels,
    dimChar: charOf(dimLabels[0]),
    flags: parts("flag").map(readFlag),
    more: parts("more"),
    plateGrounds: parts("plate-grounds"),
    plates: parts("plates"),
    plateNext: parts("plate-next"),
    // white: true = the mass has the colour of the next press. undefined = as drawn.
    masses: masses.map((mass) => ({ el: mass, white: undefined })),
    massChar: charOf(masses[0]),
    ticks: parts("ticks"),
    ticksSmall: parts("ticks-small"),
    labels: parts("tick-label"),
    fuels,
    // From one entry of the legend to the next, px.
    fuelPitch: fuels[1].x - fuels[0].x,
    // The glide (glide.js). drawn: the scene on the screen, null = none. target: the scene of the last update.
    frame: 0,
    drawn: null,
    target: null,
    // The bar the scenes belong to, its shape, and whether it stands on the pixel grid.
    bar: null,
    shape: null,
    onGrid: false,
    show: paint,
    stop: stopBar,
  };
}
