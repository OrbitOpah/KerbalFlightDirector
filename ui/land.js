// The pictures of the LAND window: the level view, the height tape and the V spd bar at its right edge, the scope, and
// the keys. All drawn from kfd.land.level, .bars, .scope and .keys, which touchdown.js works out. binder.js gets the four
// plot readers, picker.js hands over the clicks.

import { glideTo, stopPicture } from "./glide.js";
import { CHAR_WIDE, LAND_GRID_SIDE, LAND_GROUND_FROM_M, LAND_LEVEL_DEG, LAND_SCOPE_PX, NO_DATA_COLOUR, NO_DATA_TEXT } from "./constants.js";
import { DEG, clamp } from "./maths.js";
import { areaOf, holds, keepPast, toVessel, widestCut } from "./slopes.js";
import * as touchdown from "./touchdown.js";
import { colour, display, lineOf, partsOf, px, set, setStyle, write } from "./svg.js";

// The names the four plots hang on.
const LEVEL = "kfd.land.level";
const BARS = "kfd.land.bars";
const SCOPE = "kfd.land.scope";
const KEYS = "kfd.land.keys";

// How far the ground's edge sits under the touchdown line: DROP_PX_PER_M px per m up to DROP_EVEN_M, then
// DROP_PX_PER_TENFOLD px for every tenfold of the height. From DROP_PARKED_M up the level line waits where it is.
const DROP_EVEN_M = 5;
const DROP_PX_PER_M = 6;
const DROP_PX_PER_TENFOLD = 66;
const DROP_PARKED_M = 1000;
// The ground rises in from the bottom edge of the picture: it sits lower than the sum above by a share that hides it at
// LAND_GROUND_FROM_M and is 0 from GROUND_ON_SCALE_M down, m. GROUND_ON_SCALE_M stays over FINAL_ENDS_OVER_M of
// touchdown.js: the ladder shows up to there and is read off the ground's edge.
const GROUND_ON_SCALE_M = 600;
// The edge line of the ground reaches this far over the edge, px: half its stroke.
const EDGE_HALF_PX = 1.5;
// The ground and the level line turn no further than this, degrees. A turn counts as the px it moves a point this far
// from the vessel: the edges of the picture are that far off.
const TURN_MOST_DEG = 30;
const TURN_REACH_PX = 280;
// Where the diamond sits off the middle of its box for a tilt, degrees against px: slow while it is in the box, which it
// touches at LAND_LEVEL_DEG, fast from there. Past the last mark it stays there, just inside the top of the picture.
const DIAMOND_SCALE = [[0, 0], [LAND_LEVEL_DEG, 3.5], [30, 120]];

// The ground in depth: a place y ranges ahead lies DEPTH_PX / (1 + DEPTH_AHEAD x y) px under the ground's edge, and one
// x ranges to the right DEPTH_ACROSS x that many px across. The depth lines of the drawing are drawn by the same sums.
const DEPTH_PX = 120;
const DEPTH_AHEAD = 4;
const DEPTH_ACROSS = 8;
// The hatch is drawn from this many ranges behind the vessel on. Further back the first sum runs off the picture.
const DEPTH_BEHIND = -1 / 8;
// TOO STEEP is written into an outline that has this much room for it, px across and half of it up and down, and keeps
// this far from the edge of its picture.
const WORD_ROOM_PX = 80;
// Without a new place a word that is shown keeps its own while the ground is too steep along its middle, over this
// much of it, px across. Else it comes and goes as the room round it changes by a pixel.
const WORD_KEEP_PX = 60;
const WORD_HALF_HIGH_PX = 7;
const WORD_EDGE_PX = 6;
// The rows of an outline tried for the word, as shares of what the picture shows of it. The first with room takes it.
const WORD_ROWS = [0.5, 0.35, 0.65, 0.2, 0.8];
// The baseline of the word sits this far under the middle of its letters, px.
const WORD_DROP_PX = 4.5;

// The height tape in three scales: under which height each is used (m), its px per m, and the m between two ticks and
// between two numbers.
const TAPE = [
  { under: 200, pxPerM: 3.4, tick: 10, number: 20 },
  { under: 1000, pxPerM: 0.34, tick: 100, number: 200 },
  { under: Infinity, pxPerM: 0.068, tick: 500, number: 1000 },
];
// The tape goes back up a scale only this far over the limit, so it does not flip to and fro at the line.
const TAPE_UP_SHARE = 1.1;
// A tick with a number starts at this x, one without at the second. px in the window.
const TICK_LONG_X = 403;
const TICK_SHORT_X = 405;
// A number of the tape sits this far under its tick, px: the middle of its digits on the tick.
const TICK_NUMBER_DROP_PX = 4;
// A number of the tape has room for this many characters. A longer one is left out: its tick stays.
const TICK_NUMBER_CHARS = 3;
// The height in its box: this size up to 999 m, the smaller one from 1000 m. px.
const HEIGHT_SIZE_PX = 20;
const HEIGHT_SIZE_LONG_PX = 16;

// The V spd bar: m/s against px from its zero, straight between two marks. Past the last mark the pointer stays there.
const SINK_SCALE = [[0, 0], [5, 60], [20, 105], [50, 140], [100, 165]];
// The word at the touchdown limit is hidden while the number box is within this of it, px.
const WORD_CLEAR_PX = 18;

// The drift arrow: its length in px per m/s, the shortest it gets, and the longest as px short of the scope's radius.
const ARROW_PX_PER_MS = 22;
const ARROW_LEAST_PX = 16;
const ARROW_RIM_GAP_PX = 40;
// Length of the arrow's head as drawn, px. The line ends where the head begins.
const ARROW_HEAD_PX = 12.9;
// The letter N and the number of the slope notch sit this far from the middle of the scope, px.
const NORTH_PX = 191;
const NOTCH_NUMBER_PX = 194;
// A text sits this far under the place it is centred on, px: the middle of its letters on that place.
const LETTER_DROP_PX = 5;
// Under the scope the keys leave a text of the rim no room. There it stands this far to the side of its mark instead, px.
const RIM_TEXT_ASIDE_PX = 24;
// Under this slope there is no downhill side to point at, degrees.
const NOTCH_FROM_DEG = 0.5;
// The number of the notch keeps this far from the letter N, degrees: with downhill to the north the two would stand on
// one spot.
const NOTCH_OFF_NORTH_DEG = 9;

// Where a text of the scope may stand: the start or the end of its baseline, px from its mark. It takes the first place
// that is free, and keeps the one it has for as long as that is free. The speed counts from the middle of the scope.
const SPEED_PLACES = [{ end: -4, y: -50 }, { end: -4, y: 46 }, { start: 4, y: -50 }, { start: 4, y: 46 }];
const SITE_PLACES = [{ start: 12, y: 30 }, { start: 17, y: -9 }, { end: -20, y: -7 }, { end: -17, y: 30 }];
// Sizes of the two texts, px: the number, its unit, the gap between the two, and how high the digits stand.
const SPEED_TEXT = { number: 22, unit: 12, gap: 4, unitChars: 3, high: 17 };
const SITE_TEXT = { number: 20, unit: 14, gap: 3, unitChars: 1, high: 15 };
// What a text keeps clear of, px: radii round the own vessel with its dashed ring, the stop mark, the site and the line
// of the drift arrow, then the gap to a dotted line of the site. And how far a text stays inside the rim.
const CLEAR_OWN_PX = 29;
const CLEAR_STOP_PX = 18;
const CLEAR_SITE_PX = 13;
const CLEAR_ARROW_PX = 9;
const CLEAR_LINE_PX = 3;
const CLEAR_RIM_PX = 5;
// A text keeps this far from TOO STEEP, px, so the two are not read as one line.
const CLEAR_WORD_PX = 10;

/**
 * Where a value sits on a scale that runs straight between its marks, px, with the value's sign.
 * @param {number[][]} scale  [value, px] from [0, 0] up. Past the last mark the value stays there
 */
function placeOn(scale, value) {
  const size = Math.min(Math.abs(value), scale[scale.length - 1][0]);
  let at = 1;
  while (size > scale[at][0]) at += 1;
  const [fromValue, fromPx] = scale[at - 1];
  const [toValue, toPx] = scale[at];
  return Math.sign(value) * (fromPx + ((toPx - fromPx) * (size - fromValue)) / (toValue - fromValue));
}

/** An angle taken the short way round from another: 359 degrees after 1 comes out as -1. */
function near(angle, from) {
  return angle - 360 * Math.round((angle - from) / 360);
}

/**
 * The too-steep ground as the vessel has it round itself: one outline per area, each place in m to the right and ahead.
 * @param {object} grid  the slope grid of the model: its outlines in cells, its range, and where its centre lies
 * @param {number} east  the grid's centre from the vessel, m. Given apart from the grid, so a glide can blend it
 */
function outlinesRound(grid, east, north, bearing) {
  const cell = (2 * grid.range) / LAND_GRID_SIDE;
  return grid.outlines.map((outline) => outline.map((place) => (
    toVessel([place[0] * cell - grid.range + east, place[1] * cell - grid.range + north], bearing)
  )));
}

/** Closed lines through the outlines, as the d of one path. */
function outlinesPath(outlines) {
  return outlines.filter((outline) => outline.length > 2).map((outline) => lineOf(outline) + "Z").join("");
}

/** The lowest and highest y of an outline. */
function spanOf(outline) {
  let low = Infinity;
  let high = -Infinity;
  for (const place of outline) {
    low = Math.min(low, place[1]);
    high = Math.max(high, place[1]);
  }
  return [low, high];
}

/**
 * Where TOO STEEP fits on the too-steep ground: on a row of WORD_ROWS across the largest outline that has room for the
 * whole word, in the middle of that room or at one end of it. The first such place that passes a test, the strictest first.
 * @param {number[][][]} outlines  in px of the picture
 * @param {number[]} rows  the lowest and highest y a row may have
 * @param {(y: number) => number[]} within  the lowest and highest x of the picture on a row
 * @param {number} halfHigh  how far the word reaches up and down from its middle, px
 * @param {((x: number, y: number) => boolean)[]} tests  false where the middle of the word should not stand
 * @param {number[]|null} last  where the word stands now, null = hidden. Kept without a new place, see WORD_KEEP_PX
 * @returns {number[]|null} the middle of the word. null: no room, or no outline
 */
function wordPlace(outlines, rows, within, halfHigh, tests, last) {
  let largest = null;
  let most = 0;
  for (const outline of outlines) {
    const area = areaOf(outline);
    if (area > most) {
      most = area;
      largest = outline;
    }
  }
  if (largest === null) return null;
  const span = spanOf(largest);
  const low = Math.max(span[0], rows[0]);
  const high = Math.min(span[1], rows[1]);
  if (!(high > low)) return null;
  const places = [];
  for (const share of WORD_ROWS) {
    const y = low + (high - low) * share;
    // The word has room where the ground is too steep at its top, its middle and its bottom, over the same stretch.
    let from = -Infinity;
    let to = Infinity;
    for (const row of [y - halfHigh, y, y + halfHigh]) {
      const cut = widestCut(outlines, [row], within);
      from = cut === null ? Infinity : Math.max(from, cut.x - cut.width / 2);
      to = cut === null ? -Infinity : Math.min(to, cut.x + cut.width / 2);
    }
    if (to - from >= WORD_ROOM_PX) places.push([(from + to) / 2, y], [from + WORD_ROOM_PX / 2, y], [to - WORD_ROOM_PX / 2, y]);
  }
  for (const free of tests) {
    const at = places.find(([x, y]) => free(x, y));
    if (at !== undefined) return at;
  }
  return last !== null && last[1] >= rows[0] && last[1] <= rows[1] && keepsRoom(outlines, last, within) ? last : null;
}

/** True when the ground is too steep along the middle of a word, WORD_KEEP_PX of it, inside the picture. */
function keepsRoom(outlines, at, within) {
  const [low, high] = within(at[1]);
  for (const x of [at[0] - WORD_KEEP_PX / 2, at[0], at[0] + WORD_KEEP_PX / 2]) {
    // An outline inside another is a hole in it.
    const inside = outlines.filter((outline) => holds(outline, [x, at[1]])).length % 2 === 1;
    if (x < low || x > high || !inside) return false;
  }
  return true;
}

/** Writes TOO STEEP at a place of wordPlace(), or hides it without one. */
function showWord(els, at) {
  display(els, at !== null);
  if (at === null) return;
  set(els, "x", px(at[0]));
  set(els, "y", px(at[1] + WORD_DROP_PX));
}

/** How far the ground's edge under the vessel sits under the touchdown line for a height in m, px. */
function dropOf(height) {
  if (height < DROP_EVEN_M) return DROP_PX_PER_M * height;
  return DROP_PX_PER_M * DROP_EVEN_M + DROP_PX_PER_TENFOLD * Math.log10(Math.min(height, DROP_PARKED_M) / DROP_EVEN_M);
}

/**
 * dropOf() while the ground rises into the picture: at LAND_GROUND_FROM_M the highest point of its edge, turned, is just under
 * the bottom of the picture.
 * @param {number} turn  of the ground, degrees
 */
function groundDropOf(view, height, turn) {
  const hidden = view.bottom - view.y + TURN_REACH_PX * Math.abs(Math.tan(turn * DEG)) + EDGE_HALF_PX;
  const share = clamp(Math.log10(height / GROUND_ON_SCALE_M) / Math.log10(LAND_GROUND_FROM_M / GROUND_ON_SCALE_M), 0, 1);
  return dropOf(height) + share * (hidden - dropOf(height));
}

/**
 * Draws the level view at one set of numbers. This runs at every frame of a glide.
 * @param {number[]} scene  the ground's edge under the touchdown line (px), the turn of the ground and of the level line
 *   (degrees), the diamond off the middle of its box (px), and for the hatch the bearing of ahead (degrees) and the
 *   grid's centre from the vessel (m east, m north)
 */
function drawLevel(view, scene) {
  const [drop, ground, turn, diamond, bearing, east, north] = scene;
  set(view.diamond, "transform", `translate(0,${px(diamond)})`);
  if (!Number.isFinite(drop)) return;

  const under = `translate(${view.x},${px(view.y + drop)})`;
  set(view.ground, "transform", `${under} rotate(${px(ground)})`);
  const level = Math.min(drop, dropOf(DROP_PARKED_M));
  set(view.horizon, "transform", `translate(${view.x},${px(view.y + level)}) rotate(${px(turn)})`);
  set(view.ladder, "transform", `translate(0,${px(drop)})`);

  const grid = view.about.grid;
  const hatched = grid !== null && Number.isFinite(east);
  let outlines = [];
  if (hatched) {
    const range = view.about.range;
    // In the ground's own frame: px to the right of the place under the vessel, and px under the ground's edge.
    outlines = outlinesRound(grid, east, north, bearing)
      .map((outline) => keepPast(outline, DEPTH_BEHIND * range))
      .filter((outline) => outline.length > 2)
      .map((outline) => outline.map(([right, ahead]) => {
        const down = DEPTH_PX / (1 + (DEPTH_AHEAD * ahead) / range);
        return [(DEPTH_ACROSS * right * down) / range, down];
      }));
  }
  display(view.hatch, outlines.length > 0);
  if (outlines.length > 0) set(view.hatch, "d", outlinesPath(outlines));

  // The word turns with the ground, but its room is that of the picture: looked for on the screen, as seen from the
  // place under the vessel, then turned back into the ground's frame. Turned, the word stands higher than it is.
  const cos = Math.cos(ground * DEG);
  const sin = Math.sin(ground * DEG);
  const seen = outlines.map((outline) => outline.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]));
  const rows = [2 * WORD_EDGE_PX, view.bottom - view.y - drop - 2 * WORD_EDGE_PX];
  const within = () => [view.left - view.x + WORD_EDGE_PX, view.right - view.x - WORD_EDGE_PX];
  const halfHigh = WORD_HALF_HIGH_PX * cos + (WORD_ROOM_PX / 2) * Math.abs(sin);
  const at = wordPlace(seen, rows, within, halfHigh, [() => true], view.wordAt);
  view.wordAt = at;
  showWord(view.word, at === null ? null : [at[0] * cos + at[1] * sin, at[1] * cos - at[0] * sin]);
}

/** Puts the level view at the newest numbers. Without them only the vessel is left, over an empty sky. */
function paintLevel(view) {
  const about = view.read(LEVEL);
  const live = about !== undefined && about.live;
  const grounded = live && about.height !== undefined;
  const low = grounded && about.low;
  display(view.diamond, live);
  display(view.ground, grounded && about.height < LAND_GROUND_FROM_M);
  display(view.horizon, grounded);
  display(view.depth, low);
  display(view.ladder, low);
  display(view.horizonLevel, grounded && about.level);
  display(view.horizonOff, grounded && !about.level);

  const look = `${live && about.boxed}${live && about.landed}`;
  if (look !== view.look) {
    view.look = look;
    colour(view.box, "stroke", live && about.boxed);
    colour(view.feet, "stroke", live && about.landed);
  }
  if (!live) {
    stopPicture(view);
    display(view.hatch, false);
    display(view.word, false);
    view.wordAt = null;
    return;
  }

  const grid = grounded ? about.grid : null;
  const ground = clamp(about.ground, -TURN_MOST_DEG, TURN_MOST_DEG);
  const to = [
    grounded ? groundDropOf(view, about.height, ground) : NaN,
    ground,
    clamp(about.sideways, -TURN_MOST_DEG, TURN_MOST_DEG),
    placeOn(DIAMOND_SCALE, about.foreAft),
    grid === null ? NaN : about.bearing,
    grid === null ? NaN : grid.east,
    grid === null ? NaN : grid.north,
  ];
  // The px a metre over the ground moves the hatch where it is widest, next to the vessel.
  view.levers[5] = (DEPTH_ACROSS * DEPTH_PX) / about.range;
  view.levers[6] = view.levers[5];
  settleGrid(view, to, about, 4);
  view.about = about;
  glideTo(view, to, view.changed, (scene) => drawLevel(view, scene));
}

/**
 * Readies a picture with a hatch for its glide. Another range is another scale: the picture jumps. Another grid has its
 * centre elsewhere: the centre jumps, the rest glides. And the bearing turns the short way round.
 * @param {number} at  where the bearing stands in the numbers. The grid's centre follows it, east then north
 */
function settleGrid(view, to, about, at) {
  const outlines = about.grid?.outlines ?? null;
  view.changed = outlines !== view.outlines || about.range !== view.range;
  if (about.range !== view.range) view.drawn = null;
  if (view.drawn !== null) {
    if (outlines !== view.outlines) view.drawn.splice(at + 1, 2, to[at + 1], to[at + 2]);
    if (Number.isFinite(to[at]) && Number.isFinite(view.drawn[at])) view.drawn[at] = near(view.drawn[at], to[at]);
  }
  view.outlines = outlines;
  view.range = about.range;
}

/**
 * Reads the level view.
 * @param {SVGGElement} el  the group with data-plot="land-level"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readLevelPlot(el, read) {
  const number = (mark) => Number(el.getAttribute(mark));
  const parts = partsOf(el);
  return {
    el,
    names: [LEVEL],
    read,
    // Where the vessel stands and where the touchdown line runs. px in the body of the window.
    x: number("data-x"),
    y: number("data-y"),
    // The part of the picture that the bars leave free: its left, right and bottom edge.
    left: number("data-left"),
    right: number("data-right"),
    bottom: number("data-bottom"),
    ground: parts("ground"),
    depth: parts("depth"),
    hatch: parts("hatch"),
    word: parts("word"),
    // Where TOO STEEP stands, in the ground's frame turned to the screen. null = hidden.
    wordAt: null,
    horizon: parts("horizon"),
    horizonLevel: parts("horizon-level"),
    horizonOff: parts("horizon-off"),
    ladder: parts("ladder"),
    feet: parts("foot"),
    box: parts("box"),
    diamond: parts("diamond"),
    levers: [1, TURN_REACH_PX * DEG, TURN_REACH_PX * DEG, 1, TURN_REACH_PX * DEG, 1, 1],
    about: null,
    look: undefined,
    outlines: null,
    range: undefined,
    changed: false,
    drawn: null,
    glide: null,
    frame: 0,
    show: paintLevel,
    stop: stopPicture,
  };
}

/** How far a sink in m/s sits from the zero of the V spd bar, px: plus is down. */
function sinkPlace(sink) {
  return placeOn(SINK_SCALE, sink);
}

/** A speed up and down as its box writes it: a sign, one decimal under 10 m/s, whole from there. */
function climbText(climb) {
  const size = Math.abs(climb);
  // 9.95 is where one decimal would round up to 10.0.
  const text = size.toFixed(size < 9.95 ? 1 : 0);
  if (Number(text) === 0) return text;
  return (climb > 0 ? "+" : "-") + text;
}

/** A height as its box writes it: whole metres to 9999, then 12k, then 1.2M and 12M. */
function heightText(height) {
  const metres = Math.round(height);
  if (metres < 10000) return String(metres);
  if (metres < 999500) return `${Math.round(metres / 1000)}k`;
  // 9.95 is where one decimal would round up to 10.0.
  return `${(metres / 1e6).toFixed(metres < 9.95e6 ? 1 : 0)}M`;
}

/** A number of the tape: metres under 1000, from there in thousands with a k. */
function tapeText(metres) {
  return metres < 1000 ? String(metres) : `${metres / 1000}k`;
}

/** The scale the tape takes for a height: down a scale at its limit, back up only TAPE_UP_SHARE over it. */
function tapeScale(view, height) {
  let at = view.scale ?? TAPE.findIndex((scale) => height < scale.under);
  while (at > 0 && height < TAPE[at - 1].under) at -= 1;
  while (height > TAPE[at].under * TAPE_UP_SHARE) at += 1;
  return at;
}

/**
 * Lays the ticks and numbers of the tape out for one height, as they stand with that height in the box. The tape group
 * is then moved, not laid out again, until the height is half a tick off.
 * @param {number} base  the height the tape is laid out for, m: a whole count of ticks
 */
function layTape(view, base) {
  const scale = TAPE[view.scale];
  const y = (metres) => view.zero + (base - metres) * scale.pxPerM;
  // What the frame shows of the tape, and a tick more at each end for the way the group moves. The ground has no tick.
  const lowest = Math.max(scale.tick, Math.ceil((base - (view.bottom - view.zero) / scale.pxPerM) / scale.tick - 1) * scale.tick);
  const highest = Math.floor((base + (view.zero - view.top) / scale.pxPerM) / scale.tick + 1) * scale.tick;
  let tick = 0;
  let number = 0;
  for (let metres = lowest; metres <= highest && tick < view.ticks.length; metres += scale.tick) {
    const numbered = metres % scale.number === 0;
    const tickEl = [view.ticks[tick]];
    set(tickEl, "x1", numbered ? TICK_LONG_X : TICK_SHORT_X);
    set(tickEl, "y1", px(y(metres)));
    set(tickEl, "y2", px(y(metres)));
    display(tickEl, true);
    tick += 1;
    if (!numbered || number >= view.numbers.length || tapeText(metres).length > TICK_NUMBER_CHARS) continue;
    const numberEl = [view.numbers[number]];
    set(numberEl, "y", px(y(metres) + TICK_NUMBER_DROP_PX));
    write(numberEl, tapeText(metres));
    display(numberEl, true);
    number += 1;
  }
  display(view.ticks.slice(tick), false);
  display(view.numbers.slice(number), false);
  // Under zero the tape is ground.
  set(view.tapeGround, "y", px(y(0)));
  set(view.tapeEdge, "y1", px(y(0)));
  set(view.tapeEdge, "y2", px(y(0)));
}

/**
 * Draws the tape and the V spd bar at one set of numbers. This runs at every frame of a glide.
 * @param {number[]} scene  the height (m), then px from the zero of the V spd bar: the speed, the sink to go to and
 *   the touchdown limit
 */
function drawBars(view, scene) {
  const [height, sink, go, limit] = scene;
  if (Number.isFinite(height)) {
    set(view.tape, "transform", `translate(0,${px((height - view.base) * TAPE[view.scale].pxPerM)})`);
  }
  if (Number.isFinite(sink)) {
    set(view.sink, "transform", `translate(0,${px(sink)})`);
    set(view.sinkFill, "y", px(view.zero + Math.min(0, sink)));
    set(view.sinkFill, "height", px(Math.abs(sink)));
  }
  if (Number.isFinite(go)) set(view.go, "transform", `translate(0,${px(go)})`);
  if (Number.isFinite(limit)) set(view.limit, "transform", `translate(0,${px(limit)})`);
  display(view.limitWord, !(Math.abs(sink - limit) < WORD_CLEAR_PX));
}

/** Puts the tape and the V spd bar at the newest numbers. Without a number its part of the bar is empty. */
function paintBars(view) {
  const about = view.read(BARS);
  const height = about?.height;
  const climb = about?.climb;
  const tall = height !== undefined;
  display(view.tape, tall);
  // Without a height: the two grey dashes of every piece without data.
  write(view.height, tall ? heightText(height) : NO_DATA_TEXT);
  setStyle(view.height, "fill", tall ? view.heightFill : NO_DATA_COLOUR);
  if (tall) {
    setStyle(view.height, "fontSize", `${Math.round(height) < 1000 ? HEIGHT_SIZE_PX : HEIGHT_SIZE_LONG_PX}px`);
    const scale = tapeScale(view, height);
    const base = Math.round(height / TAPE[scale].tick) * TAPE[scale].tick;
    if (scale !== view.scale) {
      // Another scale is another tape: it jumps.
      view.scale = scale;
      view.levers[0] = TAPE[scale].pxPerM;
      if (view.drawn !== null) view.drawn[0] = height;
    }
    if (`${scale}:${base}` !== view.laid) {
      view.laid = `${scale}:${base}`;
      view.base = base;
      layTape(view, base);
      // Moved in the same breath: a frame with the new ticks under the old shift would show them a tick off.
      if (view.drawn !== null) drawBars(view, view.drawn);
    }
  } else {
    view.scale = null;
    view.laid = null;
  }

  // Without a speed the pointer and its box go: parked at zero they would be a reading.
  const moving = climb !== undefined;
  display(view.sink, moving);
  display(view.sinkFill, moving);
  if (moving) write(view.sinkNumber, climbText(climb));
  display(view.go, about?.go !== undefined);
  display(view.limit, about?.limit !== undefined);
  if (about?.limit !== undefined) write(view.limitWord, about.word);

  // The pointer stops inside the frame: a climb has less room on the bar than a sink.
  const top = view.top - view.zero + 2;
  const to = [
    tall ? height : NaN,
    moving ? Math.max(top, sinkPlace(-climb)) : NaN,
    about?.go === undefined ? NaN : sinkPlace(about.go),
    about?.limit === undefined ? NaN : sinkPlace(about.limit),
  ];
  glideTo(view, to, false, (scene) => drawBars(view, scene));
}

/** Stops the glide of the bars and forgets what is drawn and laid out. */
function stopBars(view) {
  stopPicture(view);
  view.scale = null;
  view.laid = null;
}

/**
 * Reads the height tape and the V spd bar. Thr and Fuel are plain pieces of the binder.
 * @param {SVGGElement} el  the group with data-plot="land-bars"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readBarsPlot(el, read) {
  const number = (mark) => Number(el.getAttribute(mark));
  const parts = partsOf(el);
  return {
    el,
    names: [BARS],
    read,
    // The y of the touchdown line, where the height is read and the V spd bar has its zero, and the frame of the two
    // tall bars. px in the body of the window.
    zero: number("data-zero"),
    top: number("data-top"),
    bottom: number("data-bottom"),
    tape: parts("tape"),
    ticks: parts("tick"),
    numbers: parts("tick-label"),
    tapeGround: parts("tape-ground"),
    tapeEdge: parts("tape-edge"),
    height: parts("height"),
    heightFill: parts("height")[0].style.fill,
    sink: parts("sink"),
    sinkFill: parts("sink-fill"),
    sinkNumber: parts("sink-number"),
    go: parts("go"),
    limit: parts("limit"),
    limitWord: parts("limit-word"),
    // The scale of the tape as its place in TAPE, the height it is laid out for, and both as one word. null = not laid out.
    scale: null,
    base: 0,
    laid: null,
    levers: [1, 1, 1, 1],
    drawn: null,
    glide: null,
    frame: 0,
    show: paintBars,
    stop: stopBars,
  };
}

/** A place this far from the middle of the scope, at an angle in degrees clockwise from its top. */
function onScope(view, far, angle) {
  return [view.cx + far * Math.sin(angle * DEG), view.cy - far * Math.cos(angle * DEG)];
}

/**
 * Where a text outside the rim stands: x of its middle and y of its baseline. Near the bottom of the scope it stops at
 * the lowest baseline the keys leave it, and moves to the side of its mark by as much as it is short of its own place.
 * @param {number} far  px from the middle of the scope to the middle of the text
 */
function rimTextPlace(view, far, angle) {
  const [x, y] = onScope(view, far, angle);
  const baseline = y + LETTER_DROP_PX;
  if (baseline <= view.low) return [x, baseline];
  const short = (baseline - view.low) / (view.cy + far + LETTER_DROP_PX - view.low);
  return [x + (Math.sin(angle * DEG) < 0 ? -1 : 1) * short * RIM_TEXT_ASIDE_PX, view.low];
}

/** Where a way over the ground points on the scope, degrees clockwise from its top. way: to the right and ahead. */
function angleOf(way) {
  return Math.atan2(way[0], way[1]) / DEG;
}

/** The box a text of the scope takes at one of its places: left, top, right and bottom, px in the window. */
function textBox(place, from, wide, high) {
  const left = place.start === undefined ? from[0] + place.end - wide : from[0] + place.start;
  const y = from[1] + place.y;
  return [left, y - high, left + wide, y + 2];
}

/** The box of a text of one size that stands still, from its marks in the drawing: left, top, right and bottom. */
function wordBox(el) {
  const size = parseFloat(el.style.fontSize);
  const wide = CHAR_WIDE * size * el.textContent.length;
  const x = Number(el.getAttribute("x")) - (el.style.textAnchor === "middle" ? wide / 2 : 0);
  const y = Number(el.getAttribute("y"));
  return [x, y - size, x + wide, y + 2];
}

/** True when a box keeps clear of a disc: middle and radius. */
function clearOf(box, middle, radius) {
  const dx = Math.max(box[0] - middle[0], 0, middle[0] - box[2]);
  const dy = Math.max(box[1] - middle[1], 0, middle[1] - box[3]);
  return dx * dx + dy * dy >= radius * radius;
}

/** True when two boxes do not touch. */
function apart(a, b) {
  return a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
}

/** True when a box lies inside the scope with CLEAR_RIM_PX to spare. */
function inScope(view, box) {
  const reach = LAND_SCOPE_PX - CLEAR_RIM_PX;
  return [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]]
    .every(([x, y]) => Math.hypot(x - view.cx, y - view.cy) <= reach);
}

/**
 * Picks the place of a text of the scope: the one it has while that is free, else the first free one. Without a free
 * one the same again by the next, laxer test, and after the last test the place it has, or the first.
 * @param {((box: number[]) => boolean)[]} tests  the strictest first
 * @returns {number} the place as its number in places
 */
function pickPlace(places, kept, from, wide, high, tests) {
  const order = kept === null ? [...places.keys()] : [kept, ...places.keys()];
  for (const free of tests) {
    for (const at of order) {
      if (free(textBox(places[at], from, wide, high))) return at;
    }
  }
  return kept ?? 0;
}

/** How wide a number with its unit is written, px. */
function textWide(sizes, number) {
  return CHAR_WIDE * (number.length * sizes.number + sizes.unitChars * sizes.unit) + sizes.gap;
}

/**
 * Draws the scope at one set of numbers. This runs at every frame of a glide.
 * @param {number[]} scene  where north points (degrees clockwise from the top), the tip of the drift arrow, the stop mark
 *   and the site (px right and down from the middle, a pair each), the downhill side (degrees), and for the hatch the
 *   bearing of ahead (degrees) and the grid's centre from the vessel (m east, m north)
 */
function drawScope(view, scene) {
  const [north, arrowX, arrowY, stopX, stopY, siteX, siteY, downhill, bearing, east, gridNorth] = scene;
  const about = view.about;
  set(view.compass, "transform", `rotate(${px(north)},${view.middle})`);
  const letter = rimTextPlace(view, NORTH_PX, north);
  set(view.north, "x", px(letter[0]));
  set(view.north, "y", px(letter[1]));

  if (Number.isFinite(arrowX)) {
    const tip = Math.hypot(arrowX, arrowY);
    // Drawn pointing up from the middle: turned to the drift, and the line ends where the head begins.
    set(view.arrow, "transform", `rotate(${px(angleOf([arrowX, -arrowY]))},${view.middle})`);
    set(view.arrowLine, "y2", px(view.cy - (tip - ARROW_HEAD_PX)));
    set(view.arrowHead, "transform", `translate(0,${px(-tip)})`);
  }
  if (Number.isFinite(stopX)) set(view.stopMark, "transform", `translate(${px(stopX)},${px(stopY)})`);
  if (Number.isFinite(siteX)) {
    set(view.site, "transform", `translate(${px(siteX)},${px(siteY)})`);
    set(view.siteLevel, "y1", px(view.cy + siteY));
    set(view.siteLevel, "y2", px(view.cy + siteY));
    set(view.siteUpright, "x1", px(view.cx + siteX));
    set(view.siteUpright, "x2", px(view.cx + siteX));
    // The distance rides along at the place picked for it at the last update.
    const place = SITE_PLACES[view.sitePlace];
    const wide = textWide(SITE_TEXT, view.siteText);
    set(view.siteFar, "x", px(textBox(place, [view.cx + siteX, view.cy + siteY], wide, 0)[0]));
    set(view.siteFar, "y", px(view.cy + siteY + place.y));
  }
  if (Number.isFinite(downhill)) {
    set(view.notch, "transform", `rotate(${px(downhill)},${view.middle})`);
    // From north to the downhill side the short way round, -180 to 180.
    const off = near(downhill, north) - north;
    const aside = Math.abs(off) < NOTCH_OFF_NORTH_DEG ? north + (off < 0 ? -1 : 1) * NOTCH_OFF_NORTH_DEG : downhill;
    const number = rimTextPlace(view, NOTCH_NUMBER_PX, aside);
    set(view.notchNumber, "x", px(number[0]));
    set(view.notchNumber, "y", px(number[1]));
  }

  const outlines = scopeOutlines(view, bearing, east, gridNorth);
  display(view.hatch, outlines.length > 0);
  if (outlines.length > 0) set(view.hatch, "d", outlinesPath(outlines));
  const mark = (x, y) => (Number.isFinite(x) ? [view.cx + x, view.cy + y] : null);
  view.wordAt = scopeWordPlace(view, outlines, mark(arrowX, arrowY), mark(stopX, stopY), mark(siteX, siteY));
  showWord(view.word, view.wordAt);
}

/** The too-steep ground on the scope for one bearing and one place of the grid's centre: outlines in px of the window. */
function scopeOutlines(view, bearing, east, north) {
  const grid = view.about.grid;
  if (grid === null || !Number.isFinite(east)) return [];
  const scale = LAND_SCOPE_PX / view.about.range;
  return outlinesRound(grid, east, north, bearing)
    .map((outline) => outline.map(([right, ahead]) => [view.cx + right * scale, view.cy - ahead * scale]));
}

/**
 * Where TOO STEEP fits on the scope: inside the rim, where a row has the chord of the scope for room. Off the own
 * vessel, with air to the two texts, and off the marks. Without such a place it gives way in the reverse order.
 * @param {number[]|null} arrow  the tip of the drift arrow as it is drawn now, px in the window. So stop and site
 */
function scopeWordPlace(view, outlines, arrow, stop, site) {
  const reach = LAND_SCOPE_PX - WORD_EDGE_PX;
  const within = (y) => {
    const half = Math.sqrt(Math.max(0, reach * reach - (y - view.cy) ** 2));
    return [view.cx - half, view.cx + half];
  };
  const boxAt = (x, y) => [x - WORD_ROOM_PX / 2, y - WORD_HALF_HIGH_PX, x + WORD_ROOM_PX / 2, y + WORD_HALF_HIGH_PX];
  const offOwn = (x, y) => clearOf(boxAt(x, y), [view.cx, view.cy], CLEAR_OWN_PX);
  const offTexts = (x, y) => {
    const box = boxAt(x, y);
    const aired = [box[0] - CLEAR_WORD_PX, box[1] - CLEAR_WORD_PX, box[2] + CLEAR_WORD_PX, box[3] + CLEAR_WORD_PX];
    return offOwn(x, y) && view.texts.every((text) => apart(aired, text));
  };
  const offMarks = (x, y) => {
    const box = boxAt(x, y);
    return offTexts(x, y) && offArrow(view, box, arrow) && (stop === null || clearOf(box, stop, CLEAR_STOP_PX))
      && (site === null || clearOf(box, site, CLEAR_SITE_PX));
  };
  const tests = [offMarks, offTexts, offOwn, () => true];
  return wordPlace(outlines, [view.cy - reach, view.cy + reach], within, WORD_HALF_HIGH_PX, tests, view.wordAt);
}

/** True when a box keeps clear of the drift arrow: a row of discs from the own vessel to its tip. tip null: no arrow. */
function offArrow(view, box, tip) {
  if (tip === null) return true;
  for (let part = 0; part <= 1; part += 0.125) {
    const at = [view.cx + (tip[0] - view.cx) * part, view.cy + (tip[1] - view.cy) * part];
    if (!clearOf(box, at, CLEAR_ARROW_PX)) return false;
  }
  return true;
}

/**
 * Picks where the two texts of the scope stand for the numbers the scope is going to: the distance to the site first,
 * then the speed clear of it. TOO STEEP comes after both, in drawScope(), and keeps clear of them.
 * @param {number[]} to  the numbers of drawScope()
 */
function placeTexts(view, to) {
  const middle = [view.cx, view.cy];
  // The too-steep ground as it will lie.
  const outlines = scopeOutlines(view, to[8], to[9], to[10]);
  // A text does not stand on the hatch: no corner of its box and not its middle. Inside an even count of outlines is
  // outside the hatch: the second outline is a hole in the first.
  const offHatch = ([left, top, right, bottom]) => (
    [[left, top], [right, top], [left, bottom], [right, bottom], [(left + right) / 2, (top + bottom) / 2]]
      .every((place) => outlines.filter((outline) => holds(outline, place)).length % 2 === 0)
  );
  const arrow = Number.isFinite(to[1]) ? [view.cx + to[1], view.cy + to[2]] : null;
  const stop = Number.isFinite(to[3]) ? [view.cx + to[3], view.cy + to[4]] : null;
  const site = Number.isFinite(to[5]) ? [view.cx + to[5], view.cy + to[6]] : null;
  const clearOfArrow = (box) => offArrow(view, box, arrow);
  const offTexts = (box) => view.words.every((other) => apart(box, other));
  // The two dotted lines through the site: a text does not stand on them.
  const offLines = ([left, top, right, bottom]) => site === null || (
    (left > site[0] + CLEAR_LINE_PX || right < site[0] - CLEAR_LINE_PX) && (top > site[1] + CLEAR_LINE_PX || bottom < site[1] - CLEAR_LINE_PX)
  );

  let siteBox = null;
  if (site !== null) {
    const wide = textWide(SITE_TEXT, view.siteText);
    const offMarks = (box) => inScope(view, box) && clearOf(box, middle, CLEAR_OWN_PX) && (stop === null || clearOf(box, stop, CLEAR_STOP_PX));
    const free = (box) => offMarks(box) && clearOfArrow(box) && offTexts(box);
    // On the hatch only when no place is free off it, then over the arrow, and over a mark only to stay inside the rim.
    const tests = [(box) => free(box) && offHatch(box), free, offMarks, (box) => inScope(view, box)];
    view.sitePlace = pickPlace(SITE_PLACES, view.sitePlace, site, wide, SITE_TEXT.high, tests);
    siteBox = textBox(SITE_PLACES[view.sitePlace], site, wide, SITE_TEXT.high);
  } else {
    view.sitePlace = null;
  }

  const wide = textWide(SPEED_TEXT, view.speedText);
  const free = (box) => clearOfArrow(box) && offTexts(box) && offLines(box) && (stop === null || clearOf(box, stop, CLEAR_STOP_PX))
    && (site === null || clearOf(box, site, CLEAR_SITE_PX)) && (siteBox === null || apart(box, siteBox));
  view.speedPlace = pickPlace(SPEED_PLACES, view.speedPlace, middle, wide, SPEED_TEXT.high, [(box) => free(box) && offHatch(box), free]);
  const place = SPEED_PLACES[view.speedPlace];
  const speedBox = textBox(place, middle, wide, SPEED_TEXT.high);
  // The text is anchored at its end.
  set(view.speed, "x", px(speedBox[2]));
  set(view.speed, "y", px(view.cy + place.y));
  view.texts = siteBox === null ? [speedBox] : [speedBox, siteBox];
}

/** Writes the range and its half when the range is another, and measures the two words again: the texts keep clear of them. */
function showRange(view, range) {
  if (range !== undefined && range !== view.shownRange) {
    view.shownRange = range;
    write(view.halfNumber, String(range / 2));
    write(view.rangeNumber, `${range} m`);
    view.words = [...view.halfNumber, ...view.rangeNumber].map(wordBox);
  }
}

/** The numbers the scope goes to, in the order drawScope() takes them. NaN: that part is not shown. */
function scopeNumbers(view, about, { moving, sited, stopped, sloped }) {
  // A bearing over the ground as an angle on the scope, degrees clockwise from its top.
  const turned = (bearing) => angleOf(toVessel([Math.sin(bearing * DEG), Math.cos(bearing * DEG)], about.bearing));
  let arrow = [NaN, NaN];
  if (moving) {
    // The arrow starts at the edge of the own vessel, so its tip lies that much further out than its length.
    const tip = view.arrowFrom + clamp(ARROW_PX_PER_MS * about.speed, ARROW_LEAST_PX, LAND_SCOPE_PX - ARROW_RIM_GAP_PX);
    arrow = [(about.drift[0] / about.speed) * tip, (-about.drift[1] / about.speed) * tip];
  }
  const grid = about.grid;
  return [
    turned(0),
    arrow[0],
    arrow[1],
    stopped ? about.stop[0] * LAND_SCOPE_PX : NaN,
    stopped ? -about.stop[1] * LAND_SCOPE_PX : NaN,
    sited ? about.site[0] * LAND_SCOPE_PX : NaN,
    sited ? -about.site[1] * LAND_SCOPE_PX : NaN,
    sloped ? turned(about.downhill) : NaN,
    grid === null ? NaN : about.bearing,
    grid === null ? NaN : grid.east,
    grid === null ? NaN : grid.north,
  ];
}

/** Puts the scope at the newest numbers. Without them: the rim, the own vessel and the range. */
function paintScope(view) {
  const about = view.read(SCOPE);
  const live = about !== undefined && about.live;
  const range = about?.range;
  showRange(view, range);
  const moving = live && about.drift !== null;
  const sited = live && about.site !== null;
  const stopped = live && about.stop !== null;
  const sloped = live && about.slope >= NOTCH_FROM_DEG && about.downhill !== undefined;
  display(view.live, live);
  display(view.arrow, moving);
  display(view.stopMark, stopped);
  display(view.sited, sited);
  display(view.notched, sloped);

  const green = live && about.onSite;
  if (green !== view.shownGreen) {
    view.shownGreen = green;
    colour(view.greens, "stroke", green);
  }
  if (!live) {
    stopPicture(view);
    display(view.hatch, false);
    display(view.word, false);
    view.wordAt = null;
    view.speedPlace = null;
    view.sitePlace = null;
    return;
  }

  view.speedText = about.speed < 9.95 ? about.speed.toFixed(1) : String(Math.round(about.speed));
  write(view.speedNumber, view.speedText);
  if (sited) {
    view.siteText = String(Math.round(about.siteFar));
    write(view.siteNumber, view.siteText);
  }

  const to = scopeNumbers(view, about, { moving, sited, stopped, sloped });
  view.levers[9] = LAND_SCOPE_PX / about.range;
  view.levers[10] = LAND_SCOPE_PX / about.range;
  settleGrid(view, to, about, 8);
  // North and the downhill side turn the short way round too.
  if (view.drawn !== null) {
    for (const at of [0, 7]) {
      if (Number.isFinite(to[at]) && Number.isFinite(view.drawn[at])) view.drawn[at] = near(view.drawn[at], to[at]);
    }
  }
  if (sloped) write(view.notchNumber, `${Math.round(about.slope)}°`);
  view.about = about;
  placeTexts(view, to);
  glideTo(view, to, view.changed, (scene) => drawScope(view, scene));
}

/**
 * Reads the scope.
 * @param {SVGGElement} el  the group with data-plot="land-scope"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readLandScopePlot(el, read) {
  const number = (mark) => Number(el.getAttribute(mark));
  const parts = partsOf(el);
  const turn = LAND_SCOPE_PX * DEG;
  const cy = number("data-cy");
  return {
    el,
    names: [SCOPE],
    read,
    // Middle of the scope, and the lowest baseline of a text outside its rim: the keys start under that. px in the body
    // of the window.
    cx: number("data-cx"),
    cy,
    low: number("data-low"),
    middle: `${px(number("data-cx"))},${px(cy)}`,
    // How far from the middle the line of the arrow starts as drawn, px: the edge of the own vessel.
    arrowFrom: cy - Number(parts("arrow-line")[0].getAttribute("y1")),
    // The boxes of the two numbers of the range, which stand still: left, top, right and bottom. Taken when they are written.
    words: [],
    compass: parts("compass"),
    north: parts("north"),
    hatch: parts("hatch"),
    word: parts("word"),
    // Where TOO STEEP stands, px in the window. null = hidden.
    wordAt: null,
    halfNumber: parts("half-number"),
    rangeNumber: parts("range-number"),
    notch: parts("notch"),
    notchNumber: parts("notch-number"),
    arrow: parts("arrow"),
    arrowLine: parts("arrow-line"),
    arrowHead: parts("arrow-head"),
    stopMark: parts("stop"),
    site: parts("site"),
    siteLevel: parts("site-level"),
    siteUpright: parts("site-upright"),
    siteFar: parts("site-far"),
    siteNumber: parts("site-number"),
    speed: parts("speed"),
    speedNumber: parts("speed-number"),
    // What is only there with numbers to show, with a site, and with a slope.
    live: [...parts("compass"), ...parts("north"), ...parts("speed")],
    sited: [...parts("site"), ...parts("site-level"), ...parts("site-upright"), ...parts("site-far")],
    notched: [...parts("notch"), ...parts("notch-number")],
    // What turns green with the stop mark on the site: the dashed ring, the stop mark and the site's ring and cross.
    greens: [...parts("ring"), ...parts("stop-line"), ...parts("site-line")],
    levers: [turn, 1, 1, 1, 1, 1, 1, turn, turn, 1, 1],
    about: null,
    // The two texts as written, the place each stands on as its number in SPEED_PLACES and SITE_PLACES, and their boxes.
    speedText: "",
    siteText: "",
    speedPlace: null,
    sitePlace: null,
    texts: [],
    shownRange: undefined,
    shownGreen: undefined,
    outlines: null,
    range: undefined,
    changed: false,
    drawn: null,
    glide: null,
    frame: 0,
    show: paintScope,
    stop: stopPicture,
  };
}

// The keys picture, once read: the bright outline follows the mouse between two updates.
let keysView = null;
// The key under the mouse, or null.
let hovered = null;

/** Shows every key as the model has it: lit, dark, or the grey outline of a key that cannot be used now. */
function paintKeys(view) {
  const keys = view.read(KEYS);
  for (const key of view.keys) {
    const about = keys?.[key.name];
    const state = about?.state ?? "gone";
    const mark = `data-color-${state}`;
    key.box.style.fill = key.box.getAttribute(state === "gone" ? "data-color-gone-fill" : mark);
    key.box.style.stroke = key.box.getAttribute(hovered === key.el && state !== "gone" ? "data-color-hover" : mark);
    for (const text of key.texts) text.style.fill = text.getAttribute(mark);
    // The word of a switch says how it stands. Without that: the two dashes.
    if (key.value !== null) write([key.value], about?.word ?? NO_DATA_TEXT);
  }
}

/**
 * Reads the keys: the seven of the bottom row, and Range and Site under the scope. A key carries data-land, its name in
 * the keys of touchdown.update().
 * @param {SVGGElement} el  the group with data-plot="land-keys"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readLandKeysPlot(el, read) {
  keysView = {
    el,
    names: [KEYS],
    read,
    keys: [...el.querySelectorAll("[data-land]")].map((keyEl) => ({
      el: keyEl,
      name: keyEl.getAttribute("data-land"),
      box: keyEl.querySelector('[data-part="box"]'),
      texts: [...keyEl.querySelectorAll("text")],
      // The text that says how a switch stands. null: the key has a fixed word.
      value: keyEl.querySelector('[data-part="value"]'),
    })),
    show: paintKeys,
  };
  return keysView;
}

/**
 * The bright outline on the key under the mouse.
 * @param {Element|null} el  a [data-land] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  if (keysView !== null) paintKeys(keysView);
}

/**
 * A click on a key.
 * @param {Element} el  the [data-land] element that was hit
 * @param {() => void} refresh  repaints the window at once, for a change that no update from the game brings
 */
export function clickControl(el, refresh) {
  if (touchdown.press(el.getAttribute("data-land"))) refresh();
}
