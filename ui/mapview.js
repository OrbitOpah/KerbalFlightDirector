// The part of a body TRACK's map shows: the view of a zoom step round a place, whether a place is on it, the grid of the
// ground it is drawn from, and round numbers for its scales. Numbers in, numbers out. No page, no telemetry. Degrees: a
// longitude counts east, a latitude north.

import { fold } from "./groundtrack.js";
import { DEG, clamp } from "./maths.js";

// The steps of Zoom: the degrees of a great circle across the map, each with the step of the scales that fits it,
// degrees. The first is the whole body.
export const ZOOMS = [[360, 30], [180, 30], [90, 10], [45, 5], [22, 4], [11, 2], [5, 1]];
// The whole body from pole to pole with longitude 0 in the middle: the map of a flight.
export const WHOLE_VIEW = { whole: true, step: 360, west: -180, north: 90, lonSpan: 360, latSpan: 180, scale: 30 };
// The steps the scale of the longitudes can have, degrees.
const SCALE_STEPS = [1, 2, 4, 5, 10, 30, 90];
// A grid counts as going once round the body from this many degrees of longitude.
const ROUND_FROM_DEG = 359.9;
// The numbers of a grid are written to this many decimals of a degree, so the plugin's action reads them as they stand.
const GRID_DECIMALS = 6;

/**
 * The view of a zoom step round a place. It is true to shape at one latitude: a degree of longitude is drawn as long
 * against a degree of latitude as it is on the ground there. It never runs past a pole.
 * @param {number} step  degrees of a great circle across the map, one of ZOOMS but the first
 * @param {{lon: number, lat: number}} middle  the place in the middle of the map
 * @param {number} trueAt  the latitude the view is true to shape at
 * @param {number} shape  how many times as high as wide the map is
 * @returns {object} whole (false), step, west and north (its left and its upper edge, the longitude not folded), lonSpan
 *   and latSpan (the degrees across it and down it), and scale (the step of its scales, degrees)
 */
export function viewOf(step, middle, trueAt, shape) {
  const latSpan = step * shape;
  // Near a pole a degree of longitude is short on the ground: the map goes once round the body at the most.
  const lonSpan = step / Math.max(Math.cos(trueAt * DEG), step / 360);
  return {
    whole: false,
    step,
    west: middle.lon - lonSpan / 2,
    north: clamp(middle.lat + latSpan / 2, latSpan - 90, 90),
    lonSpan,
    latSpan,
    scale: ZOOMS.find(([across]) => across === step)[1],
  };
}

/**
 * True when a place is on a view with room round it.
 * @param {{across: number, down: number}} room  the shares of half the view the place may be from its middle, each way
 */
export function holds(view, place, room) {
  const east = fold(place.lon - (view.west + view.lonSpan / 2));
  const north = place.lat - (view.north - view.latSpan / 2);
  return Math.abs(east) <= room.across * view.lonSpan / 2 && Math.abs(north) <= room.down * view.latSpan / 2;
}

/**
 * The grid of the ground a view is drawn from: the view and a margin on every side. Its cells are square in degrees and
 * as many as a view at the equator has: wider where a degree of longitude is drawn shorter, as near a pole.
 * @param {number} across  the cells across a view at the equator
 * @param {number} margin  the share of the view the grid reaches past it on every side
 * @returns {{south: number, west: number, rows: number, cols: number, step: number}} as kfdp.track.grid takes it
 */
export function gridFor(view, across, margin) {
  const round = (degrees) => Number(degrees.toFixed(GRID_DECIMALS));
  // Rounded down, so the cells never add up to more than the plugin takes: 360 degrees round, and up to a pole.
  const down = (degrees) => Math.floor(degrees * 10 ** GRID_DECIMALS) / 10 ** GRID_DECIMALS;
  const wide = view.lonSpan * (1 + 2 * margin);
  const high = view.latSpan * (1 + 2 * margin);
  const cell = view.step / across / Math.sqrt(view.step / view.lonSpan);
  // A grid as wide as the body goes once round it exactly, so its two ends meet.
  const cols = wide >= 360 ? Math.ceil(360 / cell) : Math.max(Math.floor(wide / cell), 1);
  const step = down(wide >= 360 ? 360 / cols : cell);
  const middle = view.north - view.latSpan / 2;
  const south = round(Math.max(middle - high / 2, -90));
  const rows = Math.max(Math.floor((Math.min(middle + high / 2, 90) - south) / step), 1);
  return { south, west: round(view.west + view.lonSpan / 2 - cols * step / 2), rows, cols, step };
}

/** True when two grids are the same, as gridFor() writes their numbers. */
export function sameGrid(one, other) {
  const near = (a, b) => Math.abs(a - b) < 10 ** -GRID_DECIMALS;
  const numbers = ["south", "west", "step"].every((name) => near(one[name], other[name]));
  return one.rows === other.rows && one.cols === other.cols && numbers;
}

/** True when a grid reaches all round a view, to a cell: at a pole its last row can end short of it. */
export function covers(grid, view) {
  const wide = grid.cols * grid.step;
  const east = fold(view.west + view.lonSpan / 2 - (grid.west + wide / 2));
  const sideways = wide >= ROUND_FROM_DEG || Math.abs(east) + view.lonSpan / 2 <= wide / 2 + grid.step;
  return sideways && grid.south - grid.step <= view.north - view.latSpan && grid.south + (grid.rows + 1) * grid.step >= view.north;
}

/** The largest of 1, 2 and 5 times a power of ten that is no more than a value above 0. */
export function roundUnder(value) {
  const ten = 10 ** Math.floor(Math.log10(value) + 1e-9);
  return [5, 2, 1].find((times) => times * ten <= value * (1 + 1e-9)) * ten;
}

/** The smallest of 1, 2 and 5 times a power of ten that is no less than a value above 0. */
export function roundOver(value) {
  const ten = 10 ** Math.floor(Math.log10(value) + 1e-9);
  return ([1, 2, 5].find((times) => times * ten >= value * (1 - 1e-9)) ?? 10) * ten;
}

/**
 * The step of the scale of the longitudes: that of the latitudes, or the first wider one whose numbers stand apart.
 * @param {number} wide  the map, px
 * @param {number} apart  the px two numbers of the scale are apart at the least
 */
export function lonScaleOf(view, wide, apart) {
  const perDegree = wide / view.lonSpan;
  return SCALE_STEPS.find((step) => step >= view.scale && step * perDegree >= apart) ?? SCALE_STEPS[SCALE_STEPS.length - 1];
}
