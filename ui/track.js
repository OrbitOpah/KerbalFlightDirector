// The pictures of the TRACK window. The map, from kfd.track.map: the ground, the night and the Sun, the path with what
// stands on it, the vessels and the places with their names, what is picked, and the vessel. trackstand.js draws what a
// vessel that stands has. And the keys of the bar, from kfd.track.keys. The model (tracking.js) also takes the clicks.

import { spanText } from "./clock.js";
import { CHAR_WIDE, DRAW_MIN_PX } from "./constants.js";
import { glideTo, stopPicture } from "./glide.js";
import { rangeParts } from "./lengths.js";
import { WHOLE_VIEW } from "./mapview.js";
import { DEG, clamp } from "./maths.js";
import { pathBetween, pathsApart } from "./path.js";
import { display, partsOf, px1, rectOf, set, setStyle, write } from "./svg.js";
import { themed } from "./theme.js";
import * as tracking from "./tracking.js";
import { lineOf, onMap, placeOf, spotAt, spotOf, stretch, trackLine, viewIn } from "./trackmap.js";
import { paintClose, paintScales, paintStand, readStand, standWords, viewMoved } from "./trackstand.js";
import { pickInCrowd } from "./wordplace.js";

const MAP = "kfd.track.map";
const KEYS = "kfd.track.keys";
// The name of what is picked, as the lower row writes it on green.
const PICK_NAME = "kfd.track.pickName";
// What the name of a Show key starts with, in front of its kind.
const SHOW = "show-";
// The mark data-track of the map itself, where a click picks, and of the key whose word the model sets.
const MAP_CONTROL = "map";
const WAYPOINT_KEY = "set-waypoint";

// The parts of the ground the map shows per kind of ground, the outline round the words on the map, and the ground behind
// the two rows. The sea and the land are FLIGHT's sky and ground, the third colour is the window's own ground.
const [SEA, LAND, WINDOW] = ["#0b1322", "#140e07", "#18181c"].map((colour) => themed(colour));
const GROUNDS = {
  sea: { parts: ["ground-sea", "land"], halo: SEA, strip: LAND },
  dry: { parts: ["ground-dry"], halo: LAND, strip: LAND },
  sky: { parts: ["ground-sea"], halo: SEA, strip: SEA },
  wait: { parts: ["ground-wait"], halo: WINDOW, strip: WINDOW },
  none: { parts: [], halo: WINDOW, strip: WINDOW },
};
const GROUND_PARTS = ["ground-sea", "land", "ground-dry", "ground-wait"];
// What the map shows as its ground without a vessel.
const NO_GROUND = { kind: "none" };
// The word of the vessel stands this far left of and over the middle of its box, px. Closer to the map's left edge than
// the second number it stands to the right of the box.
const WORD_OFF = [10, 12];
const WORD_RIGHT_UNDER_PX = 40;
// The number of a lap stands this far right of and under the place where the lap starts, px, and only where it has room
// between the left and the right edge of the map.
const NUMBER_OFF = [5, 22];
const NUMBER_ROOM = [6, 20];
// The word "night" stands this far over the lower edge of the map, px, in every part of the night wider than the second.
const NIGHT_WORD_UP_PX = 50;
const NIGHT_WORD_FROM_PX = 70;
// A step of the vessel's box, of the node or of the impact larger than this, px, is a jump: there is nothing to glide
// through at a high time warp, or when a node is moved a lap on.
const JUMP_PX = 40;
// A path is glided to from one no further from it than this, as path.js measures two paths (pathsApart()): a quarter of
// the speed of a round orbit in one update is no engine, it is another flight.
const BLEND_MOST = 0.25;
// The places of the line a ring stands on, by the name the model gives that line: "target" is the first lap of the
// target of a vessel that stands. And the mark of a ring's colour by its line, where that is not the vessel's own.
const RING_LINES = {
  first: (path) => path.first, next: (path) => path.more[0], track: (path) => path.track, target: (stand) => stand.targetTrack,
};
const RING_TONES = { track: "node", target: "target" };
// The minutes of a ring stand this far beside it, px: under it where the path runs north, over it where it runs south,
// and left of it closer to the right edge of the map than the last number.
const RING_WORD_OFF = { x: 7, under: 19, over: -9, leftFromEdge: 44 };
// A ring closer than this to the vessel or to the ring before it is left out, px: the vessel flies through its rings,
// and on a path that hardly moves over the ground they would all stand on one spot.
const RING_APART_PX = 8;
// And its minutes are left out closer than this to the minutes before them, px: a word of four letters is 34 px wide.
const RING_WORDS_APART_PX = 30;
// Which way a path runs at a place is read from where it is this many s on.
const WAY_AHEAD_S = 5;
// A bracket reaches this far to either side of the path, px, and its two arms are this long.
const BRACKET_HALF_PX = 9;
const BRACKET_ARM_PX = 6;
// The "each orbit" line, px: how far under the equator it stands, how far its end ticks reach over and under it, how far
// under it its word stands and half the width of that word, and the shift under which there is no line.
const SHIFT = { drop: 52, tickUp: 10, tickDown: 5, word: 18, wordHalf: 80, least: 16 };
// The open heads of a dimension line, px: how far back along the line and how far to either side.
const HEAD = [8, 4];
// The words of a mark stand left or right of it, this far from its middle, px. Ap and Pe: left, unless the mark is closer
// to the left edge of the map than their room. The impact: right, unless it is closer to the right edge than its room.
const APSIS_WORD = { off: 13, room: 120 };
const IMPACT_WORD = { off: 13, room: 100 };
// The words at the ring of the closest approach, px from its middle, as they stand under it and left of it: their near
// end, their two baselines under and over the ring, the two ends of the thin line to them, their depth and their room.
const CA_WORD = { x: 4, under: [32, 49], over: [-42, -25], line: [6, 7, 30, 20], deep: 5, room: 112 };
// The marks by kind, as the model names them: each is one part of the drawing that holds every mark of its kind. All but
// the cross of debris are outlines, filled with the colour of the ground they stand on.
const MARK_KINDS = ["debris", "waypoints", "flags", "landed", "ksc", "probes", "ships"];
const FILLED_KINDS = MARK_KINDS.filter((kind) => kind !== "debris");
// A name from the middle of its mark, px. Beside it: its near end and its baseline. Over and under it: its baseline. At a
// corner: its near end, with the baseline of over or under. And how far a second line stands under the first.
const NAME = { off: 13, drop: 5, over: -14, under: 22, corner: 9, line: 17 };
// The letters the range under a name has room for: "99.9 km".
const RANGE_LETTERS = 7;
// What stands under the name of a place: "in" and the time to its next pass, or these words without one.
const PASS_IN = "in ";
const NO_PASS = "no pass";
// A name is left out when its mark is further off a close map than this, px: the mark itself is not seen then.
const NAME_OFF_MAP_PX = 8;
// How far a word reaches over and under its baseline for another to keep clear of, as shares of its size: the height of
// its capitals, and the depth of a letter like g.
const CAP_HIGH = 0.73;
const TAIL_DEEP = 0.24;
// A name keeps this far from the left and the right edge of the map, px.
const NAME_EDGE_PX = 2;
// What stands on the path and how far each reaches from its middle, px, for the names to keep clear of. And the vessel.
const PATH_MARKS = { sun: 12, ap: 9, pe: 9, node: 9, impact: 8, ring: 5, ca: 11 };
const VESSEL_REACH_PX = 8;
// The names along the upper edge of a full sky, px: from one to the next and how far two keep apart, the first from the
// left edge of the map and the last from the right, how far a line runs down from its box, and how far over its mark it ends.
const EDGE = { step: 126, apart: 8, left: 74, right: 66, knee: 13, gap: 9 };
// A click picks the mark it is no further from than this, px: the nearest of several.
const PICK_REACH_PX = 12;
// The name on green of what is picked, px: how much wider its box is than its letters, and how far the box reaches over
// and under the baseline of the name. In the lower row the box is wider than the letters by the second number.
const TAG = { pad: 10, over: 14, under: 5 };
const ROW_TAG_PAD_PX = 13;
// The cursor of the point, px: how far it reaches from its middle, and how far from there its two dotted lines end. The
// pointers have their tips on the outer side of the lines of the scales, which are this wide.
const CURSOR = { reach: 13, gap: 14 };
const SCALE_LINE_PX = 3;
// A tick across the path at a pass, px: how far it reaches to either side, how far from its middle its number stands and
// how far the baseline of the number lies under that, and how close two ticks may stand before the numbers are left out.
const TICK = { half: 10, number: 17, drop: 6, apart: 14 };
// The list of the passes at the ring, px: how far its last line stands over the ring and its first under it, how far its
// lines are apart, and the letters of its longest line, "3  in 12d 3h 51m  99.9 km".
const LIST = { over: 12, under: 22, line: 17, letters: 25 };

/** Closed outlines as one path. */
function outlinesPath(piece, outlines) {
  return outlines.map((outline) => `${lineOf(outline.map((place) => placeOf(piece, place)))}Z`).join("");
}

/**
 * The ground: the parts of its kind, the land or the lines of one height, and the colours that go with the kind. A close
 * view has parts of its own (trackstand.js), and those of the whole body are hidden.
 * @param {object|null} close  the ground of a close view, as the model has it
 */
function paintGround(piece, ground, close) {
  if (ground !== piece.ground) {
    piece.ground = ground;
    const look = GROUNDS[ground.kind];
    const { whole } = piece.view;
    for (const name of GROUND_PARTS) display(piece.grounds[name], whole && look.parts.includes(name));
    if (whole && ground.kind === "sea") set(piece.grounds.land, "d", outlinesPath(piece, ground.land));
    if (whole && ground.kind === "dry") piece.levels.forEach((el, i) => set([el], "d", outlinesPath(piece, ground.levels[i] ?? [])));
    setStyle(piece.haloed, "stroke", look.halo);
    setStyle(piece.filled, "fill", look.halo);
    setStyle(piece.strips, "fill", look.strip);
    setStyle(piece.onStrip, "stroke", look.strip);
  }
  paintClose(piece, ground, close, piece.gridLines);
}

/**
 * The shape of the night with the Sun over longitude 0, the middle of the map: the dark itself as one path, and its two
 * edges as another.
 * @param {number[][]} rows  [latitude, how far east and west of the Sun it is day there] from north to south
 */
function nightShape(piece, rows) {
  // An edge runs only where the Sun rises and sets: past that the day or the night goes all the way round.
  const edged = rows.filter(([, reach]) => reach > 0 && reach < 180);
  let shade = "";
  let edges = "";
  // The night lies east of where the day ends and west of where it begins. Once more a turn to the west: one of the two
  // is on the map wherever the Sun stands.
  for (const turn of [0, -360]) {
    const dusk = ([lat, reach]) => placeOf(piece, [turn + reach, lat]);
    const dawn = ([lat, reach]) => placeOf(piece, [turn + 360 - reach, lat]);
    shade += `${lineOf([...rows.map(dusk), ...rows.map(dawn).reverse()])}Z`;
    if (edged.length > 1) edges += lineOf(edged.map(dusk)) + lineOf(edged.map(dawn));
  }
  return { shade, edges };
}

/**
 * The night, moved to where the Sun stands, with its word in every part of it that is wide enough. Its shape is laid out
 * for a view of one size, and moved with the Sun and with the view.
 */
function paintNight(piece, sun) {
  display(piece.night, sun !== null);
  display(piece.sun, sun !== null);
  if (sun === null) {
    display(piece.nightWords, false);
    return;
  }
  const { view } = piece;
  const laid = piece.nightLaid;
  if (sun.rows !== piece.nightRows || laid.lonSpan !== view.lonSpan || laid.latSpan !== view.latSpan) {
    piece.nightRows = sun.rows;
    piece.nightLaid = { west: view.west, north: view.north, lonSpan: view.lonSpan, latSpan: view.latSpan };
    const { shade, edges } = nightShape(piece, sun.rows);
    set(piece.nightShade, "d", shade);
    set(piece.nightEdge, "d", edges);
  }
  const { x, y, w, h } = piece.room;
  const { west, north } = piece.nightLaid;
  // The Sun on the turn of the body that brings it closest to the middle of the view: its night then reaches the view.
  const sunLon = sun.lon + 360 * Math.round((view.west + view.lonSpan / 2 - sun.lon) / 360);
  const [sunX, sunY] = placeOf(piece, [sunLon, sun.lat]);
  const moved = [sunX - x - (0 - west) / view.lonSpan * w, (view.north - north) / view.latSpan * h];
  set(piece.night, "transform", `translate(${px1(moved[0])},${px1(moved[1])})`);
  set(piece.sun, "transform", `translate(${px1(sunX)},${px1(sunY)})`);

  // At the equator the night begins a quarter turn east of the Sun and is half a turn wide: one part, or two at the edges.
  const { turn } = view;
  const from = ((sunX - x + turn / 4) % turn + turn) % turn;
  const parts = [[from, Math.min(from + turn / 2, w)], [Math.max(from - turn, 0), Math.min(from - turn / 2, w)]];
  piece.nightWords.forEach((word, i) => {
    const part = parts[i];
    const wideEnough = part[1] - part[0] > NIGHT_WORD_FROM_PX;
    display([word], wideEnough);
    if (!wideEnough) return;
    set([word], "x", Math.round(x + (part[0] + part[1]) / 2));
    set([word], "y", y + h - NIGHT_WORD_UP_PX);
  });
}

/** True when a line through these spots has to be drawn anew: none is drawn, or one of its spots moved by enough to see. */
function moved(spots, drawn) {
  if (drawn === undefined || drawn.length !== spots.length) return true;
  return spots.some(([x, y], i) => Math.abs(x - drawn[i][0]) >= DRAW_MIN_PX || Math.abs(y - drawn[i][1]) >= DRAW_MIN_PX);
}

/**
 * One line of the path by its name: hidden without spots, and drawn anew only when it moved.
 * @param {number[][]|undefined} spots  [x, y] in px, the x not folded
 * @returns {boolean} true when it was drawn anew
 */
function drawLine(piece, name, els, spots) {
  const shown = spots !== undefined && spots.length > 1;
  display(els, shown);
  if (!shown) {
    piece.drawnLines.delete(name);
    return false;
  }
  if (!moved(spots, piece.drawnLines.get(name)?.spots)) return false;
  const line = trackLine(piece, spots);
  set(els, "d", line.d);
  piece.drawnLines.set(name, { spots, top: line.top, foot: line.foot, long: line.long });
  return true;
}

/** The number of a lap where the lap starts, if that is not too close to the left or the right edge of the map. */
function paintNumber(piece, el, spot) {
  const { x: left, w: wide } = piece.room;
  const x = spot === undefined ? left : onMap(piece, spot[0]);
  const numbered = spot !== undefined && x > left + NUMBER_ROOM[0] && x < left + wide - NUMBER_ROOM[1];
  display([el], numbered);
  if (!numbered) return;
  set([el], "x", Math.round(x + NUMBER_OFF[0]));
  set([el], "y", Math.round(spot[1] + NUMBER_OFF[1]));
}

/**
 * Where the lines of a path run on the map, by their names: the one the vessel is on up to a node ("lap-0"), the same
 * past the node ("past"), the laps after it ("lap-1" and on) and the track the node gives ("track").
 * @returns {Map<string, number[][]|undefined>} [x, y] in px per place, the x not folded. undefined = no such line
 */
function layLines(piece, path) {
  const laid = new Map();
  laid.set("lap-0", path === null ? undefined : stretch(piece, path.first, -Infinity, path.cut ?? Infinity));
  laid.set("past", path?.cut === undefined ? undefined : stretch(piece, path.first, path.cut, Infinity));
  laid.set("track", path?.track?.map((place) => placeOf(piece, place)));
  for (let i = 1; i < piece.laps.length; i += 1) laid.set(`lap-${i}`, path?.more[i - 1]?.map((place) => placeOf(piece, place)));
  return laid;
}

/** True when one of the lines is not on the screen as it is laid: it comes, it goes, or it moved by enough to see. */
function linesMoved(piece, laid) {
  for (const [name, spots] of laid) {
    const shown = spots !== undefined && spots.length > 1;
    const drawn = piece.drawnLines.get(name);
    if (shown !== (drawn !== undefined) || (shown && moved(spots, drawn.spots))) return true;
  }
  return false;
}

/** The open head at the end of the track of a picked vessel, pointing the way the track runs there. */
function paintArrow(piece, spots) {
  const shown = spots !== undefined && spots.length > 1;
  display(piece.pick.arrow, shown);
  if (!shown) return;
  const [x, y] = spots[spots.length - 1];
  const [fromX, fromY] = spots[spots.length - 2];
  const turned = Math.atan2(y - fromY, x - fromX) / DEG;
  set(piece.pick.arrow, "transform", `translate(${px1(onMap(piece, x))},${px1(y)}) rotate(${px1(turned)})`);
}

/**
 * The lines of the path: the own one, white up to a node and grey past it, the laps after it with their numbers, the
 * tracks of the node, of the target and of a picked vessel, and the ring of a picked place. And the ground behind a row.
 * @param {Map<string, number[][]|undefined>} laid  layLines() of that path. The track of the target is not among them:
 *   it moves with the target at every update, and that is no reason to draw the paths between two
 * @returns {boolean} true when a line was drawn anew
 */
function paintLines(piece, path, laid) {
  // A vessel that stands has no path, and of these lines the track of the target and that of a picked vessel.
  const flown = path ?? piece.stand;
  // Each line is drawn, so no || between them: that would skip the ones after the first that moved.
  const picked = flown?.pickTrack?.map((place) => placeOf(piece, place));
  const drawn = [drawLine(piece, "lap-0", [piece.laps[0]], laid.get("lap-0")), drawLine(piece, "past", piece.past, laid.get("past")),
    drawLine(piece, "track", piece.nodeTrack, laid.get("track")),
    drawLine(piece, "target", piece.targetTrack, flown?.targetTrack?.map((place) => placeOf(piece, place))),
    drawLine(piece, "pick-track", piece.pick.track, picked),
    drawLine(piece, "pick-ring", piece.pick.ring, path?.ring?.map((place) => placeOf(piece, place)))];
  paintArrow(piece, picked);
  piece.laps.forEach((el, i) => {
    if (i > 0) drawn.push(drawLine(piece, `lap-${i}`, [el], laid.get(`lap-${i}`)));
    const places = i === 0 ? path?.first : path?.more[i - 1];
    paintNumber(piece, piece.numbers[i], path?.numbered === true && places !== undefined ? placeOf(piece, places[0]) : undefined);
  });

  const lines = [...piece.drawnLines.values()];
  piece.under.lines = [lines.some((line) => line.top < piece.stripFoot), lines.some((line) => line.foot > piece.stripLowTop)];
  showStrips(piece);
  return drawn.includes(true);
}

/** The ground behind each of the two rows, while a line runs there or a mark stands there, and in every close view. */
function showStrips(piece) {
  const close = !piece.view.whole;
  display(piece.strip, close || piece.under.lines[0] || piece.under.marks[0]);
  display(piece.stripLow, close || piece.under.lines[1] || piece.under.marks[1]);
}

/** A mark that is moved to a place, or hidden without one: { lon, lat } to [x, y] on the map, px. */
function moveMark(piece, els, place) {
  display(els, place !== null);
  if (place === null) return null;
  const [x, y] = spotOf(piece, [place.lon, place.lat]);
  set(els, "transform", `translate(${px1(x)},${px1(y)})`);
  return [x, y];
}

/** The words of a mark on the side of it that has room: left of it or right of it, this far from its middle. */
function sideWords(els, left, off) {
  set(els, "x", left ? -off : off);
  setStyle(els, "textAnchor", left ? "end" : "start");
}

/** The brackets where the ground under the path goes dark or light: across the path, their arms toward the lit side. */
function paintBrackets(piece, path) {
  piece.brackets.forEach((el, i) => {
    const change = path?.brackets[i];
    const at = change === undefined ? null : spotAt(piece, path.first, change.ut);
    display([el], at !== null);
    if (at === null) return;
    const before = spotAt(piece, path.first, change.ut - WAY_AHEAD_S) ?? at;
    const after = spotAt(piece, path.first, change.ut + WAY_AHEAD_S) ?? at;
    const along = Math.atan2(after[1] - before[1], after[0] - before[0]);
    // The arms point the way the vessel flies where the light comes, and back where it goes.
    const lit = change.lit ? 1 : -1;
    const x = onMap(piece, at[0]);
    const across = [Math.cos(along + Math.PI / 2) * BRACKET_HALF_PX, Math.sin(along + Math.PI / 2) * BRACKET_HALF_PX];
    const arm = [Math.cos(along) * BRACKET_ARM_PX * lit, Math.sin(along) * BRACKET_ARM_PX * lit];
    set([el], "d", lineOf([
      [x + across[0] + arm[0], at[1] + across[1] + arm[1]], [x + across[0], at[1] + across[1]],
      [x - across[0], at[1] - across[1]], [x - across[0] + arm[0], at[1] - across[1] + arm[1]],
    ]));
  });
}

/** The dimension line under the equator between the starts of orbit 1 and orbit 2, where both are on the map. */
function paintShift(piece, shift) {
  const { x: left, y: top, w: wide, h: high } = piece.room;
  const from = shift === null ? 0 : spotOf(piece, [shift.from, 0])[0];
  const to = shift === null ? 0 : from + shift.by / piece.view.lonSpan * wide;
  const fits = shift !== null && Math.min(from, to) > left && Math.max(from, to) < left + wide && Math.abs(to - from) >= SHIFT.least;
  display(piece.shift, fits);
  if (!fits) return;
  // A line of 1 px is sharp on the half pixel.
  const [west, east] = [Math.min(from, to), Math.max(from, to)].map((x) => Math.round(x) + 0.5);
  const y = Math.round(top + high / 2) + SHIFT.drop + 0.5;
  const tick = (x) => `M${x},${y - SHIFT.tickUp}V${y + SHIFT.tickDown}`;
  set(piece.shiftLine, "d", `${tick(west)}${tick(east)}M${west},${y}H${east}`);
  set(piece.shiftHeads, "d", lineOf([[west + HEAD[0], y - HEAD[1]], [west, y], [west + HEAD[0], y + HEAD[1]]])
    + lineOf([[east - HEAD[0], y - HEAD[1]], [east, y], [east - HEAD[0], y + HEAD[1]]]));
  set(piece.shiftWord, "x", Math.round(Math.min(Math.max((west + east) / 2, left + SHIFT.wordHalf), left + wide - SHIFT.wordHalf)));
  set(piece.shiftWord, "y", Math.round(y) + SHIFT.word);
}

/**
 * The words at the ring of the closest approach and the thin line to them: right of the ring closer to the left edge of
 * the map than their room, and over it where they would reach into the lower row.
 * @param {number[]} at  the middle of the ring, px
 */
function layCaWords(piece, [x, y]) {
  const side = x - piece.room.x < CA_WORD.room ? 1 : -1;
  const over = y + CA_WORD.under[1] + CA_WORD.deep > piece.stripLowTop;
  const up = over ? -1 : 1;
  const [fromX, fromY, toX, toY] = CA_WORD.line;
  set(piece.ca.line, "d", `M${side * fromX},${up * fromY}L${side * toX},${up * toY}`);
  set(piece.ca.words, "x", side * CA_WORD.x);
  setStyle(piece.ca.words, "textAnchor", side > 0 ? "start" : "end");
  piece.ca.words.forEach((el, i) => set([el], "y", (over ? CA_WORD.over : CA_WORD.under)[i]));
}

/**
 * What stands on the path at a place of its own: the brackets, the "each orbit" line, Ap and Pe, the node, the impact and
 * the ring of the closest approach to the target.
 */
function paintMarks(piece, path) {
  paintBrackets(piece, path);
  paintShift(piece, path?.shift ?? null);
  const { x: left, w: wide } = piece.room;
  for (const [mark, place] of [[piece.ap, path?.ap], [piece.pe, path?.pe]]) {
    const at = moveMark(piece, mark.group, place ?? null);
    if (at !== null) sideWords(mark.word, at[0] - left >= APSIS_WORD.room, APSIS_WORD.off);
  }
  const node = moveMark(piece, piece.node, path?.node ?? null);
  const at = moveMark(piece, piece.impact.group, path?.impact ?? null);
  if (at !== null) sideWords(piece.impact.words, left + wide - at[0] < IMPACT_WORD.room, IMPACT_WORD.off);
  const ca = moveMark(piece, piece.ca.group, path?.ca ?? null);
  if (ca !== null) layCaWords(piece, ca);
  piece.marks = { node, impact: at, ca };
  paintSeen(piece, path);
}

/**
 * The lines a flight is drawn on, each with the game time it is flown up to: the laps of the own path up to a node that
 * is drawn, and from there the track of the node.
 */
function flownLines(path) {
  const until = path.node?.ut ?? Infinity;
  const lines = [path.first, ...path.more].map((places) => ({ places, until }));
  if (path.track !== null) lines.push({ places: path.track, until: Infinity });
  return lines;
}

/**
 * Where a tick stands across a flight at a game time: { x, y, across }, px and the direction of the tick, rad. null = the
 * flight is not drawn at that time.
 */
function tickOn(piece, lines, ut) {
  for (const { places, until } of lines) {
    const at = ut <= until ? spotAt(piece, places, ut) : null;
    if (at === null) continue;
    const before = spotAt(piece, places, ut - WAY_AHEAD_S) ?? at;
    const after = spotAt(piece, places, ut + WAY_AHEAD_S) ?? at;
    return { x: onMap(piece, at[0]), y: at[1], across: Math.atan2(after[1] - before[1], after[0] - before[0]) + Math.PI / 2 };
  }
  return null;
}

/**
 * The passes of a picked place or of the point on the path: the path thick where the place sees the vessel, a tick across
 * it where the vessel is closest, and the number of each pass beside its tick, on the side away from the place.
 */
function paintSeen(piece, path) {
  const passes = path?.passes ?? [];
  const lines = passes.length === 0 ? [] : flownLines(path);
  const ticks = passes.map((pass) => tickOn(piece, lines, pass.ut));
  piece.pick.seen.forEach((el, i) => {
    const pass = passes[i];
    const parts = pass === undefined ? [] : lines.map(({ places, until }) => stretch(piece, places, pass.from, Math.min(pass.to, until)));
    const d = parts.filter((spots) => spots.length > 1).map((spots) => trackLine(piece, spots).d).join("");
    display([el], d !== "");
    if (d !== "") set([el], "d", d);
  });
  // Numbers only where no two ticks stand on each other: there they could not be told apart.
  const shown = ticks.filter((tick) => tick !== null);
  const near = (tick, other) => other !== tick && Math.hypot(other.x - tick.x, other.y - tick.y) <= TICK.apart;
  const apart = !shown.some((tick) => shown.some((other) => near(tick, other)));
  const [fromX, fromY] = passes.length === 0 ? [0, 0] : spotOf(piece, [path.spot.lon, path.spot.lat]);
  piece.pick.ticks.forEach((el, i) => {
    const tick = ticks[i] ?? null;
    const number = piece.pick.tickNumbers[i];
    display([el], tick !== null);
    display([number], tick !== null && apart);
    if (tick === null) return;
    const reach = [Math.cos(tick.across) * TICK.half, Math.sin(tick.across) * TICK.half];
    set([el], "d", lineOf([[tick.x - reach[0], tick.y - reach[1]], [tick.x + reach[0], tick.y + reach[1]]]));
    // The way from the place to the tick, the short way round the body.
    const wide = piece.view.turn;
    const away = Math.atan2(tick.y - fromY, ((tick.x - fromX + wide * 1.5) % wide + wide) % wide - wide / 2);
    set([number], "x", Math.round(tick.x + Math.cos(away) * TICK.number));
    set([number], "y", Math.round(tick.y + Math.sin(away) * TICK.number) + TICK.drop);
  });
}

/** The box [x, y, wide, high] round a place that something reaches this far from, px. */
function boxRound([x, y], reach) {
  return [x - reach, y - reach, 2 * reach, 2 * reach];
}

/** How far the transform that track.js has set on an element moves it, px: [x, y]. [0, 0] without one. */
function shiftOf(el) {
  const shift = /translate\(([-\d.]+),([-\d.]+)\)/.exec(el.getAttribute("transform") ?? "");
  return shift === null ? [0, 0] : [Number(shift[1]), Number(shift[2])];
}

/** How far the groups an element sits in have moved it, px: [x, y]. null = one of them is not displayed. */
function movedBy(piece, el) {
  let [x, y] = [0, 0];
  for (let group = el.parentNode; group !== piece.el && group !== null; group = group.parentNode) {
    if (group.style.display === "none") return null;
    const shift = shiftOf(group);
    [x, y] = [x + shift[0], y + shift[1]];
  }
  return [x, y];
}

/**
 * The box a word of the path covers, worked out from where it is written: every letter is as wide as the next.
 * @returns {number[]|null} [x, y, wide, high] in px. null = the word is not displayed
 */
function wordBox(piece, el) {
  const shift = el.style.display === "none" ? null : movedBy(piece, el);
  if (shift === null) return null;
  const size = parseFloat(el.style.fontSize);
  const wide = el.textContent.length * size * CHAR_WIDE;
  const left = Number(el.getAttribute("x")) - (el.style.textAnchor === "end" ? wide : el.style.textAnchor === "middle" ? wide / 2 : 0);
  return [shift[0] + left, shift[1] + Number(el.getAttribute("y")) - size * CAP_HIGH, wide, size * (CAP_HIGH + TAIL_DEEP)];
}

/** The boxes of what stands on the path, for the names to keep clear of: its words and its marks. */
function pathBoxes(piece) {
  const boxes = piece.pathWords.map((el) => wordBox(piece, el)).filter((box) => box !== null);
  for (const [name, reach] of Object.entries(PATH_MARKS)) {
    for (const el of piece.pathMarks[name]) {
      const shift = el.style.display === "none" ? null : movedBy(piece, el);
      const own = shiftOf(el);
      if (shift !== null) boxes.push(boxRound([shift[0] + own[0], shift[1] + own[1]], reach));
    }
  }
  return boxes;
}

/**
 * The marks of one kind, all in one part: the shape of the kind once per place.
 * @param {number[][]} spots  [x, y] in px
 */
function drawMarks(piece, kind, spots) {
  const mark = piece.kinds[kind];
  display(mark.els, spots.length > 0);
  if (!moved(spots, piece.drawnMarks.get(kind))) return;
  piece.drawnMarks.set(kind, spots);
  set(mark.els, "d", spots.map(([x, y]) => `M${px1(x)},${px1(y)}${mark.shape}`).join(""));
}

/**
 * The places a name can take round its mark, the first one first: right of it, left of it, over it, under it, at its
 * four corners, and then each of those a line further from the mark.
 * @param {number} size  of the letters, px
 * @param {number} lines  1, or 2 for a name with its range under it
 * @param {boolean} over  only the place over the mark is offered
 * @returns {{box: number[], x: number, y: number, anchor: string}[]} the box the name covers, and where its first line
 *   is written: x, the baseline y and the text-anchor
 */
function nameSpots([x, y], wide, size, lines, over) {
  const high = size * (CAP_HIGH + TAIL_DEEP) + (lines - 1) * NAME.line;
  const beside = y + NAME.drop;
  const above = y + NAME.over - (lines - 1) * NAME.line;
  const below = y + NAME.under;
  // How far the left end of a name is from where it is written, by its text-anchor.
  const lefts = { start: 0, middle: wide / 2, end: wide };
  const spot = ([at, base, anchor]) => ({ box: [at - lefts[anchor], base - size * CAP_HIGH, wide, high], x: at, y: base, anchor });
  if (over) return [spot([x, above, "middle"])];
  const near = [
    [x + NAME.off, beside, "start"], [x - NAME.off, beside, "end"], [x, above, "middle"], [x, below, "middle"],
    [x + NAME.corner, above, "start"], [x - NAME.corner, above, "end"],
    [x + NAME.corner, below, "start"], [x - NAME.corner, below, "end"],
  ];
  // A line further out: up for a place over the mark, down for one under it, and both for one beside it.
  const out = ([at, base, anchor], way) => [at, base + way * NAME.line, anchor];
  const far = near.flatMap((place) => (place[1] === beside ? [out(place, -1), out(place, 1)] : [out(place, place[1] < y ? -1 : 1)]));
  return [...near, ...far].map(spot);
}

/**
 * Where a name may stand and what is in its way: between the two rows, and no lines to keep clear of, so a name may
 * stand on the path.
 * @param {number[][]} taken  the boxes that are in the way, px
 */
function sceneOf(piece, taken) {
  const { x: left, w: wide } = piece.room;
  return { left: left + NAME_EDGE_PX, right: left + wide - NAME_EDGE_PX, top: piece.stripFoot, bottom: piece.stripLowTop, dots: [], taken };
}

/**
 * The name on green of what is picked, in the first clear place round its mark, with its range under it where it has one.
 * It is placed before every other name.
 * @param {object|null} pick  as the model hands it out, null = nothing is picked
 */
function layTag(piece, pick, scene, owns) {
  const { tag, tagBox, name, range } = piece.pick;
  const ranged = pick !== null && pick.range !== undefined;
  display(tag, pick !== null);
  display(range, ranged);
  if (pick === null) return;
  const at = spotOf(piece, [pick.lon, pick.lat]);
  const wide = Math.round(pick.name.length * piece.labelSize * CHAR_WIDE + TAG.pad);
  const high = TAG.over + TAG.under + (ranged ? NAME.line : 0);
  // The places of a name, each with the box the green one covers there.
  const spots = nameSpots(at, wide, piece.labelSize, ranged ? 2 : 1, false)
    .map((spot) => ({ ...spot, box: [Math.round(spot.box[0]), Math.round(spot.y) - TAG.over, wide, high] }));
  const spot = spots[pickInCrowd(piece, scene, pick.id, spots.map((one) => one.box), owns.get(at.join()))];
  scene.taken.push(spot.box);
  piece.nameHits.push({ id: pick.id, box: spot.box });
  write(name, pick.name);
  set(tagBox, "x", spot.box[0]);
  set(tagBox, "y", spot.box[1]);
  set(tagBox, "width", wide);
  set(name, "x", spot.box[0] + wide / 2);
  set(name, "y", Math.round(spot.y));
  set(range, "x", Math.round(spot.x));
  set(range, "y", Math.round(spot.y) + NAME.line);
  setStyle(range, "textAnchor", spot.anchor);
}

/**
 * The cursor of the point with its two dotted lines to the scales and the pointer on each. null = no point.
 * @returns {number[]|null} where it stands, px. null also for a point that lies off a close map: nothing of it is drawn
 */
function paintPoint(piece, point) {
  const { cursor, leads, pointerLat, pointerLon } = piece.pick;
  const { x: left, y: top, w: wide, h: high } = piece.room;
  // On the half pixel, where a dotted line of 1 px is sharp.
  const [x, y] = point === null ? [0, 0] : spotOf(piece, [point.lon, point.lat]).map((at) => Math.round(at) + 0.5);
  const shown = point !== null && x >= left && x <= left + wide + 0.5 && y >= top && y <= top + high + 0.5;
  display([...cursor, ...leads, ...pointerLat, ...pointerLon], shown);
  if (!shown) return null;
  set(cursor, "transform", `translate(${x},${y})`);
  set(leads, "d", `M${left},${y}H${x - CURSOR.gap}M${x},${y + CURSOR.gap}V${top + high}`);
  set(pointerLat, "transform", `translate(${left - SCALE_LINE_PX},${y})`);
  set(pointerLon, "transform", `translate(${x},${top + high + SCALE_LINE_PX})`);
  return [x, y];
}

/**
 * The list of the passes of a picked place or of the point at its ring, or "no pass" there: over the ring, and under it
 * where it would reach into the upper row. The binder writes the numbers.
 * @param {object|null} path  the newest path of the model
 */
function layList(piece, path) {
  const { list, none } = piece.pick;
  const ring = piece.drawnLines.get("pick-ring");
  const passes = ring === undefined ? null : path?.passes ?? null;
  const lines = passes === null ? [] : passes.length === 0 ? none : list.slice(0, passes.length);
  display([...list, ...none].filter((el) => !lines.includes(el)), false);
  display(lines, true);
  if (lines.length === 0) return;
  const { x: left, w: wide } = piece.room;
  const size = piece.labelSize;
  const over = ring.top - LIST.over - (lines.length - 1) * LIST.line;
  const first = over - size * CAP_HIGH < piece.stripFoot ? ring.foot + LIST.under : over;
  // Inside the map, and between the two rows whatever the ring is like.
  const half = LIST.letters * size * CHAR_WIDE / 2;
  const x = Math.round(clamp(spotOf(piece, [path.spot.lon, path.spot.lat])[0], left + half, left + wide - half));
  const lowest = piece.stripLowTop - size * TAIL_DEEP - (lines.length - 1) * LIST.line;
  const y = Math.round(clamp(first, piece.stripFoot + size * CAP_HIGH, lowest));
  lines.forEach((el, i) => {
    set([el], "x", x);
    set([el], "y", y + i * LIST.line);
  });
}

/** True for a place on the map, px, whose mark shows: on a close map a thing can lie off it. */
function onTheMap(piece, [x, y]) {
  const { x: left, y: top, w: wide, h: high } = piece.room;
  const off = NAME_OFF_MAP_PX;
  return piece.view.whole || (x > left - off && x < left + wide + off && y > top - off && y < top + high + off);
}

/** The way to a place as it stands under its name: the bearing and the distance, "298°  20.9 km". */
function wayText(way) {
  const far = rangeParts(way.far);
  return `${way.bearing}°  ${far.text} ${far.unit}`;
}

/**
 * The names at their marks, each in the first place that is clear of the marks, of the path's words and of the names
 * before it. Under a name its second line: the range of one that carries it, the pass of a place, or the way to it.
 * @param {object[]} names  as the model hands them out: the first is placed first
 * @param {object} scene  sceneOf(): each name adds its box to what is in the way
 * @param {Map<string, number[]>} owns  the box of each mark by its place, "x,y" in px
 */
function placeNames(piece, names, scene, owns) {
  let ranges = 0;
  let passes = 0;
  piece.labels.forEach((el, i) => {
    const name = names[i];
    const at = name === undefined ? null : spotOf(piece, [name.lon, name.lat]);
    const named = at !== null && onTheMap(piece, at);
    display([el], named);
    if (!named) return;
    // What stands under the name: the piece of a range, which the binder writes, or the pass or the way, written here.
    const range = name.ranged ? piece.ranges[ranges] : undefined;
    const pass = name.pass === undefined && name.way === undefined ? undefined : piece.passes[passes];
    const time = pass === undefined || name.pass === null ? "" : name.way === undefined ? spanText(name.pass) : wayText(name.way);
    const lead = name.way !== undefined ? "" : name.pass === null ? NO_PASS : PASS_IN;
    const under = range !== undefined ? RANGE_LETTERS : pass === undefined ? 0 : (lead + time).length;
    const second = range ?? pass?.el;
    const letters = Math.max(name.name.length, under);
    const spots = nameSpots(at, letters * piece.labelSize * CHAR_WIDE, piece.labelSize, second === undefined ? 1 : 2, name.over);
    const spot = spots[pickInCrowd(piece, scene, name.id, spots.map((one) => one.box), owns.get(at.join()))];
    scene.taken.push(spot.box);
    piece.nameHits.push({ id: name.id, box: spot.box });
    const lines = second === undefined ? [el] : [el, second];
    write([el], name.name);
    set(lines, "x", Math.round(spot.x));
    set([el], "y", Math.round(spot.y));
    setStyle(lines, "textAnchor", spot.anchor);
    setStyle([el], "fill", el.getAttribute(`data-color-${name.tone}`));
    setStyle([el], "fontWeight", name.tone === "grey" ? "normal" : "bold");
    if (second === undefined) return;
    display([second], true);
    set([second], "y", Math.round(spot.y) + NAME.line);
    if (range !== undefined) {
      ranges += 1;
      return;
    }
    passes += 1;
    write(pass.word, lead);
    setStyle(pass.word, "fill", pass.word[0].getAttribute(lead === NO_PASS ? "data-color-none" : "data-color-in"));
    write(pass.time, time);
  });
  display(piece.ranges.slice(ranges), false);
  display(piece.passes.slice(passes).map((pass) => pass.el), false);
}

/**
 * The names along the upper edge of a full sky, from west to east as their marks stand: each with its range in a box and
 * a line from the box to its mark.
 * @param {object[]} edge  as the model hands them out
 * @param {number[][]} taken  the boxes that are in the way, px. Each name adds its own
 */
function layEdge(piece, edge, taken) {
  const { x: left, w: wide } = piece.room;
  const spots = edge.map((one) => spotOf(piece, [one.lon, one.lat]));
  const reach = (edge.length - 1) / 2 * EDGE.step;
  const middle = spots.reduce((sum, spot) => sum + spot[0], 0) / Math.max(spots.length, 1);
  // The whole row keeps to the map: its first and its last name stay off the edges.
  const mid = clamp(middle, left + EDGE.left + reach, left + wide - EDGE.right - reach);
  const letter = piece.labelSize * CHAR_WIDE;
  piece.edges.forEach((slot, i) => {
    const one = edge[i];
    display([slot.group, ...slot.line], one !== undefined);
    if (one === undefined) return;
    const x = Math.round(mid - reach + i * EDGE.step);
    // A name is cut to the room it has before the next one.
    const name = one.name.slice(0, Math.floor((EDGE.step - EDGE.apart) / letter));
    const half = Math.max(name.length * letter / 2, slot.half);
    set([slot.group], "transform", `translate(${x},0)`);
    write(slot.name, name);
    const [markX, markY] = spots[i];
    set(slot.line, "d", `M${x + slot.lineX},${slot.lineTop}V${slot.lineTop + EDGE.knee}L${px1(markX)},${px1(markY - EDGE.gap)}`);
    const box = [x - half, slot.top, 2 * half, slot.foot - slot.top];
    taken.push(box);
    piece.nameHits.push({ id: one.id, box });
  });
}

/**
 * The mark of a target that stands on the body: the shape of its kind in the target's colour. null = none.
 * @returns {number[]|null} where it stands, px
 */
function drawTargetPlace(piece, aimed) {
  display(piece.targetPlace, aimed !== null);
  if (aimed === null) return null;
  const [x, y] = spotOf(piece, [aimed.lon, aimed.lat]);
  set(piece.targetPlace, "d", `M${px1(x)},${px1(y)}${piece.kinds[aimed.kind].shape}`);
  return [x, y];
}

/**
 * What is on the map beside the path: the marks of the vessels in flight and of what stands on the body, the target's
 * ring or its mark on the ground, what is picked, and the names. null = nothing of it.
 * @param {{lat: number, lon: number}|null} point  the point of the model
 * @param {object|null} path  the newest path of the model
 */
function paintThings(piece, things, vessel, point, path) {
  // The list of the passes is laid first: it is one of the words of the path the names keep clear of.
  layList(piece, things === null ? null : path);
  const taken = things === null ? [] : [...pathBoxes(piece), boxRound(spotOf(piece, [vessel.lon, vessel.lat]), VESSEL_REACH_PX)];
  const owns = new Map();
  piece.under.marks = [false, false];
  for (const kind of MARK_KINDS) {
    const spots = (things?.marks[kind] ?? []).map((place) => spotOf(piece, place));
    const { reach } = piece.kinds[kind];
    drawMarks(piece, kind, spots);
    for (const spot of spots) {
      owns.set(spot.join(), boxRound(spot, reach));
      if (spot[1] - reach < piece.stripFoot) piece.under.marks[0] = true;
      if (spot[1] + reach > piece.stripLowTop) piece.under.marks[1] = true;
    }
  }
  const target = moveMark(piece, piece.target, things?.target ?? null);
  if (target !== null) owns.set(target.join(), boxRound(target, piece.targetReach));
  const aimed = drawTargetPlace(piece, things?.targetPlace ?? null);
  if (aimed !== null) owns.set(aimed.join(), boxRound(aimed, piece.kinds[things.targetPlace.kind].reach));
  taken.push(...owns.values());
  // What a click can hit: every mark by the id of its thing, then the names as they are placed, and the point.
  piece.hits = (things?.hits ?? []).map((hit) => ({ id: hit.id, at: spotOf(piece, [hit.lon, hit.lat]) }));
  piece.nameHits = [];
  piece.pointAt = paintPoint(piece, things === null ? null : point);
  if (piece.pointAt !== null) taken.push(boxRound(piece.pointAt, CURSOR.reach));
  showStrips(piece);
  const scene = sceneOf(piece, taken);
  layTag(piece, things?.pick ?? null, scene, owns);
  layEdge(piece, things?.edge ?? [], taken);
  placeNames(piece, things?.names ?? [], scene, owns);
}

/**
 * What a click on the map hits, as the model takes it (pickAt() of tracking.js): the nearest mark within reach, else the
 * name the click is on, else the point, else the place on the ground. null = it is on one of the two rows.
 * @param {{x: number, y: number}} at  px of the drawing
 */
function hitOf(piece, { x, y }) {
  const { x: left, y: top, w: wide, h: high } = piece.room;
  if (y < piece.stripFoot || y > piece.stripLowTop) return null;
  const far = (spot) => Math.hypot(spot[0] - x, spot[1] - y);
  const near = piece.hits.filter((hit) => far(hit.at) <= PICK_REACH_PX).sort((a, b) => far(a.at) - far(b.at));
  if (near.length > 0) return { id: near[0].id };
  const named = piece.nameHits.find(({ box }) => x >= box[0] && x <= box[0] + box[2] && y >= box[1] && y <= box[1] + box[3]);
  if (named !== undefined) return { id: named.id };
  if (piece.pointAt !== null && far(piece.pointAt) <= PICK_REACH_PX) return { point: true };
  const { west, north, lonSpan, latSpan } = piece.view;
  return { lon: (x - left) / wide * lonSpan + west, lat: north - (y - top) / high * latSpan };
}

/** The minutes of a ring: the whole minutes until the vessel is there, rounded up, so the last one reads "1m". */
function minutesOf(ring, ut) {
  return `${Math.ceil((ring.at - ut) / 60)}m`;
}

/**
 * The rings: where the vessel is at a game time each, with the minutes until then where a ring has them. For a vessel
 * that stands they are those of the target, and path is the stand of the model.
 * @param {number} ut  the game time the vessel's box is drawn at: a ring of that time or before it is gone
 * @param {number[]} box  where the box of the vessel that flies through the rings is, px
 */
function drawRings(piece, path, ut, box) {
  const { x: left, w: wide } = piece.room;
  let words = 0;
  let last = box;
  let lastWord = null;
  piece.rings.forEach((el, i) => {
    const ring = Number.isFinite(ut) ? path?.rings[i] : undefined;
    const places = ring === undefined || !(ring.at > ut) ? undefined : RING_LINES[ring.line](path) ?? undefined;
    const at = places === undefined ? null : spotAt(piece, places, ring.at);
    const x = at === null ? 0 : onMap(piece, at[0]);
    const apart = at !== null && Math.hypot(x - last[0], at[1] - last[1]) >= RING_APART_PX;
    display([el], apart);
    if (!apart) return;
    last = [x, at[1]];
    const tone = `data-color-${RING_TONES[ring.line] ?? "own"}`;
    set([el], "transform", `translate(${px1(x)},${px1(at[1])})`);
    setStyle([el], "stroke", el.getAttribute(tone));
    const crowded = lastWord !== null && Math.hypot(x - lastWord[0], at[1] - lastWord[1]) < RING_WORDS_APART_PX;
    const word = !ring.minutes || crowded ? undefined : piece.ringWords[words];
    if (word === undefined) return;
    words += 1;
    lastWord = last;
    const next = spotAt(piece, places, ring.at + WAY_AHEAD_S);
    const north = next !== null && next[1] < at[1];
    const atEdge = x > left + wide - RING_WORD_OFF.leftFromEdge;
    display([word], true);
    write([word], minutesOf(ring, ut));
    set([word], "x", Math.round(x + (atEdge ? -RING_WORD_OFF.x : RING_WORD_OFF.x)));
    set([word], "y", Math.round(at[1] + (north ? RING_WORD_OFF.under : RING_WORD_OFF.over)));
    setStyle([word], "textAnchor", atEdge ? "end" : "start");
    setStyle([word], "fill", word.getAttribute(tone));
  });
  display(piece.ringWords.slice(words), false);
}

/**
 * The path part of the way from the one on the screen to the newest one, with its lines and what stands on it.
 * @param {number} ut  the game time of the picture
 * @param {number} share  0 = the path that was on the screen when the newest one came, 1 = the newest
 */
function paintBetween(piece, ut, share) {
  const { from, to, at } = piece.blend;
  const own = pathBetween(from.own, to.own, share, at);
  const node = to.node === null ? null : {
    ...to.node,
    ut: from.node.ut + (to.node.ut - from.node.ut) * share,
    path: pathBetween(from.node.path, to.node.path, share, to.node.ut),
  };
  // The closest approach stands at a time between the two as well, where both have one.
  const meetUt = from.meetUt === undefined || to.meetUt === undefined ? to.meetUt : from.meetUt + (to.meetUt - from.meetUt) * share;
  piece.source = { own, node, meetUt };
  piece.path = to.pathOf(own, node, ut, meetUt);
  paintLines(piece, piece.path, layLines(piece, piece.path));
  paintMarks(piece, piece.path);
}

/**
 * One frame of what moves: the vessel's box on whole px, where its lines are sharp, the flown line up to the vessel, and
 * the rings ahead of it. While the path changes, also the path itself, between the one that was drawn and the newest.
 * @param {number[]} scene  the box in px, the game time of the picture (NaN without a path), and how far the path has
 *   come from the one that was drawn to the newest, 0 to 1 (NaN = it is the newest)
 */
function drawMoving(piece, [x, y, ut, share]) {
  if (Number.isFinite(share) && piece.blend !== null) paintBetween(piece, ut, share);
  set(piece.vessel, "transform", `translate(${Math.round(x)},${Math.round(y)})`);
  const right = x - piece.room.x < WORD_RIGHT_UNDER_PX;
  set(piece.word, "x", right ? WORD_OFF[0] : -WORD_OFF[0]);
  setStyle(piece.word, "textAnchor", right ? "start" : "end");
  const path = piece.path;
  const flown = path !== null && Number.isFinite(ut) ? stretch(piece, path.first, -Infinity, ut) : [];
  display(piece.flown, flown.length > 1);
  if (flown.length > 1) set(piece.flown, "d", trackLine(piece, flown).d);
  // The rings of a vessel that stands are those of its target, which flies through them.
  const aimed = path === null && piece.stand !== null && piece.stand.target !== null;
  drawRings(piece, path ?? piece.stand, ut, aimed ? spotOf(piece, [piece.stand.target.lon, piece.stand.target.lat]) : [x, y]);
}

/**
 * True when the picture can go from the path on the screen to the newest one through the paths between them: both are
 * there and of one kind, with a node or without one alike, close to each other, and no mark has far to go.
 */
function glidesTo(piece, map) {
  const from = piece.source;
  const to = map.source;
  if (from === null || to === null) return false;
  const alike = (one, other) => one.gm === other.gm && (one.ecc < 1) === (other.ecc < 1);
  const near = (one, other, ut) => alike(one, other) && pathsApart(one, other, ut) <= BLEND_MOST;
  if (!near(from.own, to.own, map.path.ut) || (from.node === null) !== (to.node === null)) return false;
  if (to.node !== null && !near(from.node.path, to.node.path, to.node.ut)) return false;
  return ["node", "impact", "ca"].every((name) => {
    const drawn = piece.marks[name];
    if (drawn === null || map.path[name] === null) return true;
    const [x, y] = spotOf(piece, [map.path[name].lon, map.path[name].lat]);
    return Math.hypot(x - drawn[0], y - drawn[1]) <= JUMP_PX;
  });
}

/** The rings of a path, or of the stand of the model, and what their minutes read at its game time, as one text. "" without one. */
function ringsText(path) {
  if (path === null) return "";
  return path.rings.map((ring) => `${ring.line}${ring.at}${ring.minutes ? minutesOf(ring, path.ut) : ""}`).join();
}

/**
 * Takes the view of the model when the map would show it differently by enough to see: everything is then laid out
 * anew, and nothing glides to its new place.
 * @returns {boolean} true when the view was taken
 */
function takeView(piece, view) {
  if (!viewMoved(piece, view)) return false;
  stopPicture(piece);
  piece.view = viewIn(piece.room, view);
  piece.ground = null;
  piece.drawnLines.clear();
  piece.drawnMarks.clear();
  piece.gridLines = paintScales(piece);
  return true;
}

function paint(piece) {
  const map = piece.read(MAP);
  const live = map?.live === true;
  display(piece.vessel, live);
  if (!live) {
    stopMap(piece);
    takeView(piece, WHOLE_VIEW);
    piece.stand = null;
    paintGround(piece, NO_GROUND, null);
    paintNight(piece, null);
    paintLines(piece, null, layLines(piece, null));
    paintMarks(piece, null);
    drawRings(piece, null, NaN, [0, 0]);
    display(piece.flown, false);
    paintStand(piece, null, null);
    paintThings(piece, null, null, null, null);
    return;
  }
  const moved = takeView(piece, map.view);
  piece.view.metres = map.view.metres;
  piece.stand = map.stand;
  paintGround(piece, map.ground, map.close);
  paintNight(piece, map.sun);
  write(piece.word, map.vessel.word);

  const [x, y] = spotOf(piece, [map.vessel.lon, map.vessel.lat]);
  // A step of the box too large to glide through: the picture jumps.
  if (piece.drawn !== null && Math.hypot(x - piece.drawn[0], y - piece.drawn[1]) > JUMP_PX) stopPicture(piece);
  const laid = layLines(piece, map.path);
  // The lines changed, during a burn or with a node that is moved: the frames to come draw the paths in between.
  const blends = piece.drawn !== null && linesMoved(piece, laid) && glidesTo(piece, map);
  let newLine = false;
  if (blends) piece.blend = { from: piece.source, to: map.source, at: map.path.ut };
  else {
    piece.blend = null;
    piece.path = map.path;
    piece.source = map.source;
    newLine = paintLines(piece, map.path, laid);
    paintMarks(piece, map.path);
  }
  // Other rings or other minutes than the ones drawn: they are placed anew though nothing moved.
  const ringed = map.path ?? map.stand;
  const rings = ringsText(ringed);
  const newRings = rings !== piece.ringsDrawn;
  piece.ringsDrawn = rings;
  if (piece.drawn !== null) piece.drawn[3] = blends ? 0 : NaN;
  glideTo(piece, [x, y, ringed?.ut ?? NaN, blends ? 1 : NaN], newLine || newRings || moved, (scene) => drawMoving(piece, scene));
  paintStand(piece, map.stand, [Math.round(x), Math.round(y)]);
  paintThings(piece, map.things, map.vessel, map.point, map.path);
}

/** The window left the screen, or the vessel is gone: the glide stops, and the next show puts the vessel straight in its place. */
function stopMap(piece) {
  stopPicture(piece);
  piece.path = null;
  piece.source = null;
  piece.blend = null;
  piece.spots.clear();
}

/** What a map keeps of its picture, before anything is drawn. */
function nothingDrawn() {
  return {
    // What is on the screen: the ground and the night's rows by the model's objects, the view the night was laid out in,
    // the path with its source (own, node, meetUt), the model's stand, the rings as one text, node, impact and CA ring in px.
    ground: null,
    nightRows: null,
    nightLaid: {},
    path: null,
    stand: null,
    source: null,
    ringsDrawn: "",
    marks: { node: null, impact: null, ca: null },
    // The glide the frames are in when they draw the paths between two: from and to as source, at = the game time of to.
    blend: null,
    // Per line what is drawn of it, by its name: its spots on the map, its highest and lowest y and its length, px.
    drawnLines: new Map(),
    // Per kind of mark the places its marks are drawn at, px. And whether a line or a mark is under the upper row and
    // under the lower one: [upper, lower] each.
    drawnMarks: new Map(),
    under: { lines: [false, false], marks: [false, false] },
    // The place each name took last, by the id of what it names (wordplace.js).
    spots: new Map(),
    // What a click hits: the marks ({ id, at } in px), the names ({ id, box } in px), and the point in px, null = none.
    hits: [],
    nameHits: [],
    pointAt: null,
    // The glide (glide.js). drawn: the vessel's place, the game time and the share of a path between two as on the
    // screen, null = none. The game time moves nothing the box does not move with it, so it has no lever.
    frame: 0,
    drawn: null,
    levers: [1, 1, 0, 1],
  };
}

/**
 * Reads the parts of what is on the map beside the path.
 * @returns {object} kinds: per kind of mark its part, the shape of one mark from its middle and how far that reaches, px.
 *   edges: per name along the upper edge its group, its line and the words of its name, and from its box where the line
 *   starts (lineX from the middle of the name, lineTop), how far the box reaches to the left (half), and the top and
 *   the foot of name and box. labels: the names. ranges: the ranges under them. passes: the pass under the name of a
 *   place, each with its el, its word and its time. labelSize: of a name's letters, px. targetPlace: the mark of a
 *   target on the ground
 */
function readThings(parts) {
  const labels = parts("name");
  const lines = parts("edge-line");
  const kinds = Object.fromEntries(MARK_KINDS.map((kind) => {
    const els = parts(`mark-${kind}`);
    return [kind, { els, shape: els[0]?.getAttribute("data-shape") ?? "", reach: Number(els[0]?.getAttribute("data-reach")) }];
  }));
  const edges = parts("edge").map((group, i) => {
    const name = [...group.querySelectorAll('[data-part="edge-name"]')];
    const box = rectOf(group.querySelector('[data-part="edge-box"]'));
    return {
      group,
      name,
      line: lines.slice(i, i + 1),
      lineX: box.x + box.w / 2,
      lineTop: box.y + box.h + 1,
      half: -box.x,
      top: Number(name[0].getAttribute("y")) - parseFloat(name[0].style.fontSize) * CAP_HIGH,
      foot: box.y + box.h,
    };
  });
  return {
    kinds,
    edges,
    labels,
    labelSize: labels.length === 0 ? 0 : parseFloat(labels[0].style.fontSize),
    ranges: parts("range"),
    passes: parts("pass").map((pass) => ({
      el: pass,
      word: [...pass.querySelectorAll('[data-part="pass-word"]')],
      time: [...pass.querySelectorAll('[data-part="pass-time"]')],
    })),
    targetPlace: parts("mark-target-place"),
    target: parts("target"),
    targetReach: Number(parts("target")[0]?.getAttribute("data-reach")),
  };
}

/**
 * Reads the parts of what is picked. The thick stretches of the path and the ticks are drawn the last pass first, so the
 * first lies on top: they are handed out the first pass first.
 */
function readPick(parts) {
  return {
    leads: parts("pick-leads"),
    ring: parts("pick-ring"),
    track: parts("pick-track"),
    arrow: parts("pick-arrow"),
    seen: parts("pick-seen").reverse(),
    ticks: parts("pick-tick").reverse(),
    tickNumbers: parts("pick-tick-number"),
    list: parts("pick-list"),
    none: parts("pick-none"),
    cursor: parts("pick-cursor"),
    tag: parts("pick-tag"),
    tagBox: parts("pick-tag-box"),
    name: parts("pick-name"),
    range: parts("pick-range"),
    pointerLat: parts("pick-pointer-lat"),
    pointerLon: parts("pick-pointer-lon"),
  };
}

// The map, once read: a click on it is held against what it shows.
let mapView = null;

/** The parts of the path: its laps and their numbers the last one first, so the first lies on top, and what stands on it. */
function readPath(parts) {
  const mark = (name) => ({ group: parts(name), word: parts(`${name}-word`) });
  return {
    laps: parts("lap").reverse(),
    numbers: parts("lap-number").reverse(),
    past: parts("past"),
    nodeTrack: parts("node-track"),
    targetTrack: parts("target-track"),
    flown: parts("flown"),
    brackets: parts("bracket"),
    shift: parts("shift"),
    shiftLine: parts("shift-line"),
    shiftHeads: parts("shift-heads"),
    shiftWord: parts("shift-word"),
    rings: parts("ring"),
    ringWords: parts("ring-word"),
    ap: mark("ap"),
    pe: mark("pe"),
    node: parts("node"),
    impact: { group: parts("impact"), words: [...parts("impact-word"), ...parts("impact-in")] },
    ca: { group: parts("ca"), line: parts("ca-line"), words: [...parts("ca-word"), ...parts("ca-in")] },
  };
}

/**
 * Reads the map: the part "room" is where it stands. The laps and their numbers are drawn the last one first, so the first
 * lies on top; the words of the night, the rings, their minutes and the brackets are used in the order of the drawing.
 * @param {SVGGElement} el  the group with data-plot="track-map"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readTrackMapPlot(el, read) {
  const parts = partsOf(el);
  const strip = parts("strip");
  const stripLow = parts("strip-low");
  const stripBox = rectOf(strip[0]);
  const pathWords = ["night-word", "sun-word", "lap-number", "vessel-word", "ring-word", "shift-word", "ap-word", "pe-word",
    "node-word", "node-in", "impact-word", "impact-in", "ca-word", "ca-in", "pick-tick-number", "pick-list", "pick-none"]
    .flatMap((name) => parts(name));
  const things = readThings(parts);
  const standing = readStand(parts, el);
  pathWords.push(...standWords(standing));
  const room = rectOf(parts("room")[0]);
  mapView = {
    names: [MAP],
    read,
    el,
    room,
    // What the map shows of the body (trackmap.js), and the lines of a close view at the steps of its scales.
    view: viewIn(room, WHOLE_VIEW),
    gridLines: "",
    standing,
    onStrip: standing.scalebar.word,
    grounds: Object.fromEntries(GROUND_PARTS.map((name) => [name, parts(name)])),
    levels: parts("level"),
    night: parts("night"),
    nightShade: parts("night-shade"),
    nightEdge: parts("night-edge"),
    nightWords: parts("night-word"),
    sun: parts("sun"),
    ...readPath(parts),
    strip,
    stripLow,
    strips: [...strip, ...stripLow],
    stripFoot: stripBox.y + stripBox.h,
    stripLowTop: rectOf(stripLow[0]).y,
    vessel: parts("vessel"),
    word: parts("vessel-word"),
    ...things,
    pick: readPick(parts),
    pathWords,
    pathMarks: Object.fromEntries(Object.keys(PATH_MARKS).map((name) => [name, parts(name)])),
    haloed: [...pathWords, ...things.labels, ...things.ranges, ...parts("pass"), ...parts("edge-name"), ...parts("edge-unit"),
      ...parts("pick-range")],
    filled: [...parts("ring"), ...parts("filled"), ...FILLED_KINDS.flatMap((kind) => things.kinds[kind].els), ...things.targetPlace],
    ...nothingDrawn(),
    show: paint,
    stop: stopMap,
  };
  return mapView;
}

/** The lower row's name on green as wide as its name, with what follows it behind the box. */
function paintTag(view) {
  const name = view.read(PICK_NAME) ?? "";
  const wide = (letters) => Math.round(letters * view.letter + ROW_TAG_PAD_PX);
  write(view.name, name);
  set(view.box, "width", wide(name.length));
  set(view.rest, "transform", `translate(${wide(name.length) - wide(view.drawn)},0)`);
}

/**
 * Reads a name on green at the start of the lower row: its box, its name, and "tag-rest", what stands behind it.
 * @param {SVGGElement} el  the group with data-plot="track-tag"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readTrackTagPlot(el, read) {
  const parts = partsOf(el);
  const name = parts("tag-name");
  return {
    names: [PICK_NAME],
    read,
    box: parts("tag-box"),
    name,
    rest: parts("tag-rest"),
    // How wide a letter of the name is, px, and how many the name has as it is drawn.
    letter: parseFloat(name[0].style.fontSize) * CHAR_WIDE,
    drawn: name[0].textContent.length,
    show: paintTag,
  };
}

// The count of a Show key with one digit, with two and with more, px: where it ends and where its baseline is, from the
// left and the top of the key, and its size. From two digits on the mark stands markLeft further left than it is drawn.
const COUNT = { ends: [34, 36, 36], base: [17, 17, 16], size: [14, 14, 11], markLeft: -3 };

// The keys picture, once read: the bright outline follows the mouse between two updates.
let keysView = null;
// The key under the mouse, or null.
let hovered = null;

/**
 * The mark and the count of a Show key in the colours of its state. The count makes room for itself.
 * @param {number|undefined} count  how many the body has of the kind, undefined = not known: no count
 */
function paintShow(key, state, count) {
  const { sign } = key.show;
  sign.style.stroke = sign.getAttribute(`data-color-${state}`);
  const fill = sign.getAttribute(`data-fill-${state}`);
  if (fill !== null) sign.style.fill = fill;
  const digits = count === undefined ? 0 : String(count).length;
  const wide = clamp(digits, 1, COUNT.size.length) - 1;
  // The CSS translate stacks on the transform the mark is drawn with.
  setStyle([key.show.mark], "translate", `${wide > 0 ? COUNT.markLeft : 0}px`);
  write([key.text], count === undefined ? "" : String(count));
  set([key.text], "x", key.show.left + COUNT.ends[wide]);
  set([key.text], "y", key.show.top + COUNT.base[wide]);
  setStyle([key.text], "fontSize", `${COUNT.size[wide]}px`);
}

/**
 * The keys as the model has them: lit, dark, or the grey outline of one that can do nothing now. And the number of
 * orbits, the counts of the Show keys, and the word of the key that sets a waypoint or takes one away.
 */
function paintKeys(view) {
  const keys = view.read(KEYS);
  for (const key of view.keys) {
    const state = keys?.[key.name] ?? "gone";
    const mark = `data-color-${state}`;
    key.box.style.fill = key.box.getAttribute(state === "gone" ? "data-color-gone-fill" : mark);
    key.box.style.stroke = key.box.getAttribute(hovered === key.el && state !== "gone" ? "data-color-hover" : mark);
    // A step key has an arrow head where the others have a word.
    for (const [sign, property] of [[key.text, "fill"], [key.arrow, "stroke"]]) {
      if (sign !== null) sign.style[property] = sign.getAttribute(mark);
    }
    if (key.show !== null) paintShow(key, state, keys?.counts[key.name.slice(SHOW.length)]);
    if (key.name === WAYPOINT_KEY && keys !== undefined) write([key.text], keys.waypointWord);
  }
  if (keys !== undefined) write(view.orbits, String(keys.orbits));
  for (const el of view.orbits) el.style.fill = el.getAttribute(keys?.counting === true ? "data-color-on" : "data-color-gone");
}

/**
 * What a Show key has beside its box and its count: the group of its mark, the mark itself, and the left and the top of
 * the key, px. The box is drawn half its line inside the key. null = the key is none.
 */
function showParts(keyEl, box) {
  const mark = keyEl.querySelector('[data-part="mark"]');
  if (mark === null) return null;
  const { x, y } = rectOf(box);
  const line = parseFloat(box.style.strokeWidth);
  return { mark, sign: mark.querySelector('[data-part="sign"]'), left: x - line / 2, top: y - line / 2 };
}

/**
 * Reads the keys of the bar. Each carries data-track, its name in the keys of tracking.update().
 * @param {SVGGElement} el  the group with data-plot="track-keys"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readTrackKeysPlot(el, read) {
  keysView = {
    names: [KEYS],
    read,
    keys: [...el.querySelectorAll("[data-track]")].map((keyEl) => {
      const box = keyEl.querySelector('[data-part="box"]');
      return {
        el: keyEl,
        name: keyEl.getAttribute("data-track"),
        box,
        text: keyEl.querySelector('[data-part="text"]'),
        arrow: keyEl.querySelector('[data-part="arrow"]'),
        show: showParts(keyEl, box),
      };
    }),
    orbits: partsOf(el)("orbits"),
    show: paintKeys,
  };
  return keysView;
}

/**
 * The bright outline on the key under the mouse.
 * @param {Element|null} el  a [data-track] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  if (keysView !== null) paintKeys(keysView);
}

/**
 * A click on a key, or on the map.
 * @param {Element} el  the [data-track] element that was hit
 * @param {() => void} refresh  repaints the window at once, for a change that no update from the game brings
 * @param {{x: number, y: number}} at  where the click was, in the px el is drawn in
 */
export function clickControl(el, refresh, at) {
  const name = el.getAttribute("data-track");
  const changed = name === MAP_CONTROL ? mapView !== null && tracking.pickAt(hitOf(mapView, at)) : tracking.press(name);
  if (changed) refresh();
}
