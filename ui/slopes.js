// The slope grid of the LAND window as numbers: the cells of kfdp.land.cells, the ground at or over a limit as outlines,
// and the sums the model and the pictures do on a place or an outline.
// Numbers in, numbers out. No page, no telemetry. A place is [x, y].

import { DEG, clamp } from "./maths.js";
import { outlinesOver } from "./outlines.js";

/** The slope of every cell in whole degrees, from the text of kfdp.land.cells: 0-9, then a-z for 10 to 35. */
export function readCells(text) {
  return Array.from(text, (cell) => parseInt(cell, 36));
}

/**
 * The slope of the cell a place lies in, degrees. undefined outside the grid.
 * @param {number[]} place  east and north, in cells from the grid's south-west corner
 */
export function slopeAt(slopes, side, place) {
  const col = Math.floor(place[0]);
  const row = Math.floor(place[1]);
  if (col < 0 || row < 0 || col >= side || row >= side) return undefined;
  return slopes[row * side + col];
}

/**
 * A place on the ground as a vessel sees it: from east and north to right and ahead.
 * @param {number} bearing  where the vessel's ahead points, degrees from north through east
 */
export function toVessel(place, bearing) {
  const cos = Math.cos(bearing * DEG);
  const sin = Math.sin(bearing * DEG);
  return [place[0] * cos - place[1] * sin, place[1] * cos + place[0] * sin];
}

/** The way back from toVessel(): from right and ahead to east and north. */
export function toGround(place, bearing) {
  const cos = Math.cos(bearing * DEG);
  const sin = Math.sin(bearing * DEG);
  return [place[0] * cos + place[1] * sin, place[1] * cos - place[0] * sin];
}

/**
 * The ground at or over a limit as closed outlines, by marching squares through the middles of the cells. An outline
 * runs between a steep cell and a neighbour that is not, and on the grid's edge where a steep cell touches it.
 * @param {number[]} slopes  whole degrees per cell, the rows from south to north, west to east in a row
 * @param {number} side  cells to a side
 * @param {number} limit  degrees
 * @returns {number[][][]} one list of places per outline: east and north, in cells from the grid's south-west corner
 */
export function steepOutlines(slopes, side, limit) {
  // Slopes come in whole degrees: half a degree under the first whole one that counts is over for exactly the cells that
  // are at or over the limit, and never equal to a cell.
  const level = Math.ceil(limit) - 0.5;
  // One sample per cell, and a ring of samples round the grid. A ring sample is as far under the level as its neighbour
  // in the grid is off it, so the line of a steep cell at the edge runs on the edge, and no line leaves the grid.
  const count = side + 2;
  const over = (row, col) => {
    const value = slopes[clamp(row - 1, 0, side - 1) * side + clamp(col - 1, 0, side - 1)] - level;
    const ring = row === 0 || col === 0 || row === count - 1 || col === count - 1;
    return ring ? -Math.abs(value) : value;
  };
  return outlinesOver(over, count, count, -0.5);
}

/** The area inside an outline, in the square of its unit. */
export function areaOf(outline) {
  let twice = 0;
  for (let i = 0; i < outline.length; i += 1) {
    const from = outline[i];
    const to = outline[(i + 1) % outline.length];
    twice += from[0] * to[1] - to[0] * from[1];
  }
  return Math.abs(twice) / 2;
}

/** True when a place lies inside an outline. */
export function holds(outline, place) {
  let inside = false;
  for (let i = 0; i < outline.length; i += 1) {
    const from = outline[i];
    const to = outline[(i + 1) % outline.length];
    // A line from the place to the right crosses this side: once more, and it has changed sides.
    const crosses = from[1] > place[1] !== to[1] > place[1];
    if (crosses && place[0] < from[0] + ((to[0] - from[0]) * (place[1] - from[1])) / (to[1] - from[1])) inside = !inside;
  }
  return inside;
}

/** The part of an outline at or past a line across: every place with y at least that. May come back empty. */
export function keepPast(outline, least) {
  const kept = [];
  for (let i = 0; i < outline.length; i += 1) {
    const from = outline[i];
    const to = outline[(i + 1) % outline.length];
    const fromIn = from[1] >= least;
    if (fromIn) kept.push(from);
    if (fromIn !== to[1] >= least) {
      const part = (least - from[1]) / (to[1] - from[1]);
      kept.push([from[0] + (to[0] - from[0]) * part, least]);
    }
  }
  return kept;
}

/**
 * The widest level cut through the ground inside a set of outlines, looked for on a set of rows: where a word fits.
 * An outline inside another is a hole in it, as steepOutlines() makes them.
 * @param {number[][][]} outlines
 * @param {number[]} rows  the y of each row to try
 * @param {(y: number) => number[]} within  the lowest and highest x a cut may reach on a row
 * @returns {{x: number, y: number, width: number}|null} the middle of the cut and its width. null: no row cuts an outline
 */
export function widestCut(outlines, rows, within) {
  let best = null;
  for (const y of rows) {
    const crossings = [];
    for (const outline of outlines) {
      for (let i = 0; i < outline.length; i += 1) {
        const from = outline[i];
        const to = outline[(i + 1) % outline.length];
        if (from[1] > y !== to[1] > y) crossings.push(from[0] + ((to[0] - from[0]) * (y - from[1])) / (to[1] - from[1]));
      }
    }
    crossings.sort((a, b) => a - b);
    const [low, high] = within(y);
    // Inside between the first crossing and the second, the third and the fourth, and so on.
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const from = Math.max(crossings[i], low);
      const to = Math.min(crossings[i + 1], high);
      if (to - from > (best === null ? 0 : best.width)) best = { x: (from + to) / 2, y, width: to - from };
    }
  }
  return best;
}
