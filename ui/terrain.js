// The ground of a body as numbers, from the grid of heights of kfdp.track.ground: the land and the lines of one height as
// outlines on the map. Numbers in, numbers out. No page, no telemetry. A place is [longitude, latitude] in degrees.

import { roundOver } from "./mapview.js";
import { clamp } from "./maths.js";
import { outlinesOver } from "./outlines.js";

// An outline of fewer places than this is left out: a single cell that stands over its neighbours is a speck on the map.
const PLACES_LEAST = 6;
// A grid counts as going once round the body from this many degrees of longitude.
const ROUND_FROM_DEG = 359.9;
// And as reaching from pole to pole from this many degrees of latitude.
const POLES_FROM_DEG = 179.9;
// Of the lines of one height at a round step, every so many is a strong one.
const STRONG_EVERY = 5;

/** True for a grid that is whole: as many heights as its rows and columns say. */
export function isWhole(ground) {
  const { rows, cols, step, heights } = ground;
  return rows > 0 && cols > 0 && step > 0 && heights.length === rows * cols;
}

/** True for a grid that covers the body from pole to pole and once round, and not a part of it. */
export function isWholeBody(ground) {
  return ground.cols * ground.step >= ROUND_FROM_DEG && ground.rows * ground.step >= POLES_FROM_DEG;
}

/**
 * Everything over a height as closed outlines, the corners rounded. Where the ground over that height runs off the grid,
 * the outline closes outside it: a map that is cut at the grid's edge does not show that part.
 * @param {object} ground  a grid as trackGround() of packs.js gives it
 * @param {number} level  m over sea level
 * @returns {number[][][]} one list of places per outline. An outline inside another is a hole in it
 */
export function outlinesAbove(ground, level) {
  const { south, west, rows, cols, step, heights } = ground;
  const round = cols * step >= ROUND_FROM_DEG;
  // Two samples more on every side. The inner one is the grid's own edge again, or on a grid that goes round the body the
  // cell from its other end. The outer one is under the level, so every outline closes.
  const over = (row, col) => {
    if (row === 0 || col === 0 || row === rows + 3 || col === cols + 3) return -1;
    const fromSouth = Math.min(Math.max(row - 2, 0), rows - 1);
    const fromWest = round ? (col - 2 + cols) % cols : Math.min(Math.max(col - 2, 0), cols - 1);
    const height = heights[fromSouth * cols + fromWest];
    return Number.isFinite(height) ? height - level : -1;
  };
  // A sample is the middle of its cell: the first of the grid, sample 2, lies half a cell in.
  return outlinesOver(over, rows + 4, cols + 4, -1.5)
    .filter((outline) => outline.length >= PLACES_LEAST)
    .map((outline) => rounded(outline).map(([x, y]) => [west + x * step, south + y * step]));
}

/** An outline with its corners cut: each side keeps its middle half, and gives a quarter to the corner at either end. */
function rounded(outline) {
  const cut = [];
  for (let i = 0; i < outline.length; i += 1) {
    const [x1, y1] = outline[i];
    const [x2, y2] = outline[(i + 1) % outline.length];
    cut.push([0.75 * x1 + 0.25 * x2, 0.75 * y1 + 0.25 * y2], [0.25 * x1 + 0.75 * x2, 0.25 * y1 + 0.75 * y2]);
  }
  return cut;
}

/**
 * The heights that given shares of the ground lie under, m.
 * @param {number[]} shares  0 to 1 each
 */
export function heightsUnder(ground, shares) {
  const sorted = ground.heights.filter(Number.isFinite).sort((a, b) => a - b);
  return shares.map((share) => sorted[Math.min(Math.floor(share * sorted.length), sorted.length - 1)]);
}

/**
 * The lines of one height of a grid at a round step: 1, 2 or 5 times a power of ten in m, the smallest that puts no more
 * than a given number of lines between the lowest and the highest ground. The heights are whole m, so 1 m is the least.
 * @param {number} most  the lines at the most
 * @param {number} [above]  only the ground over this height counts, m: 0 on a body with a sea
 * @returns {{strong: number[][][], thin: number[][][]}} outlines as outlinesAbove() gives them: every fifth line of
 *   the step is a strong one
 */
export function heightLines(ground, most, above = -Infinity) {
  const heights = ground.heights.filter((height) => Number.isFinite(height) && height > above);
  const lines = { strong: [], thin: [] };
  if (heights.length === 0) return lines;
  const low = Math.max(heights.reduce((least, height) => Math.min(least, height)), above);
  const high = highest(ground);
  const step = Math.max(roundOver(Math.max(high - low, 1) / most), 1);
  for (let count = Math.floor(low / step) + 1; count * step < high; count += 1) {
    lines[count % STRONG_EVERY === 0 ? "strong" : "thin"].push(...outlinesAbove(ground, count * step));
  }
  return lines;
}

/** The highest ground of a grid, m over sea level. */
export function highest(ground) {
  return ground.heights.reduce((top, height) => (height > top ? height : top), -Infinity);
}

/**
 * The height of the ground at a place, m over sea level: between the middles of the four cells round it. Past the north
 * or south end of the grid it is the height of the last row.
 * @param {object} ground  a grid as trackGround() of packs.js gives it
 */
export function heightAt(ground, lon, lat) {
  const { south, west, rows, cols, step, heights } = ground;
  const round = cols * step >= ROUND_FROM_DEG;
  const sample = (row, col) => {
    const fromWest = round ? (col % cols + cols) % cols : clamp(col, 0, cols - 1);
    const height = heights[clamp(row, 0, rows - 1) * cols + fromWest];
    return Number.isFinite(height) ? height : 0;
  };
  // A sample is the middle of its cell: half a cell in from the grid's edge.
  const y = clamp((lat - south) / step - 0.5, 0, rows - 1);
  const x = (lon - west) / step - 0.5;
  const row = Math.floor(y);
  const col = Math.floor(x);
  const up = y - row;
  const east = x - col;
  const low = sample(row, col) * (1 - east) + sample(row, col + 1) * east;
  const high = sample(row + 1, col) * (1 - east) + sample(row + 1, col + 1) * east;
  return low * (1 - up) + high * up;
}
