// The pictures of the ENTRY window: the slice through the air along the flight, with the ground curved and the height
// stretched, the line of the vessel through it, the rim of entry angles and the marks on it, and the controls.
// It draws from what reentry.js works out. Needs the layer "Entry" of the drawing.

import { RATE_MS } from "./constants.js";
import { glideTo, stopPicture } from "./glide.js";
import { clamp, DEG, TURN } from "./maths.js";
import { shortSpanText } from "./clock.js";
import * as reentry from "./reentry.js";
import { display, lineOf, partsOf, px, rectOf, set, setStyle, write } from "./svg.js";
import { themed } from "./theme.js";

// What the two pictures draw from.
const SLICE = "kfd.entry.slice";
const KEYS = "kfd.entry.keys";

// The air of each body, filled in faintly in its own colour. A body that is not in the list gets Kerbin's.
const AIR_COLOURS = {
  Kerbin: themed("#4d9dff", "fill"), Duna: themed("#c98a5a"), Eve: themed("#a070e0"), Jool: themed("#7fc24a"),
  Laythe: themed("#58c8c0"),
};
// A character is this wide, as a share of its font size: DejaVu Sans Mono.
const CHAR_WIDE = 0.602;

// The scale along the ground: the way between two ground marks of the drawing is one of these many km. The smallest
// that holds the dashed path ahead of 0 km, and never shorter than the picture is high in km, or the rim would lie flat.
const TICKS_KM = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
// The scale goes back down a step only when the smaller one would hold the path with this share to spare.
const TICK_DOWN_SHARE = 0.9;
// The lines ahead end this far short of the right edge, px. A vessel that keeps its place when its line leaves the air
// stands at the least this far inside the left one. With nothing ahead, a tick is about this share of the body's radius.
const AHEAD_GAP_PX = 30;
const BEHIND_GAP_PX = 40;
const TICK_OF_RADIUS = 1 / 3;
// A step of a scale or of the rim's end glides for this long, ms: over one update it would read as a jump.
const STEP_GLIDE_MS = 500;
const STEP_UPDATES = Math.round(STEP_GLIDE_MS / RATE_MS);
// A ground mark is this long, px. In one update the marks slide this far at the most, px: under half the way between
// two of them, so that a fast slide reads as one and not as marks that jump back.
const GROUND_TICK_PX = 7;
const SLIDE_MOST_PX = 28;
// The vessel's own scale behind 0 km is worked out from its way to 0 km only while that is longer than this, km.
const BEHIND_LEAST_KM = 0.001;
// Two scales are the same picture when they agree to this many digits: what stands still is not laid out again.
const SCALE_DIGITS = 6;
// The height scale stands this far from the left edge, px along the ground, and the words on the top of the air this far.
const HEIGHT_AT_PX = 52;
const TOP_WORD_AT_PX = 92;
const HEIGHT_TICK_PX = 6;
// A mark of the height scale is left out when it would stand this far above the top of the scale, px.
const HEIGHT_OVER_PX = 0.5;
// The height scale has about this many steps up to the top of the air. A step this near the top, as a share of a step,
// gets no mark of its own.
const HEIGHT_STEPS = 3.5;
const HEIGHT_NEAR_TOP = 0.3;
// A body without air shows this share more than the vessel's height, km, and at the least this share of its radius.
// It goes back down only when the vessel is under the third number as a share of the top.
const BARE_ROOM = 1.25;
const BARE_LEAST_OF_RADIUS = 1 / 40;
const BARE_DOWN_UNDER = 0.3;
// Text sits this far under the middle of its line, px, so that it reads as centred on a place.
const TEXT_DROP_PX = 5;

// The rim: a mark at every one of these many degrees, a longer one with its number at every second number, for a rim
// that ends at the first one. Marks closer than the gap, px, are left out: steep angles crowd at the bottom.
const RIM_STEPS = { 9: [1, 2], 20: [1, 4], 45: [5, 10], 90: [5, 15] };
// The rim ends at the first of its ends that holds what it has to show with this much to spare, and the dashed path
// where it crosses the rim. It goes back to a shorter one only when that holds both with the share to spare.
const RIM_ENDS = Object.keys(RIM_STEPS).map(Number);
const RIM_SPARE = 1.1;
const RIM_DOWN_SHARE = 0.9;
const RIM_MARK_PX = 5;
const RIM_MARK_LONG_PX = 9;
const RIM_NUMBER_PX = 23;
const RIM_MARK_GAP_PX = 3;
// A number of the rim would stand on the one before it when it is closer than this both ways, px.
const RIM_NUMBER_WIDE_PX = 30;
const RIM_NUMBER_HIGH_PX = 16;
// A mark or a number of the rim is left out this near the ground and the right edge, px.
const RIM_KEEP_GROUND_PX = 6;
const RIM_KEEP_EDGE_PX = 8;
// The needle reaches from this far inside the rim to this far outside it, px.
const NEEDLE_IN_PX = 16;
const NEEDLE_OUT_PX = 10;
// The rim's arc and its wedges are drawn in pieces of this turn on the screen, rad, and the top of the air along a
// band in pieces of this many px.
const RIM_PIECE = 0.04;
const TOP_PIECE_PX = 25;
// "lands from here" shows when its line meets the rim this far under the top of the air, px: nearer, the two read as one.
const LANDS_OFF_PX = 10;
// Its leader starts this far outside the rim, px, bends this far out and runs this far to the right. Its words start
// this far behind the leader's end.
const LANDS_FOOT_PX = 4;
const LANDS_KNEE_PX = 44;
const LANDS_SHELF_PX = 12;
const LANDS_WORD_PX = 5;
// A number of the rim gives way to the leader where it comes this near, px, looked at this many px along the leader.
const LANDS_KEEP_PX = 3;
const LANDS_LOOK_PX = 10;

// Where the word of a mark on the path may stand, px from its mark: to the right, to the left where the right is taken,
// and then raised or lowered on either side. Each as x, y of the middle of its line, and the side it is anchored at.
const MARK_WORD_AT = [[13, 0, "start"], [-13, 0, "end"], [10, -14, "start"], [-10, -14, "end"], [10, 14, "start"], [-10, 14, "end"]];
// A word is this high around the middle of its line, px, and a mark keeps this much free around its middle.
const MARK_WORD_HIGH_PX = 16;
const MARK_KEEP_PX = 7;
// The path counts as running through a word where it comes further inside the word's box than the first number, px,
// looked at every so many px along it: the dark edge round a word keeps it readable on a line that only touches it.
const PATH_INSIDE_PX = 4;
const PATH_LOOK_PX = 5;

// A text beside a mark keeps this far from the edges of the picture, px.
const TEXT_KEEP_PX = 4;
// How far a text reaches under its line, as a share of its size.
const TEXT_BELOW_LINE = 0.25;

// A point of a line is left out when it is closer than this to the one before it, px.
const POINT_GAP_PX = 1.5;
// The line above the air is drawn in pieces of about this many px.
const CONIC_PIECE_PX = 4;
// The dashed path and the line after a pass glide as this many points each, spread evenly along what the picture shows
// of them.
const PATH_POINTS = 48;
const AFTER_POINTS = 24;
// A scene has room for the places of this many marks on the dashed path: the drawing has three.
const PATH_MARKS = 3;
// The numbers that make the moving part of the picture, by their place in a scene.
const SCENE = {
  // The vessel: across the picture in px, measured along the ground, and its height in km.
  x: 0, up: 1,
  // px per km along the ground and up, where the rim ends in degrees, and how far the ground's marks have slid in px.
  scale: 2, rise: 3, most: 4, slide: 5,
  // On the rim, degrees: the needle, the two ends of the band and the angle that lands.
  needle: 6, low: 7, high: 8, lands: 9,
  // The conic of the line above the air.
  wide: 10, ecc: 11, at: 12, to: 13,
  // From here on, each as km along and km up: the marks on the dashed path in the order the drawing has them, the points
  // of that path, and those of the line after a pass.
  marks: 14, path: 14 + 2 * PATH_MARKS, after: 14 + 2 * PATH_MARKS + 2 * PATH_POINTS,
};
const SCENE_SIZE = SCENE.after + 2 * AFTER_POINTS;

/** The round number at or under a rough one: 1, 2 or 5 times a power of ten. */
function niceStep(rough) {
  const power = 10 ** Math.floor(Math.log10(rough));
  const lead = rough / power;
  return (lead >= 5 ? 5 : lead >= 2 ? 2 : 1) * power;
}

/** The same kind of round number at or over a rough one. */
function niceOver(rough) {
  const under = niceStep(rough);
  if (under >= rough) return under;
  const lead = Math.round(under / 10 ** Math.floor(Math.log10(under)));
  return under * (lead === 2 ? 2.5 : 2);
}

/** A place over the ground: so many px across the picture, measured along the ground, and so many km up. */
function above(view, x, up) {
  const turn = (x - view.middle) / view.curve;
  const far = view.curve + up * view.pxUp;
  return [view.middle + far * Math.sin(turn), view.centreY - far * Math.cos(turn)];
}

/**
 * A place of the slice on the screen, at the scales the picture stands at.
 * @param {number} along  km along the ground from 0 km. Behind 0 km the ground has the vessel's own scale
 * @param {number} up  km over the ground
 * @returns {number[]} [x, y] in px of the window's body
 */
function place(view, along, up) {
  return above(view, view.zeroX + along * (along < 0 ? view.behindPerKm : view.pxPerKm), up);
}

/** The points of a line in km as a path, without the ones that would fall on top of each other. */
function pathOf(view, points) {
  const kept = [];
  for (const [along, up] of points) {
    const at = place(view, along, up);
    const last = kept[kept.length - 1];
    if (last === undefined || Math.hypot(at[0] - last[0], at[1] - last[1]) >= POINT_GAP_PX) kept.push(at);
  }
  return kept.length < 2 ? "" : lineOf(kept);
}

/**
 * A line in km as a fixed number of points, spread evenly along it on the screen, so that it can glide to the next one.
 * Only as far as the picture shows it.
 * @returns {number[]} km along, km up, km along, ... NaN for a line that is not there
 */
function spread(view, points, count) {
  const places = [];
  for (const [along, up] of points) {
    const at = place(view, along, up);
    places.push(at);
    // One point past the edge, so that the line reaches it.
    if (places.length > 1 && (at[0] < view.left || at[0] > view.right || at[1] < view.roof)) break;
  }
  if (places.length < 2) return new Array(2 * count).fill(NaN);
  const far = [0];
  for (let i = 1; i < places.length; i += 1) {
    far.push(far[i - 1] + Math.hypot(places[i][0] - places[i - 1][0], places[i][1] - places[i - 1][1]));
  }
  const out = [];
  let next = 1;
  for (let n = 0; n < count; n += 1) {
    const want = far[far.length - 1] * n / (count - 1);
    while (next < far.length - 1 && far[next] < want) next += 1;
    const span = far[next] - far[next - 1];
    const share = span > 0 ? (want - far[next - 1]) / span : 0;
    const [from, to] = [points[next - 1], points[next]];
    out.push(from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share);
  }
  return out;
}

/**
 * The path through the points a scene holds from a place on.
 * @param {boolean} backward  draws it from its far end, so that its dashes stand still there
 */
function scenePath(view, scene, from, count, backward) {
  if (!Number.isFinite(scene[from])) return "";
  const places = [];
  for (let n = 0; n < count; n += 1) places.push(place(view, scene[from + 2 * n], scene[from + 2 * n + 1]));
  return lineOf(backward ? places.reverse() : places);
}

/**
 * Picks the scale along the ground, the km between two ground marks of the drawing: by the dashed path alone, and not
 * by where the vessel is. It keeps the one in use while that still serves, and in the air it changes nothing.
 * @param {number} ceiling  the height the picture shows as its full scale, km
 */
function tickFor(view, slice, ceiling) {
  const least = niceOver(ceiling);
  const now = view.laid.body === slice.body ? view.laid.tick : undefined;
  if (now !== undefined && slice.falls) return now;
  if (slice.reach === undefined || !(slice.reach > 0)) return Math.max(least, niceStep(slice.radius * TICK_OF_RADIUS));

  // The room right of 0 km for the path, in ticks.
  const ahead = (view.right - AHEAD_GAP_PX - view.zeroAt[slice.zero]) / view.tickPx;
  const holds = (tick, share) => slice.reach <= share * ahead * tick;
  const fits = TICKS_KM.find((tick) => tick >= least && holds(tick, 1)) ?? TICKS_KM[TICKS_KM.length - 1];
  // The scale in use stays while it holds the path, until a smaller one would hold it with room to spare.
  if (now !== undefined && view.laid.reached && fits < now && holds(now, 1)) {
    const under = TICKS_KM[TICKS_KM.indexOf(now) - 1];
    if (under !== undefined && !holds(under, TICK_DOWN_SHARE)) return now;
  }
  return fits;
}

/** The height the picture shows as its full scale, km: the top of the air, or over a body without air a round number. */
function ceilingFor(view, slice) {
  if (slice.top > 0) return slice.top;
  const least = niceStep(slice.radius * BARE_LEAST_OF_RADIUS);
  const now = view.laid.ceiling;
  const up = slice.vessel[1];
  if (view.laid.body === slice.body && now !== undefined && up <= now / BARE_ROOM && up >= BARE_DOWN_UNDER * now) return now;
  return Math.max(least, niceOver(up * BARE_ROOM));
}

/** A mark of the ground as its two ends on the screen, px. x: where it stands across the picture, px along the ground. */
function groundMark(view, x) {
  const turn = (x - view.middle) / view.curve;
  const [atX, atY] = above(view, x, 0);
  return [[atX, atY], [atX - Math.sin(turn) * GROUND_TICK_PX, atY + Math.cos(turn) * GROUND_TICK_PX]];
}

/** A place of a 1 px line: on the half pixel, so that the line is sharp. */
function sharp(at) {
  return Math.round(at - 0.5) + 0.5;
}

/** Draws the ground's marks: a fixed way apart on the screen, and slid along the ground by so many px. */
function layGround(view, slide) {
  const first = view.zeroAt.entry + slide % view.tickPx;
  const marks = [];
  for (let x = first - Math.ceil((first - view.left) / view.tickPx) * view.tickPx; x <= view.right; x += view.tickPx) {
    marks.push(lineOf(groundMark(view, x)));
  }
  set(view.groundTicks, "d", marks.join(""));
}

/**
 * Lays the height scale out for a body: a mark at every step up to the ceiling, and the air with its top. While a step
 * of the scale glides, the marks that the picture does not reach yet are left out.
 */
function layHeights(view, slice) {
  const air = slice.top > 0;
  display(view.air, air);
  display(view.top, air);
  display(view.topWord, air);
  if (air) setStyle(view.air, "fill", AIR_COLOURS[slice.body] ?? AIR_COLOURS.Kerbin);

  const step = niceStep(view.ceiling / HEIGHT_STEPS);
  const heights = [];
  for (let height = 0; height < view.ceiling - step * HEIGHT_NEAR_TOP; height += step) heights.push(height);
  heights.push(view.ceiling);
  // The scale stands on one line from the body's centre, at a fixed place of the picture.
  const turn = (view.left + HEIGHT_AT_PX - view.middle) / view.curve;
  const out = [Math.sin(turn), -Math.cos(turn)];
  const along = [Math.cos(turn), Math.sin(turn)];
  const at = (height) => {
    const far = view.curve + height * view.pxUp;
    return [view.middle + far * out[0], view.centreY + far * out[1]];
  };
  const marks = [];
  let used = 0;
  for (const height of heights) {
    if (height * view.pxUp > view.airPx + HEIGHT_OVER_PX) continue;
    const [x, y] = at(height);
    marks.push(`M${px(x - along[0] * HEIGHT_TICK_PX)},${px(y - along[1] * HEIGHT_TICK_PX)}L${px(x)},${px(y)}`);
    const number = view.heightNumbers[used];
    if (height === 0 || number === undefined) continue;
    set([number], "x", px(x - HEIGHT_TICK_PX - 4));
    set([number], "y", px(y + TEXT_DROP_PX));
    write([number], String(Number(height.toPrecision(3))));
    used += 1;
  }
  const foot = at(0);
  // The line stands as high as the picture, also while a step of the scale glides.
  const head = at(view.airPx / view.pxUp);
  set(view.heightLine, "d", `M${px(foot[0])},${px(foot[1])}L${px(head[0])},${px(head[1])}${marks.join("")}`);
  view.heightNumbers.forEach((number, index) => display([number], index < used));
  set(view.heightUnit, "x", px(head[0] - 16));
  set(view.heightUnit, "y", px(head[1] - 13));
}

/** The angle on the screen of a true angle under the horizon in degrees, rad. */
function seenAngle(view, degrees) {
  // The height is stretched against the way along the ground, and an angle on the screen with it.
  return Math.atan(Math.tan(Math.min(degrees, 89.9) * DEG) * view.pxUp / view.pxPerKm);
}

/** A place round the entry: so many px from it, at an angle on the screen under the local level, rad. */
function roundEntry(view, seen, far) {
  const cos = Math.cos(seen);
  const sin = Math.sin(seen);
  const { entry, entryAlong, entryDown } = view;
  return [entry[0] + (cos * entryAlong[0] + sin * entryDown[0]) * far, entry[1] + (cos * entryAlong[1] + sin * entryDown[1]) * far];
}

/** A place on a ray of the rim: so many px from the entry, at a true angle under the horizon in degrees. */
function onRim(view, degrees, far) {
  return roundEntry(view, seenAngle(view, degrees), far);
}

/** The rim between two angles on the screen, rad, as points a small turn apart: a round arc at any stretch. */
function arcPoints(view, start, end) {
  const pieces = Math.max(1, Math.ceil(Math.abs(end - start) / RIM_PIECE));
  const points = [];
  for (let piece = 0; piece <= pieces; piece += 1) points.push(roundEntry(view, start + (end - start) * piece / pieces, view.rimPx));
  return points;
}

/** The rim between two true angles in degrees. */
function rimPoints(view, from, to) {
  return arcPoints(view, seenAngle(view, from), seenAngle(view, to));
}

/** The top of the air from the entry out to the rim, as points: the upper edge of a band that begins there. */
function topEdge(view) {
  const pieces = Math.ceil(view.rimPx / TOP_PIECE_PX);
  const points = [];
  for (let piece = 0; piece <= pieces; piece += 1) {
    const far = view.rimPx * piece / pieces;
    // A chord of the air's round top lies under the level at the entry by the angle its half length is seen at.
    points.push(roundEntry(view, Math.asin(far / (2 * (view.curve + view.airPx))), far));
  }
  return points;
}

/** A wedge of the rim between two angles, as a closed path from the entry. */
function wedgeOf(view, from, to) {
  return `${lineOf([view.entry, ...rimPoints(view, from, to)])}Z`;
}

/**
 * Lays the rim's arc out, with its marks and their numbers. The arc and its first mark begin at the top of the air.
 * @param {number} most  where the arc ends now, degrees
 * @param {number} end  the end of RIM_ENDS the rim is laid out for: it has the marks and the numbers of that one
 */
function layRimMarks(view, most, end) {
  const [each, numbered] = RIM_STEPS[end];
  set(view.rimArc, "d", lineOf(arcPoints(view, view.rimTop, seenAngle(view, most))));

  const marks = [];
  let used = 0;
  let lastMark;
  let lastNumber;
  let crowded = false;
  const apart = (a, b) => (b === undefined ? Infinity : Math.hypot(a[0] - b[0], a[1] - b[1]));
  for (let degrees = 0; degrees <= most; degrees += each) {
    const long = degrees % numbered === 0;
    const seen = degrees === 0 ? view.rimTop : seenAngle(view, degrees);
    // An angle so shallow that it would stand above the top of the air has no mark.
    if (degrees > 0 && seen <= view.rimTop) continue;
    const from = roundEntry(view, seen, view.rimPx);
    const to = roundEntry(view, seen, view.rimPx + (long ? RIM_MARK_LONG_PX : RIM_MARK_PX));
    const turn = (to[0] - view.middle) / view.curve;
    const ground = view.centreY - view.curve * Math.cos(turn);
    if (!(to[1] < ground - RIM_KEEP_GROUND_PX && to[0] < view.right - RIM_KEEP_EDGE_PX)) continue;
    if (!long && apart(from, lastMark) < RIM_MARK_GAP_PX) continue;
    lastMark = from;
    marks.push(`M${px(from[0])},${px(from[1])}L${px(to[0])},${px(to[1])}`);

    const number = view.rimNumbers[used];
    const at = onRim(view, degrees, view.rimPx + RIM_NUMBER_PX);
    if (!long || degrees === 0 || number === undefined || crowded) continue;
    // From the first number that would stand on the one before it, the marks go on without numbers.
    crowded = lastNumber !== undefined && Math.abs(at[0] - lastNumber[0]) < RIM_NUMBER_WIDE_PX &&
      Math.abs(at[1] - lastNumber[1]) < RIM_NUMBER_HIGH_PX;
    if (crowded) continue;
    lastNumber = at;
    view.rimNumberAt[used] = at;
    set([number], "x", px(at[0]));
    set([number], "y", px(at[1] + TEXT_DROP_PX));
    write([number], `${degrees}°`);
    used += 1;
  }
  set(view.rimMarks, "d", marks.join(""));
  view.rimNumbers.forEach((number, index) => display([number], index < used));
  view.rimUsed = used;
  view.rimHidden = [];
}

/** True when two boxes share a place. Each as left, top, right, bottom in px. */
function overlap(a, b) {
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

/**
 * What the rim's numbers in use cover, each as left, top, right, bottom in px.
 * @param {boolean} shownOnly  true leaves out the ones that are hidden now
 */
function rimNumberBoxes(view, shownOnly) {
  const boxes = view.rimNumberAt.slice(0, view.rimUsed).map(([x, y]) => (
    [x - RIM_NUMBER_WIDE_PX / 2, y - RIM_NUMBER_HIGH_PX / 2, x + RIM_NUMBER_WIDE_PX / 2, y + RIM_NUMBER_HIGH_PX / 2]));
  return shownOnly ? boxes.filter((box, index) => !view.rimHidden.includes(index)) : boxes;
}

/**
 * Hides the rim's numbers that a text, a line or a mark stands on, and shows them again when it is gone.
 * @param {number[][]} boxes  what stands there, each as left, top, right, bottom in px
 */
function clearRimNumbers(view, boxes) {
  const under = [];
  rimNumberBoxes(view, false).forEach((number, index) => {
    if (boxes.some((box) => overlap(number, box))) under.push(index);
  });
  if (under.join() === view.rimHidden.join()) return;
  view.rimHidden = under;
  view.rimNumbers.forEach((number, index) => display([number], index < view.rimUsed && !under.includes(index)));
}

/**
 * "lands from here": a line of the band's kind at the shallowest angle that lands, and its words on a leader. Notes
 * what they cover, for the rim's numbers and for the words of other marks.
 * @param {number|undefined} lands  that angle in degrees, undefined for none
 */
function layLands(view, lands) {
  const seen = lands === undefined ? 0 : seenAngle(view, lands);
  const shown = lands !== undefined && (seen - view.rimTop) * view.rimPx >= LANDS_OFF_PX;
  display(view.rimLands, shown);
  view.landsLeader = [];
  view.landsWords = [];
  view.landsRoom = false;
  if (!shown) return;
  set(view.rimLandsLine, "d", lineOf([view.entry, roundEntry(view, seen, view.rimPx)]));

  const foot = roundEntry(view, seen, view.rimPx + LANDS_FOOT_PX);
  const knee = roundEntry(view, seen, view.rimPx + LANDS_KNEE_PX).map(sharp);
  const shelf = [knee[0] + LANDS_SHELF_PX, knee[1]];
  // No room for the words this near the ground: the line stands without them.
  const ground = view.centreY - view.curve * Math.cos((knee[0] - view.middle) / view.curve);
  view.landsRoom = knee[1] < ground - RIM_NUMBER_HIGH_PX;
  if (!view.landsRoom) return;
  set(view.rimLandsLeader, "d", lineOf([foot, knee, shelf]));
  const x = shelf[0] + LANDS_WORD_PX;
  set(view.rimLandsWord, "x", px(x));
  set(view.rimLandsWord, "y", px(shelf[1] + TEXT_DROP_PX));
  for (let far = LANDS_FOOT_PX; far <= LANDS_KNEE_PX; far += LANDS_LOOK_PX) {
    const [atX, atY] = roundEntry(view, seen, view.rimPx + far);
    view.landsLeader.push([atX - LANDS_KEEP_PX, atY - LANDS_KEEP_PX, atX + LANDS_KEEP_PX, atY + LANDS_KEEP_PX]);
  }
  view.landsWords = [[knee[0], shelf[1] - MARK_WORD_HIGH_PX / 2, x + view.landsWide, shelf[1] + MARK_WORD_HIGH_PX / 2]];
}

/** The rim from the top of the air down to a true angle in degrees, as a closed path: its upper edge is the air's top. */
function fromTop(view, to) {
  return `${lineOf([...topEdge(view), ...arcPoints(view, view.rimTop, seenAngle(view, to))])}Z`;
}

/**
 * Lays the rim out as a scene has it: its arc with the marks, the zone the vessel burns in, on it the band it holds
 * at, and the angle that lands.
 */
function layRim(view, scene) {
  const most = scene[SCENE.most];
  const low = scene[SCENE.low];
  const high = Math.min(scene[SCENE.high], most);
  layRimMarks(view, most, view.laid.most);

  // The zone it burns in is the whole rim, and the band lies on it.
  const whole = fromTop(view, most);
  set(view.rimBurnGround, "d", whole);
  set(view.rimAmber, "d", whole);
  set(view.rimRed, "d", whole);
  // A band that begins at the top of the air has the air's top as its upper edge, and not a ray of its own. One that
  // ends above where the air's top leaves the rim is too thin to draw.
  const seen = low < most && (low > 0 || seenAngle(view, high) > view.rimTop);
  display(view.rimGreen, seen);
  set(view.rimGreen, "d", !seen ? "" : low === 0 ? fromTop(view, high) : wedgeOf(view, low, high));
  // The edges of the band that are rays from the entry.
  const rays = seen ? [low, high].filter((angle) => angle > 0).map((angle) => lineOf([view.entry, onRim(view, angle, view.rimPx)])) : [];
  set(view.rimEdges, "d", rays.join(""));
  const lands = scene[SCENE.lands];
  layLands(view, seen && lands < most ? lands : undefined);
}

/**
 * Picks what the picture is laid out for: the body, the height it shows, the scale along the ground, and the side of
 * 0 km the vessel is on.
 * @returns {string|undefined} the side it was on before. undefined: the picture starts anew, and nothing glides
 */
function lay(view, slice) {
  const ceiling = ceilingFor(view, slice);
  const tick = tickFor(view, slice, ceiling);
  const side = slice.zero === "vessel" ? "vessel" : slice.vessel[0] < 0 ? "behind" : "past";
  const { body, side: was, most } = view.laid;
  // The vessel goes on from above the air into it, and keeps its place when its line turns into the air or out of it.
  const sides = was === side || was === "behind" || (was === "vessel" && side === "behind");
  const goesOn = body === slice.body && sides && !slice.leapt;
  view.ceiling = ceiling;
  view.goal = { scale: view.tickPx / tick, rise: view.airPx / ceiling };
  view.laid = { body: slice.body, tick, ceiling, side, most: goesOn ? most : undefined, reached: slice.reach !== undefined };
  return goesOn ? was : undefined;
}

/**
 * Where the vessel stands across the picture, px. Behind 0 km it has a scale of its own, and a burn changes that scale
 * in place of the vessel's place: it stays where it is while the entry moves over the ground, and still gets there in time.
 * @param {string|undefined} was  from lay()
 * @returns {number|undefined} undefined: it cannot go on from where it is drawn
 */
function vesselX(view, slice, was) {
  const entryX = view.zeroAt.entry;
  const drawn = view.drawn?.[SCENE.x];
  if (was === undefined) {
    view.restX = view.zeroAt.vessel;
    view.ownPerKm = undefined;
  }
  if (slice.zero === "vessel") {
    // Its line left the air: it stays where it stands, while that is inside the picture.
    if (was === "behind") {
      if (!(drawn >= view.left + BEHIND_GAP_PX && drawn <= entryX)) return undefined;
      view.restX = drawn;
    }
    return view.restX;
  }
  const [along] = slice.vessel;
  if (along >= 0) return entryX + along * view.goal.scale;

  // Its line turned into the air: the scale that leaves it where it stands. Later: what coasting does not explain of
  // its way to 0 km changes the scale, and not its place.
  const far = -along;
  if (was === "vessel") view.ownPerKm = (entryX - (Number.isFinite(drawn) ? drawn : view.restX)) / far;
  else if (view.ownPerKm === undefined) view.ownPerKm = view.goal.scale;
  else view.ownPerKm *= (far - slice.moved) / far;
  return view.ownPerKm > 0 && Number.isFinite(view.ownPerKm) ? entryX - far * view.ownPerKm : undefined;
}

/**
 * The next value of a number of a scene that goes to its goal in a step of STEP_GLIDE_MS: from where it is drawn, so
 * far that it gets there in time. Without one drawn it is at its goal.
 * @param {number} index  its place in a scene
 */
function toward(view, index, goal) {
  const from = view.drawn?.[index];
  if (!Number.isFinite(from)) {
    view.steps[index] = undefined;
    return goal;
  }
  if (view.steps[index]?.goal !== goal) view.steps[index] = { goal, left: STEP_UPDATES };
  const step = view.steps[index];
  const left = Math.max(1, step.left);
  step.left = left - 1;
  return from + (goal - from) / left;
}

/**
 * The angle on the screen under the level at the entry at which the dashed path crosses the rim, rad. 0 where it does
 * not start at the entry, or ends inside the rim.
 */
function pathOnRim(view, slice) {
  if (slice.falls) return 0;
  let inside;
  for (const [along, up] of slice.path) {
    const [x, y] = place(view, along, up);
    const off = [x - view.entry[0], y - view.entry[1]];
    const far = Math.hypot(off[0], off[1]);
    if (far >= view.rimPx && inside !== undefined) {
      const share = (view.rimPx - inside.far) / (far - inside.far);
      const at = [inside.off[0] + (off[0] - inside.off[0]) * share, inside.off[1] + (off[1] - inside.off[1]) * share];
      const [along0, along1] = view.entryAlong;
      const [down0, down1] = view.entryDown;
      return Math.atan2(at[0] * down0 + at[1] * down1, at[0] * along0 + at[1] * along1);
    }
    inside = { off, far };
  }
  return 0;
}

/**
 * Picks where the rim ends, degrees: the first end that holds what the rim has to show and the dashed path where it
 * crosses the rim. In the air it stays as it is.
 */
function rimEndFor(view, slice) {
  const now = view.laid.most;
  if (slice.falls && now !== undefined) return now;
  const pathAt = pathOnRim(view, slice);
  const holds = (end, share) => share * end >= RIM_SPARE * slice.rim.need && share * seenAngle(view, end) >= pathAt;
  const fits = RIM_ENDS.find((end) => holds(end, 1)) ?? RIM_ENDS[RIM_ENDS.length - 1];
  // The end in use stays until the next shorter one would hold both with room to spare.
  if (now !== undefined && fits < now && !holds(RIM_ENDS[RIM_ENDS.indexOf(now) - 1], RIM_DOWN_SHARE)) return now;
  return fits;
}

/** Puts the rim's numbers into a scene: where it ends, the needle, the band and the angle that lands. */
function rimInto(view, slice, to) {
  const rim = slice.rim;
  view.laid.most = rimEndFor(view, slice);
  to[SCENE.most] = toward(view, SCENE.most, view.laid.most);
  to[SCENE.needle] = rim.now;
  if (rim.band !== undefined) [to[SCENE.low], to[SCENE.high]] = rim.band;
  if (rim.lands !== undefined) to[SCENE.lands] = rim.lands;
}

/**
 * Puts the lines into a scene: the dashed path and the line after a pass as their points, the marks on the path, and
 * the line above the air as its conic.
 */
function linesInto(view, slice, to) {
  spread(view, slice.path, PATH_POINTS).forEach((number, index) => {
    to[SCENE.path + index] = number;
  });
  view.pathMarks.slice(0, PATH_MARKS).forEach((mark, index) => {
    const found = slice.marks.find((one) => one.kind === mark.kind);
    if (found !== undefined) [to[SCENE.marks + 2 * index], to[SCENE.marks + 2 * index + 1]] = found.at;
  });
  spread(view, slice.after, AFTER_POINTS).forEach((number, index) => {
    to[SCENE.after + index] = number;
  });
  const orbit = slice.orbit;
  if (orbit === undefined) return;
  // The angle along the conic goes the short way round from the one that is drawn.
  const drawnAt = view.drawn?.[SCENE.at];
  const turns = Number.isFinite(drawnAt) ? Math.round((drawnAt - orbit.at) / TURN) * TURN : 0;
  to[SCENE.wide] = orbit.wide;
  to[SCENE.ecc] = orbit.ecc;
  to[SCENE.at] = orbit.at + turns;
  to[SCENE.to] = orbit.to === undefined ? NaN : orbit.to + turns;
}

/** px a change of 1 moves, per number of a scene: of a place, of a scale at the far end of what it shows, of an angle at the rim. */
function leversFor(view, slice) {
  const { scale, rise } = view.goal;
  const onRim = view.rimPx * DEG * rise / scale;
  const perRad = slice.radius * Math.max(scale, view.ownPerKm ?? 0);
  const levers = [];
  levers[SCENE.x] = 1;
  levers[SCENE.up] = rise;
  levers[SCENE.scale] = (view.right - view.left) / scale;
  levers[SCENE.rise] = view.airPx / rise;
  levers[SCENE.slide] = 1;
  for (const angle of [SCENE.most, SCENE.needle, SCENE.low, SCENE.high, SCENE.lands]) levers[angle] = onRim;
  levers[SCENE.wide] = rise;
  levers[SCENE.ecc] = slice.radius * rise;
  levers[SCENE.at] = perRad;
  levers[SCENE.to] = perRad;
  for (let index = SCENE.marks; index < SCENE_SIZE; index += 2) levers.push(scale, rise);
  return levers;
}

/**
 * The scene the newest numbers ask for. Where the picture starts anew it forgets what is drawn, so that nothing glides.
 * @returns {number[]} by the places of SCENE. NaN = that part is not there
 */
function sceneFor(view, slice) {
  let was = lay(view, slice);
  let x = vesselX(view, slice, was);
  if (x === undefined) {
    was = undefined;
    x = vesselX(view, slice, was);
  }
  if (was === undefined) view.drawn = null;

  // The path's points and the rim's end are worked out at the scales the picture is going to.
  const { scale, rise } = view.goal;
  view.pxPerKm = scale;
  view.behindPerKm = scale;
  view.pxUp = rise;
  view.zeroX = slice.zero === "vessel" ? x : view.zeroAt.entry;
  // The ground's marks slide the other way than the entry moves over the ground.
  view.slide += clamp(-slice.moved * scale, -SLIDE_MOST_PX, SLIDE_MOST_PX);

  const to = new Array(SCENE_SIZE).fill(NaN);
  to[SCENE.x] = x;
  to[SCENE.up] = slice.vessel[1];
  to[SCENE.scale] = toward(view, SCENE.scale, scale);
  to[SCENE.rise] = toward(view, SCENE.rise, rise);
  to[SCENE.slide] = view.slide;
  if (slice.rim !== undefined) rimInto(view, slice, to);
  linesInto(view, slice, to);
  view.levers = leversFor(view, slice);
  return to;
}

/**
 * Takes the scales of a scene: px per km along the ground and up, where 0 km stands, and the vessel's own scale
 * behind it.
 */
function takeScales(view, slice, scene) {
  const x = scene[SCENE.x];
  view.pxPerKm = scene[SCENE.scale];
  view.pxUp = scene[SCENE.rise];
  if (slice.zero === "vessel") {
    view.zeroX = x;
    view.behindPerKm = view.pxPerKm;
    return;
  }
  // While the vessel coasts, its own scale is the one that puts it where it is drawn. In the air it is the last one.
  const far = (scene[SCENE.to] - scene[SCENE.at]) * slice.radius;
  view.zeroX = view.zeroAt.entry;
  view.behindPerKm = far > BEHIND_LEAST_KM && x < view.zeroX ? (view.zeroX - x) / far : view.ownPerKm ?? view.pxPerKm;
}

/** Draws the way the vessel came, up to where it was an update ago, and notes where that line ends on the screen. */
function layFlown(view, slice) {
  const flown = slice.flown.map(([back, up]) => [slice.vessel[0] + back, up]);
  const last = flown[flown.length - 1];
  set(view.flown, "d", pathOf(view, flown));
  view.legFrom = last === undefined ? null : place(view, last[0], last[1]);
}

/** Moves the marks on the path to where a scene has them: they glide with the path, each with its word beside it. */
function moveMarks(view, scene) {
  view.pathMarks.slice(0, PATH_MARKS).forEach((mark, index) => {
    const along = scene[SCENE.marks + 2 * index];
    if (!Number.isFinite(along)) return;
    const [x, y] = place(view, along, scene[SCENE.marks + 2 * index + 1]);
    set(mark.el, "transform", `translate(${px(x)},${px(y)})`);
  });
}

/**
 * Lays out what stands still between two frames, where a scene has it at another place than it stands at: the height
 * scale, the ground's marks, the rim, the way the vessel came and the marks. view.fresh: the numbers are new.
 */
function layStill(view, slice, scene) {
  const still = view.still;
  const digits = (number) => number.toPrecision(SCALE_DIGITS);
  const scales = [view.zeroX, view.pxPerKm, view.behindPerKm, view.pxUp].map(digits).join(" ");
  const scaled = scales !== still.scales;
  const heights = `${slice.body} ${view.ceiling} ${digits(view.pxUp)}`;
  if (heights !== still.heights) layHeights(view, slice);
  if (scene[SCENE.slide] !== still.slide) layGround(view, scene[SCENE.slide]);

  const ends = [SCENE.most, SCENE.low, SCENE.high, SCENE.lands].map((index) => scene[index]);
  // A rim that just came has no place in the scene that is drawn: it is laid out at the first frame that has one.
  const there = slice.rim !== undefined && Number.isFinite(scene[SCENE.most]);
  const rim = there ? `${ends} ${view.laid.most} ${digits(view.pxPerKm)} ${digits(view.pxUp)}` : "";
  if (rim !== "" && rim !== still.rim) layRim(view, scene);
  if (scaled || view.fresh) layFlown(view, slice);
  if (scaled || view.fresh || rim !== still.rim) showMarks(view, slice);
  moveMarks(view, scene);
  view.still = { scales, heights, slide: scene[SCENE.slide], rim };
  view.fresh = false;
}

/**
 * The line above the air between two places on it, as points in km.
 * @param {number} zero  the place that lies at 0 km
 * @param {number} perRad  px on the screen for a rad round the body, where the line is drawn
 */
function conicPoints(slice, scene, from, to, zero, perRad) {
  const wide = scene[SCENE.wide];
  const ecc = scene[SCENE.ecc];
  const step = CONIC_PIECE_PX / perRad;
  const points = [];
  for (let nu = from; ; nu = Math.min(to, nu + step)) {
    const open = 1 + ecc * Math.cos(nu);
    // Past the far end of a path that does not close.
    if (open > 1e-6) points.push([(nu - zero) * slice.radius, wide / open - slice.radius]);
    if (nu >= to) break;
  }
  return points;
}

/** Draws the line above the air: from the vessel to where it meets the air, or as far ahead as the picture reaches. */
function drawAhead(view, slice, scene) {
  if (!Number.isFinite(scene[SCENE.wide])) return;
  const at = scene[SCENE.at];
  const meets = scene[SCENE.to];
  if (!Number.isFinite(meets)) {
    const perRad = slice.radius * view.pxPerKm;
    const ahead = at + Math.min(TURN, (view.right - view.zeroX + AHEAD_GAP_PX) / perRad);
    set(view.ahead, "d", pathOf(view, conicPoints(slice, scene, at, ahead, at, perRad)));
    return;
  }
  // Of a vessel that is far behind the left edge only the part the picture shows.
  const perRad = slice.radius * view.behindPerKm;
  const from = Math.max(at, meets - (view.zeroX - view.left + AHEAD_GAP_PX) / perRad);
  set(view.ahead, "d", pathOf(view, conicPoints(slice, scene, from, meets, meets, perRad)));
}

/**
 * Draws the picture at one set of numbers: what stands still where its place changed, and what moves: the vessel with
 * the last leg of the way it came, the needle, the path ahead and the line above the air. This runs at every frame of a glide.
 * @param {number[]} scene  by the places of SCENE. NaN = that part is not there
 */
function draw(view, slice, scene) {
  takeScales(view, slice, scene);
  layStill(view, slice, scene);
  const [x, y] = above(view, scene[SCENE.x], scene[SCENE.up]);
  set(view.vessel, "transform", `translate(${px(x)},${px(y)})`);
  // The flown line ends where the vessel was an update ago: from there to the vessel as it is drawn now.
  const leg = view.legFrom;
  set(view.behind, "d", leg === null ? "" : `M${px(leg[0])},${px(leg[1])}L${px(x)},${px(y)}`);
  set(view.path, "d", scenePath(view, scene, SCENE.path, PATH_POINTS, slice.falls));
  set(view.after, "d", scenePath(view, scene, SCENE.after, AFTER_POINTS, false));

  if (Number.isFinite(scene[SCENE.needle])) {
    const angle = Math.min(scene[SCENE.needle], scene[SCENE.most]);
    const from = onRim(view, angle, view.rimPx - NEEDLE_IN_PX);
    const to = onRim(view, angle, view.rimPx + NEEDLE_OUT_PX);
    set(view.needle, "d", `M${px(from[0])},${px(from[1])}L${px(to[0])},${px(to[1])}`);
  }
  drawAhead(view, slice, scene);
}

/** Puts the texts of the entry in place: its speed, its angle and the time to it. */
function showLabel(view, label) {
  display(view.label, label !== undefined);
  if (label === undefined) return;
  // A comma for thousands from five digits up, as everywhere on the page.
  write(view.labelSpeed, `ENTRY  ${label.speed >= 10000 ? label.speed.toLocaleString("en-US") : label.speed} m/s`);
  write(view.labelAngle, `${label.angle.toFixed(1)}°`);
  write(view.labelTime, shortSpanText(label.seconds));
}

/** The burn box: its word, and its number with the unit behind it, the two centred in the box. */
function showBurn(view, burn) {
  display(view.burn, burn !== undefined);
  if (burn === undefined) return;
  const number = String(burn.dv);
  write(view.burnWord, burn.word);
  write(view.burnNumber, number);
  // The number, a space and the three characters of the unit, around the middle of the box.
  const wide = view.burnSize * CHAR_WIDE;
  const end = view.burnMiddle + (number.length - 4) * wide / 2;
  set(view.burnNumber, "x", px(end, 1));
  set(view.burnUnit, "x", px(end + wide, 1));
}

/** "Vessel judged": shown while the vessel has a separation to come, with the mass and the leading part under its keys. */
function showJudged(view, judged) {
  display(view.judged, judged !== undefined);
  if (judged === undefined) return;
  write(view.judgedMass, judged.mass);
  write(view.judgedLead, judged.lead);
  // The leading part stands behind the mass, which is as wide as its digits.
  set(view.judgedLead, "x", px(view.judgedAt + judged.mass.length * view.judgedSize * CHAR_WIDE + view.judgedGap, 1));
}

/**
 * Writes a text beside a mark and moves it so that it stays in the picture.
 * @param {number} markX  the x of the mark the text belongs to, px. The text's own x is counted from there
 * @param {number} offset  where the text is anchored when there is room, px from the mark
 * @returns {number[] | undefined} the left and the right end of the text, px
 */
function writeBeside(view, els, text, markX, offset) {
  write(els, text);
  const [el] = els;
  if (el === undefined) return undefined;
  const wide = text.length * parseFloat(el.style.fontSize) * CHAR_WIDE;
  // From its anchor the text reaches this far to the left and to the right.
  const anchor = el.style.textAnchor;
  const left = anchor === "middle" ? wide / 2 : anchor === "end" ? wide : 0;
  const most = view.right - TEXT_KEEP_PX - (wide - left) - markX;
  const least = view.left + TEXT_KEEP_PX + left - markX;
  const x = Math.max(least, Math.min(most, offset));
  set(els, "x", px(x, 1));
  return [markX + x - left, markX + x - left + wide];
}

/**
 * The target on the ground: its mark, its name and the note under it.
 * @returns {number[][]} what it covers, each as left, top, right, bottom in px. Empty when it is not in the picture
 */
function showSite(view, site) {
  const at = site === undefined ? undefined : place(view, site.at, 0);
  const seen = at !== undefined && at[0] > view.left && at[0] < view.right;
  display(view.site, seen);
  if (!seen) return [];
  set(view.site, "transform", `translate(${px(at[0])},${px(at[1])})`);
  const name = writeBeside(view, view.siteName, site.name, at[0], view.siteOffset);
  const note = writeBeside(view, view.siteNote, view.siteNoteText, at[0], view.siteOffset);
  display(view.siteNote, site.aside);
  // Its texts, and its stem down to the ring on the ground.
  const [top, bottom] = view.siteLines;
  const ends = site.aside ? [name, note] : [name];
  const left = Math.min(at[0], ...ends.map((end) => end?.[0] ?? at[0]));
  const right = Math.max(at[0], ...ends.map((end) => end?.[1] ?? at[0]));
  return [
    [left, at[1] + top, right, at[1] + bottom],
    [at[0] - MARK_KEEP_PX, at[1] + top, at[0] + MARK_KEEP_PX, at[1] + MARK_KEEP_PX],
  ];
}

/**
 * With AEROBRAKE: the lowest point of the pass and where it leaves the air, each with its text.
 * @returns {{low: number[][], out: number[][]}} what the two texts cover, each as left, top, right, bottom in px
 */
function showPass(view, pass) {
  display(view.passLow, pass !== undefined);
  display(view.passOut, pass !== undefined);
  if (pass === undefined) return { low: [], out: [] };
  const low = place(view, pass.low[0], pass.low[1]);
  const out = place(view, pass.out[0], pass.out[1]);
  set(view.passLow, "transform", `translate(${px(low[0])},${px(low[1])})`);
  set(view.passOut, "transform", `translate(${px(out[0])},${px(out[1])})`);
  const lowEnds = writeBeside(view, view.passLowText, pass.lowText, low[0], 0);
  const outEnds = writeBeside(view, view.passOutText, pass.outText, out[0], view.passOutOffset);
  const box = (ends, at, [top, bottom]) => (ends === undefined ? [] : [[ends[0], at[1] + top, ends[1], at[1] + bottom]]);
  return { low: box(lowEnds, low, view.passLowLines), out: box(outEnds, out, view.passOutLines) };
}

/** True when a line through the points comes well inside a box. The line is looked at every few px. */
function runsThrough(line, [left, top, right, bottom]) {
  const box = [left + PATH_INSIDE_PX, top + PATH_INSIDE_PX, right - PATH_INSIDE_PX, bottom - PATH_INSIDE_PX];
  for (let index = 1; index < line.length; index += 1) {
    const [fromX, fromY] = line[index - 1];
    const [toX, toY] = line[index];
    const looks = Math.max(1, Math.ceil(Math.hypot(toX - fromX, toY - fromY) / PATH_LOOK_PX));
    for (let look = 0; look <= looks; look += 1) {
      const x = fromX + (toX - fromX) * look / looks;
      const y = fromY + (toY - fromY) * look / looks;
      if (x > box[0] && x < box[2] && y > box[1] && y < box[3]) return true;
    }
  }
  return false;
}

/**
 * Puts the marks on the path ahead in their places, without their words yet.
 * @returns {object[]} per mark in the picture: mark, its piece. at: where it stands, px. box: what it covers
 */
function placePathMarks(view, slice) {
  const seen = [];
  for (const mark of view.pathMarks) {
    const found = slice.marks.find((one) => one.kind === mark.kind);
    const at = found === undefined ? undefined : place(view, found.at[0], found.at[1]);
    const shown = at !== undefined && at[0] > view.left && at[0] < view.right && at[1] > view.roof;
    display(mark.el, shown);
    if (!shown) continue;
    set(mark.el, "transform", `translate(${px(at[0])},${px(at[1])})`);
    seen.push({ mark, at, box: [at[0] - MARK_KEEP_PX, at[1] - MARK_KEEP_PX, at[0] + MARK_KEEP_PX, at[1] + MARK_KEEP_PX] });
  }
  return seen;
}

/**
 * Gives each mark on the path its word at the first place of MARK_WORD_AT that is in the picture, free of what stands
 * there already and clear of the path itself. With no such place the mark stands without its word.
 * @param {object[]} seen  from placePathMarks()
 * @param {number[][]} taken  what stands there already, each as left, top, right, bottom in px. The words are added
 */
function wordPathMarks(view, slice, seen, taken) {
  const line = slice.path.map(([along, up]) => place(view, along, up));
  for (const { mark, at } of seen) {
    const boxAt = ([x, y, anchor]) => {
      const left = at[0] + (anchor === "start" ? x : x - mark.wide);
      return [left, at[1] + y - MARK_WORD_HIGH_PX / 2, left + mark.wide, at[1] + y + MARK_WORD_HIGH_PX / 2];
    };
    const free = (box) => box[0] >= view.left + TEXT_KEEP_PX && box[2] <= view.right - TEXT_KEEP_PX &&
      !taken.some((other) => overlap(box, other)) && !runsThrough(line, box);
    const where = MARK_WORD_AT.find((one) => free(boxAt(one)));
    display(mark.word, where !== undefined);
    if (where === undefined) continue;
    set(mark.word, "x", where[0]);
    set(mark.word, "y", where[1] + TEXT_DROP_PX);
    setStyle(mark.word, "textAnchor", where[2]);
    taken.push(boxAt(where));
  }
}

/**
 * The marks of the picture: the target and the pass where the newest update puts them, and those on the path with
 * their words. The marks on the path glide there with it (moveMarks()).
 */
function showMarks(view, slice) {
  const site = showSite(view, slice.site);
  const pass = showPass(view, slice.pass);
  // The words of "lands from here" give way to the target's name, which moves along the ground.
  const leader = [...view.landsLeader, ...view.landsWords];
  const worded = view.landsRoom && !leader.some((box) => site.some((other) => overlap(box, other)));
  display(view.rimLandsLeader, worded);
  display(view.rimLandsWord, worded);
  const lands = slice.rim !== undefined && worded ? leader : [];
  const marks = placePathMarks(view, slice);
  const marked = marks.map((one) => one.box);
  // A pass that leaves the air close to the entry has its text where the rim's first numbers are: they give way, as
  // they do to the leader of "lands from here" and to a mark on the path.
  clearRimNumbers(view, [...pass.out, ...lands, ...marked]);

  const vessel = place(view, slice.vessel[0], slice.vessel[1]);
  const taken = [
    ...site, ...pass.low, ...pass.out, ...lands, ...marked, ...(slice.rim === undefined ? [] : rimNumberBoxes(view, true)),
    [vessel[0] - MARK_KEEP_PX, vessel[1] - MARK_KEEP_PX, vessel[0] + MARK_KEEP_PX, vessel[1] + MARK_KEEP_PX],
  ];
  if (slice.burn !== undefined) taken.push(view.burnBox);
  if (slice.judged !== undefined) taken.push(view.judgedBox);
  wordPathMarks(view, slice, marks, taken);
}

/** Shows the rim and its zone as they are now: the zone the vessel burns in turns from amber to red once the line is in it. */
function showRim(view, rim) {
  display(view.rim, rim !== undefined);
  if (rim === undefined) return;
  // No zone where the band is the whole rim.
  const burns = !(rim.band !== undefined && rim.band[0] === 0 && rim.band[1] >= view.laid.most);
  display(view.rimBurnGround, burns);
  display(view.rimAmber, burns && !rim.hot);
  display(view.rimRed, burns && rim.hot);
}

/** Puts the slice at the newest numbers. Without data the ground, the air and the scales stand as they were laid out. */
function paint(view) {
  const slice = view.read(SLICE);
  const live = slice?.live === true;
  for (const part of view.moving) display(part, live);
  if (!live) {
    const gone = [view.rim, view.label, view.mark, view.burn, view.judged, view.site, view.passLow, view.passOut];
    for (const part of gone) display(part, false);
    for (const mark of view.pathMarks) display(mark.el, false);
    stopPicture(view);
    return;
  }

  display(view.mark, slice.mark);
  showLabel(view, slice.label);
  showBurn(view, slice.burn);
  showJudged(view, slice.judged);
  display(view.ahead, slice.orbit !== undefined);
  const to = sceneFor(view, slice);
  showRim(view, slice.rim);

  // What stands still is laid out for the new numbers where the picture stands now. The glide takes it on from there.
  view.fresh = true;
  if (view.drawn !== null) {
    takeScales(view, slice, view.drawn);
    layStill(view, slice, view.drawn);
  }
  glideTo(view, to, false, (scene) => draw(view, slice, scene));
}

/** Stops the glide and forgets the layout, so that the next show lays the picture out afresh. */
function stop(view) {
  stopPicture(view);
  view.laid = {};
  view.still = {};
  view.steps = [];
}

/** The frame of the picture as the drawing gives it, px in the body of the window. */
function frameOf(el) {
  const number = (mark) => Number(el.getAttribute(mark));
  return {
    // Its left and right edge and its roof. ground: the y of the ground in its middle. curve: the radius the ground is
    // drawn with. airPx: how high the air stands. rimPx: the radius of the rim. tickPx: between two marks.
    left: number("data-left"),
    right: number("data-right"),
    roof: number("data-top"),
    ground: number("data-ground"),
    curve: number("data-curve"),
    airPx: number("data-air"),
    rimPx: number("data-rim"),
    tickPx: number("data-tick"),
    // The x of 0 km: where the line meets the air, or under the vessel when it meets none.
    zeroAt: { entry: number("data-zero-entry"), vessel: number("data-zero-vessel") },
    burnMiddle: number("data-burn-middle"),
  };
}

/** The pieces of the picture by their data-part, each as a list of elements. */
function piecesOf(el) {
  const parts = partsOf(el);
  return {
    air: parts("air"),
    top: parts("top"),
    topWord: parts("top-word"),
    groundTicks: parts("ground-ticks"),
    heightLine: parts("height-line"),
    heightNumbers: parts("height-number"),
    heightUnit: parts("height-unit"),
    rim: parts("rim"),
    rimArc: parts("rim-arc"),
    rimMarks: parts("rim-marks"),
    rimNumbers: parts("rim-number"),
    rimGreen: parts("rim-green"),
    rimBurnGround: parts("rim-burn-ground"),
    rimAmber: parts("rim-amber"),
    rimRed: parts("rim-red"),
    rimEdges: parts("rim-edge"),
    rimLands: parts("rim-lands"),
    rimLandsLine: parts("rim-lands-line"),
    rimLandsLeader: parts("rim-lands-leader"),
    rimLandsWord: parts("rim-lands-word"),
    needle: parts("needle"),
    behind: parts("behind"),
    ahead: parts("ahead"),
    flown: parts("flown"),
    path: parts("path"),
    after: parts("after"),
    vessel: parts("vessel"),
    mark: parts("mark"),
    label: parts("label"),
    labelSpeed: parts("label-speed"),
    labelAngle: parts("label-angle"),
    labelTime: parts("label-time"),
    burn: parts("burn"),
    burnWord: parts("burn-word"),
    burnNumber: parts("burn-number"),
    burnUnit: parts("burn-unit"),
    judged: parts("judged"),
    judgedMass: parts("judged-mass"),
    judgedLead: parts("judged-lead"),
    site: parts("site"),
    siteName: parts("site-name"),
    siteNote: parts("site-note"),
    passLow: parts("pass-low"),
    passLowText: parts("pass-low-text"),
    passOut: parts("pass-out"),
    passOutText: parts("pass-out-text"),
    // The marks on the path, each with data-mark: the kind of mark it is in the marks of reentry.update().
    pathMarks: parts("path-mark").map((el) => ({ el: [el], kind: el.getAttribute("data-mark"), word: [...el.querySelectorAll("text")] })),
  };
}

/** Works out once what follows from the frame and the pieces: where the entry stands, and how the texts are set. */
function measure(view) {
  view.middle = (view.left + view.right) / 2;
  view.centreY = view.ground + view.curve;
  // The entry stands on the top of the air over 0 km. The rim turns round it, from the local level downward.
  const turn = (view.zeroAt.entry - view.middle) / view.curve;
  const far = view.curve + view.airPx;
  view.entry = [view.middle + far * Math.sin(turn), view.centreY - far * Math.cos(turn)];
  view.entryAlong = [Math.cos(turn), Math.sin(turn)];
  view.entryDown = [-Math.sin(turn), Math.cos(turn)];
  // Where the air's round top leaves the rim, as an angle on the screen under the level at the entry, rad.
  view.rimTop = Math.asin(view.rimPx / (2 * far));
  view.moving = [view.vessel, view.flown, view.path, view.after, view.behind, view.ahead];
  const burnNumber = view.burnNumber[0];
  view.burnSize = burnNumber === undefined ? 0 : parseFloat(burnNumber.style.fontSize);
  // Where the mass of the vessel judged starts, px, its text size, and how far behind its end the leading part stands.
  const judgedMass = view.judgedMass[0];
  view.judgedAt = Number(judgedMass?.getAttribute("x") ?? 0);
  view.judgedSize = judgedMass === undefined ? 0 : parseFloat(judgedMass.style.fontSize);
  view.judgedGap = Number(view.judgedLead[0]?.getAttribute("data-gap") ?? 0);
  // What the burn box covers, px, and the block "Vessel judged" above it, which is as wide: its words down to the mass.
  const burnBox = view.burn[0]?.querySelector("rect");
  const { x, y, w, h } = burnBox == null ? { x: 0, y: 0, w: 0, h: 0 } : rectOf(burnBox);
  view.burnBox = [x, y, x + w, y + h];
  const judgedTop = view.judged[0]?.querySelector("text");
  const topLine = judgedTop == null ? 0 : Number(judgedTop.getAttribute("y")) - parseFloat(judgedTop.style.fontSize);
  view.judgedBox = [x, topLine, x + w, Number(judgedMass?.getAttribute("y") ?? 0) + view.judgedSize * TEXT_BELOW_LINE];
  // Where the texts beside two marks stand while there is room, px right of their mark, and the words of the note under
  // the site.
  view.siteOffset = Number(view.siteName[0]?.getAttribute("data-offset") ?? 0);
  view.passOutOffset = Number(view.passOutText[0]?.getAttribute("data-offset") ?? 0);
  view.siteNoteText = view.siteNote[0]?.textContent ?? "";
  // The top and the bottom of a text, px under the mark it belongs to: of the site's name and note, and of the two
  // texts of a pass.
  const lines = (first, last = first) => {
    if (first === undefined) return [0, 0];
    const size = parseFloat(first.style.fontSize);
    return [Number(first.getAttribute("y")) - size, Number(last.getAttribute("y")) + size * TEXT_BELOW_LINE];
  };
  view.siteLines = lines(view.siteName[0], view.siteNote[0]);
  view.passLowLines = lines(view.passLowText[0]);
  view.passOutLines = lines(view.passOutText[0]);
  // How wide the fixed words are, px: "lands from here" and the word of each mark on the path.
  const wide = (el) => (el === undefined ? 0 : el.textContent.length * parseFloat(el.style.fontSize) * CHAR_WIDE);
  view.landsWide = wide(view.rimLandsWord[0]);
  for (const mark of view.pathMarks) mark.wide = wide(mark.word[0]);
}

/**
 * Reads the slice through the air.
 * @param {SVGGElement} el  the group with data-plot="entry-slice"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readSlicePlot(el, read) {
  const view = {
    el,
    names: [SLICE],
    read,
    ...frameOf(el),
    ...piecesOf(el),
    // What the picture is laid out for: body, tick, ceiling, the side of 0 km the vessel is on, and most, the end of
    // the rim. Empty = not laid out. goal: the scales it is going to, px per km along the ground and up.
    laid: {},
    goal: null,
    // What stands still as it was last laid out, each as a text of the numbers it depends on. fresh: the numbers are new.
    still: {},
    fresh: false,
    // The steps of the scales and of the rim's end that are under way, by their place in a scene: { goal, left }, left
    // in updates.
    steps: [],
    // How far the ground's marks have slid, px. restX: where the vessel stands while its line meets no air, px.
    // ownPerKm: its own scale behind 0 km, px per km, undefined = none yet.
    slide: 0,
    restX: 0,
    ownPerKm: undefined,
    // The rim's numbers in use, where each stands, and which of them something stands on and hides now.
    rimUsed: 0,
    rimNumberAt: [],
    rimHidden: [],
    // What "lands from here" covers while it shows, px boxes: along its leader, and its words. landsRoom: there is
    // room for the words between the rim and the ground.
    landsLeader: [],
    landsWords: [],
    landsRoom: false,
    levers: [],
    // Where the flown line ends on the screen, px. null = there is none.
    legFrom: null,
    drawn: null,
    glide: null,
    frame: 0,
    show: paint,
    stop,
  };
  measure(view);
  return view;
}

// The keys picture, once read: the bright outline follows the mouse between two updates.
let keysView = null;
// The control under the mouse, or null.
let hovered = null;

/** Shows every control as the model has it: lit, dark, the grey outline of one that can do nothing now, or not at all. */
function paintKeys(view) {
  const keys = view.read(KEYS);
  for (const key of view.keys) {
    const state = keys?.[key.name]?.state ?? "gone";
    display([key.el], state !== "hidden");
    if (state === "hidden") continue;
    const mark = `data-color-${state}`;
    key.box.style.fill = key.box.getAttribute(state === "gone" ? "data-color-gone-fill" : mark);
    key.box.style.stroke = key.box.getAttribute(hovered === key.el && state !== "gone" ? "data-color-hover" : mark);
    key.text.style.fill = key.text.getAttribute(mark);
  }
}

/**
 * Reads the controls: ARM, DEPLOY, AEROBRAKE and the keys of "Vessel judged". Each carries data-reentry, its name in the
 * keys of reentry.update().
 * @param {SVGGElement} el  the group with data-plot="entry-keys"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readEntryKeysPlot(el, read) {
  keysView = {
    el,
    names: [KEYS],
    read,
    keys: [...el.querySelectorAll("[data-reentry]")].map((keyEl) => ({
      el: keyEl,
      name: keyEl.getAttribute("data-reentry"),
      box: keyEl.querySelector('[data-part="box"]'),
      text: keyEl.querySelector('[data-part="text"]'),
    })),
    show: paintKeys,
  };
  return keysView;
}

/**
 * The bright outline on the control under the mouse.
 * @param {Element|null} el  a [data-reentry] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  if (keysView !== null) paintKeys(keysView);
}

/**
 * A click on a control.
 * @param {Element} el  the [data-reentry] element that was hit
 * @param {() => void} refresh  repaints the window at once, for a change that no update from the game brings
 */
export function clickControl(el, refresh) {
  if (reentry.press(el.getAttribute("data-reentry"))) refresh();
}
