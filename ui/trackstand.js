// The pictures of the TRACK window that come with a vessel on the ground: the scales and the ground of a close view, the
// way driven, the laps of a target in orbit with the launch into its plane or its next pass overhead, the dimension line
// to what is picked, and the scale bar. track.js reads the map and calls these with it. From kfd.track.map (tracking.js).

import { CHAR_WIDE, DRAW_MIN_PX } from "./constants.js";
import { fold } from "./groundtrack.js";
import { rangeParts } from "./lengths.js";
import { lonScaleOf, roundUnder } from "./mapview.js";
import { DEG } from "./maths.js";
import { display, px1, set, setStyle, write } from "./svg.js";
import { lineOf, onMap, placeOf, spotAt, spotOf, trackLine } from "./trackmap.js";

// The ticks of the scales of a close view, px: how long one is and how far from the map it starts.
const TICK = { long: 4, off: 3 };
// The numbers of the latitudes, px: how far under its tick the baseline of one lies, and how close to an end of the scale
// one may stand.
const LAT_NUMBER = { drop: 4.32, clear: 6 };
// Two numbers of the longitudes are this far apart at the least, px.
const LON_NUMBERS_APART = 44;
// The ground of a close view is laid out anew when it has moved this share of the map's width from where it was laid:
// up to there it is moved as it is.
const MOVED_MOST = 0.5;
// The open heads of a dimension line, px: how far back along the line and how far to either side.
const HEAD = [8, 4];
// A dimension line: how far beside its middle its number stands, how far under that the baseline of the number lies, and
// how steep the line is before the number stands beside it and not over it.
const NUMBER = { off: 12, drop: 5, beside: 0.35 };
// The pass of the target overhead, px: how far its tick reaches to either side, and the gaps of the dimension line at
// the vessel and at the tick.
const OVER = { half: 9, gaps: [12, 3] };
// The leader of that pass, px: where it starts from the tick, how far past the ring it ends, where its words start from
// there, and the letters of the longest words, "overhead in 12d 3h 51m".
const LEADER = { from: [12, -6.5], past: 10, word: [14, -2], letters: 22 };
// Which way a track runs at a place is read from where it is this many s before and after.
const WAY_S = 5;
// The dashed arrow at the vessel, px: its length on a pad and elsewhere, and where its degrees stand: on a pad from the
// vessel, elsewhere from its tip, where they end.
const ARROW = { pad: 84, over: 60, padWord: [8, -66], overWord: [6, 24] };
// On a pad, px: how far north runs up, and the radius of the arc from north to the heading.
const PAD = { north: 60, arc: 46 };
// The dimension line from the pad to "plane now", px: how far under the pad it lies, where its two leaders start and how
// far they pass it, how far under it its degrees stand, and the length under which it is left out.
const PLANE_LINE = { drop: 40, from: [10, -8], past: 5, turn: 18, least: 16 };
// The words "plane now", px: where they stand from the foot of their mark, and their letters.
const PLANE_WORD = { at: [8, 4], letters: 9 };
// The dimension line to what is picked, px: its gaps at the vessel and at the place, and how far past the place its
// number stands where the line is too short to carry it.
const WAYLINE = { gaps: [14, 13], past: 24 };
// The scale bar, px: how far from the right edge of the map it ends, how long it is at the most, and how far it keeps
// from what the lower row holds.
const BAR = { right: 12, most: 120, clear: 10 };
// The line of the scale bar, px: how far under the baseline of its word it lies, and how far its end ticks reach from it.
const BAR_LINE = { drop: 8, tick: 6 };
// The scale bar stands at this step of Zoom and closer: on a wider map a length is not the same everywhere.
const BAR_FROM_DEG = 90;

/**
 * Reads the parts of the map that this file draws.
 * @param {SVGGElement} el  the map: the clip of the land of a close view stands outside it, among the drawing's clips
 */
export function readStand(parts, el) {
  const part = (...names) => Object.fromEntries(names.map((name) => [name.replace(/^.*-/, ""), parts(name)]));
  return {
    close: {
      group: parts("close"),
      ...part("close-ground", "close-grid", "close-moved", "close-land", "close-coast", "close-thin", "close-strong"),
      onLand: parts("close-grid-land"),
      clip: [...el.ownerSVGElement.querySelectorAll('[data-part="close-land-clip"]')],
      built: null,
    },
    scales: { whole: parts("scale-whole"), ticks: parts("scale-ticks"), lats: parts("scale-lat"), lons: parts("scale-lon") },
    way: { els: parts("way"), drawn: "" },
    target: part("stand-more", "stand-arrow", "stand-ring", "stand-seen"),
    over: { group: parts("over"), ...part("over-tick", "over-dim", "over-off", "over-lead", "over-word") },
    course: { group: parts("course"), ...part("course-line", "course-head", "course-word") },
    pad: { group: parts("pad"), ...part("pad-north", "pad-dim", "pad-plane", "pad-turn", "pad-word") },
    wayline: { group: parts("wayline"), ...part("wayline-line", "wayline-word") },
    scalebar: {
      group: parts("scalebar"),
      ...part("scalebar-line", "scalebar-word"),
      // The lower row, which the binder writes: the bar stands at its right end and has to know how far the row reaches.
      rows: [...el.ownerSVGElement.querySelectorAll('[data-live="kfd.track.row"]')],
    },
  };
}

/** The words this file places on the map: the names keep clear of them, and they stand on the colour of the ground. */
export function standWords(stand) {
  return [...stand.over.off, ...stand.over.word, ...stand.course.word, ...stand.pad.turn, ...stand.pad.word, ...stand.wayline.word];
}

/** A whole number on the half px, where a line of 1 or 3 px is sharp. */
function sharp(at) {
  return Math.round(at) + 0.5;
}

/** A latitude or a longitude as a scale names it: "4N", "36W", "0", "180". */
function degreesWord(degrees, plus, minus) {
  const whole = Math.abs(Math.round(degrees));
  if (whole === 0 || whole === 180) return String(whole);
  return `${whole}${degrees > 0 ? plus : minus}`;
}

/** The whole steps of a scale between two ends, the lower end first. */
function stepsBetween(from, to, step) {
  const steps = [];
  for (let at = Math.ceil(from / step - 1e-9) * step; at <= to + 1e-9; at += step) steps.push(at);
  return steps;
}

/**
 * The two scales. The whole body has the ones of the drawing. A close view has ticks and numbers at a step that fits
 * it, and its lines across the map at the same steps.
 * @returns {string} those lines as a path, "" for the whole body
 */
export function paintScales(piece) {
  const { view, room } = piece;
  const { whole, ticks, lats, lons } = piece.standing.scales;
  display(whole, view.whole);
  display(ticks, !view.whole);
  if (view.whole) {
    display([...lats, ...lons], false);
    return "";
  }
  const foot = room.y + room.h;
  const across = stepsBetween(view.north - view.latSpan, view.north, view.scale)
    .map((lat) => ({ lat, y: sharp(placeOf(piece, [view.west, lat])[1]) }))
    .filter(({ y }) => y > room.y + LAT_NUMBER.clear && y < foot - LAT_NUMBER.clear);
  const down = stepsBetween(view.west, view.west + view.lonSpan, lonScaleOf(view, room.w, LON_NUMBERS_APART))
    .map((lon) => ({ lon, x: sharp(placeOf(piece, [lon, view.north])[0]) }));
  lats.forEach((el, i) => {
    display([el], across[i] !== undefined);
    if (across[i] === undefined) return;
    write([el], degreesWord(across[i].lat, "N", "S"));
    set([el], "y", Math.round(across[i].y + LAT_NUMBER.drop));
  });
  lons.forEach((el, i) => {
    display([el], down[i] !== undefined);
    if (down[i] === undefined) return;
    write([el], degreesWord(fold(down[i].lon), "E", "W"));
    set([el], "x", down[i].x);
  });
  const left = room.x - TICK.off;
  set(ticks, "d", across.slice(0, lats.length).map(({ y }) => `M${left - TICK.long},${y}H${left}`).join("")
    + down.slice(0, lons.length).map(({ x }) => `M${x},${foot + TICK.off}V${foot + TICK.off + TICK.long}`).join(""));
  return across.map(({ y }) => `M${room.x},${y}H${room.x + room.w}`).join("") + down.map(({ x }) => `M${x},${room.y}V${foot}`).join("");
}

/**
 * Outlines of the ground as one path, once for every turn of the body on which they reach into the view or beside it.
 * What an outline has outside its grid is cut away: a grid that goes round the body meets itself at its ends.
 * @param {number[]} reach  [west, south, east, north] of the grid
 * @param {boolean} filled  closed shapes, cut at the edges of the grid. false = lines, without the stretches outside it
 */
function outlinesPath(piece, outlines, [west, south, east, north], filled) {
  const { view } = piece;
  const turns = [-360, 0, 360].filter((turn) => east + turn > view.west - view.lonSpan && west + turn < view.west + 2 * view.lonSpan);
  const inside = ([lon, lat]) => lon >= west && lon <= east && lat >= south && lat <= north;
  let d = "";
  for (const turn of turns) {
    const spot = ([lon, lat]) => placeOf(piece, [Math.min(Math.max(lon, west), east) + turn, Math.min(Math.max(lat, south), north)]);
    for (const outline of outlines) {
      if (filled) {
        d += `${lineOf(outline.map(spot))}Z`;
        continue;
      }
      // Each stretch between two places of which one is on the grid, the runs of them as lines.
      let run = [];
      outline.forEach((place, i) => {
        const next = outline[(i + 1) % outline.length];
        if (inside(place) || inside(next)) run.push(run.length === 0 ? [spot(place), spot(next)] : [spot(next)]);
        else if (run.length > 0) {
          d += lineOf(run.flat());
          run = [];
        }
      });
      if (run.length > 0) d += lineOf(run.flat());
    }
  }
  return d;
}

/** What a close view draws as its ground, from the close ground or without one from the ground of the whole body. */
function shapesOf(ground, close) {
  if (close !== null) {
    const { south, west, rows, cols, step } = close.grid;
    return { land: close.land, thin: close.thin, strong: close.strong, reach: [west, south, west + cols * step, south + rows * step] };
  }
  const land = ground.kind === "sea" ? ground.land : [];
  return { land, thin: ground.kind === "dry" ? ground.levels.flat() : [], strong: [], reach: [-180, -90, 180, 90] };
}

/**
 * The ground of a close view: its colour, its lines at the steps of the scales, and the land and the lines of one height.
 * Those two are laid out once for a ground and a size of the view, and moved as the vessel moves.
 * @param {object} ground  the ground of the whole body, as the model has it
 * @param {object|null} close  the ground of the close view, null = none is read yet
 * @param {string} grid  the lines of paintScales()
 */
export function paintClose(piece, ground, close, grid) {
  const { view, room } = piece;
  const parts = piece.standing.close;
  display(parts.group, !view.whole);
  if (view.whole) {
    parts.built = null;
    return;
  }
  const { kind } = ground;
  setStyle(parts.ground, "fill", parts.ground[0].getAttribute(`data-color-${kind}`));
  setStyle(parts.grid, "stroke", parts.grid[0].getAttribute(`data-color-${kind}`));
  setStyle(parts.grid, "opacity", parts.grid[0].getAttribute(`data-opacity-${kind}`));
  set([...parts.grid, ...parts.onLand], "d", grid);
  display(parts.onLand, kind === "sea");

  const source = close ?? ground;
  const built = parts.built;
  const sized = built !== null && built.source === source && built.lonSpan === view.lonSpan && built.latSpan === view.latSpan;
  const moved = sized ? [(built.west - view.west) / view.lonSpan * room.w, (view.north - built.north) / view.latSpan * room.h] : [0, 0];
  if (!sized || Math.hypot(moved[0], moved[1]) > MOVED_MOST * room.w) {
    const shapes = shapesOf(ground, close);
    parts.built = { source, west: view.west, north: view.north, lonSpan: view.lonSpan, latSpan: view.latSpan };
    // The land is filled, and its shape is also the clip of the lines that are drawn on it alone.
    set([...parts.land, ...parts.clip], "d", outlinesPath(piece, shapes.land, shapes.reach, true));
    set(parts.coast, "d", outlinesPath(piece, shapes.land, shapes.reach, false));
    for (const name of ["thin", "strong"]) set(parts[name], "d", outlinesPath(piece, shapes[name], shapes.reach, false));
    set([...parts.moved, ...parts.clip], "transform", "translate(0,0)");
    return;
  }
  set([...parts.moved, ...parts.clip], "transform", `translate(${px1(moved[0])},${px1(moved[1])})`);
}

/** The way driven: every stretch of it as a line, drawn anew when it grew or the map moved. */
function paintWay(piece, trail) {
  const { els } = piece.standing.way;
  const lines = (trail?.lines ?? []).filter((places) => places.length > 1);
  display(els, lines.length > 0);
  const { view } = piece;
  const drawn = lines.length === 0 ? "" : `${trail.count},${lines[lines.length - 1].at(-1)},${view.west},${view.north},${view.lonSpan}`;
  if (drawn === piece.standing.way.drawn) return;
  piece.standing.way.drawn = drawn;
  set(els, "d", lines.map((places) => {
    // The longitudes run on from one place to the next, so a stretch across 180 has no jump in it.
    let last;
    const spots = places.map(([lon, lat]) => {
      last = last === undefined ? lon : lon + 360 * Math.round((last - lon) / 360);
      return placeOf(piece, [last, lat]);
    });
    return trackLine(piece, spots).d;
  }).join(""));
}

/** An open head at the end of a line, pointing the way the line runs there. Hidden without a line. */
function paintHead(piece, els, spots) {
  const shown = spots !== undefined && spots.length > 1;
  display(els, shown);
  if (!shown) return;
  const [x, y] = spots[spots.length - 1];
  const [fromX, fromY] = spots[spots.length - 2];
  set(els, "transform", `translate(${px1(onMap(piece, x))},${px1(y)}) rotate(${px1(Math.atan2(y - fromY, x - fromX) / DEG)})`);
}

/** A line through places as trackLine() cuts it, or hidden without places. */
function paintTrack(piece, els, places) {
  const shown = places !== null && places.length > 1;
  display(els, shown);
  if (shown) set(els, "d", trackLine(piece, places.map((place) => placeOf(piece, place))).d);
}

/**
 * A dimension line between two places with open heads, and where its number stands: beside its middle, over a line
 * that runs to the right.
 * @param {number[]} gaps  px the line ends short of the first place and of the second
 * @returns {{d: string, x: number, y: number, anchor: string}} the line, "" where the two are too close for one, and
 *   the number with its text-anchor
 */
function dimension([x1, y1], [x2, y2], gaps) {
  const along = Math.atan2(y2 - y1, x2 - x1);
  const [cos, sin] = [Math.cos(along), Math.sin(along)];
  const from = [x1 + gaps[0] * cos, y1 + gaps[0] * sin];
  const to = [x2 - gaps[1] * cos, y2 - gaps[1] * sin];
  const head = ([x, y], way) => lineOf([
    [x + way * (HEAD[0] * cos - HEAD[1] * sin), y + way * (HEAD[0] * sin + HEAD[1] * cos)], [x, y],
    [x + way * (HEAD[0] * cos + HEAD[1] * sin), y + way * (HEAD[0] * sin - HEAD[1] * cos)],
  ]);
  // Two heads need room between the gaps: without it there is no line, and the number stands alone.
  const room = Math.hypot(x2 - x1, y2 - y1) - gaps[0] - gaps[1] >= 2 * HEAD[0];
  return {
    d: room ? lineOf([from, to]) + head(from, 1) + head(to, -1) : "",
    x: Math.round((x1 + x2) / 2 + sin * NUMBER.off),
    y: Math.round((y1 + y2) / 2 - cos * NUMBER.off + NUMBER.drop),
    anchor: Math.abs(sin) < NUMBER.beside ? "middle" : sin > 0 ? "start" : "end",
  };
}

/** A place on the map on the turn of the body that brings it closest to another place, px. */
function nearTo(piece, spot, [x]) {
  return [spot[0] + piece.view.turn * Math.round((x - spot[0]) / piece.view.turn), spot[1]];
}

/**
 * The dashed arrow from the vessel along a heading, with its degrees. Without a heading it is hidden.
 * @param {number|undefined} heading  degrees from north over east
 * @param {boolean} onPad  the long arrow of a pad, its degrees over the vessel: else they stand at its tip
 */
function paintCourse(piece, [x, y], heading, onPad) {
  const { group, line, head, word } = piece.standing.course;
  display(group, heading !== undefined);
  if (heading === undefined) return;
  const long = onPad ? ARROW.pad : ARROW.over;
  const tip = [x + long * Math.sin(heading * DEG), y - long * Math.cos(heading * DEG)];
  set(line, "d", lineOf([[x, y], tip]));
  set(head, "transform", `translate(${px1(tip[0])},${px1(tip[1])}) rotate(${px1(heading - 90)})`);
  const [at, off] = onPad ? [[x, y], ARROW.padWord] : [tip, ARROW.overWord];
  set(word, "x", Math.round(at[0] + off[0]));
  set(word, "y", Math.round(at[1] + off[1]));
  setStyle(word, "textAnchor", onPad ? "start" : "end");
}

/**
 * On a pad: north with the arc to the launch heading, and the dimension line along the latitude of the pad to where the
 * plane of the target crosses it now. That line shows while both its ends are on the map and apart.
 * @param {object|null} launch  the pad of the model's stand, null = the vessel is on no pad
 */
function paintPad(piece, [x, y], launch) {
  const parts = piece.standing.pad;
  display(parts.group, launch !== null);
  if (launch === null) return;
  const { room, view } = piece;
  const turned = launch.heading * DEG;
  const arcEnd = [x + PAD.arc * Math.sin(turned), y - PAD.arc * Math.cos(turned)];
  set(parts.north, "d", `M${sharp(x)},${px1(y)}V${px1(y - PAD.north)}M${px1(x)},${px1(y - PAD.arc)}`
    + `A${PAD.arc},${PAD.arc} 0 ${launch.heading > 180 ? 1 : 0} 1 ${px1(arcEnd[0])},${px1(arcEnd[1])}`);

  const plane = x + launch.cross.east / view.lonSpan * room.w;
  const [padX, planeX, at] = [x, plane, onMap(piece, plane)].map(sharp);
  const line = sharp(y + PLANE_LINE.drop);
  const fits = planeX === at && at < room.x + room.w && Math.abs(planeX - padX) >= PLANE_LINE.least;
  const ends = [Math.min(padX, planeX), Math.max(padX, planeX)];
  set(parts.plane, "d", `M${at},${px1(y + PLANE_LINE.from[1])}V${line + PLANE_LINE.past}`);
  display([...parts.dim, ...parts.turn], fits);
  if (fits) {
    set(parts.dim, "d", `M${padX},${px1(y + PLANE_LINE.from[0])}V${line + PLANE_LINE.past}M${ends[0]},${line}H${ends[1]}`
      + lineOf([[ends[0] + HEAD[0], line - HEAD[1]], [ends[0], line], [ends[0] + HEAD[0], line + HEAD[1]]])
      + lineOf([[ends[1] - HEAD[0], line - HEAD[1]], [ends[1], line], [ends[1] - HEAD[0], line + HEAD[1]]]));
    set(parts.turn, "x", Math.round((padX + planeX) / 2));
    set(parts.turn, "y", Math.round(line) + PLANE_LINE.turn);
  }
  // The words stand right of the line, and left of it where they would leave the map.
  const size = parseFloat(parts.word[0].style.fontSize);
  const left = at + PLANE_WORD.at[0] + PLANE_WORD.letters * size * CHAR_WIDE > room.x + room.w;
  set(parts.word, "x", Math.round(at + (left ? -PLANE_WORD.at[0] : PLANE_WORD.at[0])));
  set(parts.word, "y", Math.round(line) + PLANE_WORD.at[1]);
  setStyle(parts.word, "textAnchor", left ? "end" : "start");
}

/**
 * The next pass of the target over the vessel: its track thick inside the ring, the tick where it is closest with the
 * distance on a dimension line from the vessel, and its time on a leader that ends past the ring.
 * @param {object} stand  the stand of the model: its ring and its pass, each null without it
 */
function paintOver(piece, vessel, stand) {
  const { ring, seen } = piece.standing.target;
  const parts = piece.standing.over;
  const { room } = piece;
  const pass = stand?.pass ?? null;
  paintTrack(piece, ring, stand?.ring ?? null);
  paintTrack(piece, seen, pass?.seen ?? null);
  const at = pass === null ? null : spotAt(piece, pass.seen, pass.ut);
  display(parts.group, at !== null);
  if (at === null) return;

  const [x, y] = nearTo(piece, [onMap(piece, at[0]), at[1]], vessel);
  const before = spotAt(piece, pass.seen, pass.ut - WAY_S) ?? at;
  const after = spotAt(piece, pass.seen, pass.ut + WAY_S) ?? at;
  const across = Math.atan2(after[1] - before[1], after[0] - before[0]) + Math.PI / 2;
  const reach = [Math.cos(across) * OVER.half, Math.sin(across) * OVER.half];
  set(parts.tick, "d", lineOf([[x - reach[0], y - reach[1]], [x + reach[0], y + reach[1]]]));
  const line = dimension(vessel, [x, y], OVER.gaps);
  set(parts.dim, "d", line.d);
  set(parts.off, "x", line.x);
  set(parts.off, "y", line.y);
  setStyle(parts.off, "textAnchor", line.anchor);

  // The leader and its words belong to a tick that is seen: not to one off the map or under one of its two rows.
  const seenTick = x >= room.x && x <= room.x + room.w && y >= piece.stripFoot && y <= piece.stripLowTop;
  display([...parts.lead, ...parts.word], seenTick);
  if (!seenTick) return;

  // The leader runs from the tick to the right, past the ring, and to the left where its words would leave the map.
  const xs = stand.ring.map((place) => nearTo(piece, placeOf(piece, place), vessel)[0]);
  const size = parseFloat(parts.word[0].style.fontSize);
  const east = Math.max(...xs);
  const left = east + LEADER.past + LEADER.word[0] + LEADER.letters * size * CHAR_WIDE > room.x + room.w;
  const way = left ? -1 : 1;
  const end = left ? Math.min(...xs) : east;
  const level = Math.round(y) + LEADER.from[1];
  set(parts.lead, "d", `M${px1(x + way * LEADER.from[0])},${level}H${px1(end + way * LEADER.past)}`);
  set(parts.word, "x", Math.round(end + way * LEADER.word[0]));
  set(parts.word, "y", Math.round(y) + LEADER.word[1]);
  setStyle(parts.word, "textAnchor", left ? "end" : "start");
}

/**
 * The dimension line from the vessel to what is picked, with the bearing and the distance on it. null = none. On the
 * whole body it runs to the place as the map has it, on a close map the short way.
 */
function paintWayline(piece, vessel, to) {
  const { group, line, word } = piece.standing.wayline;
  const spot = to === null ? null : spotOf(piece, [to.lon, to.lat]);
  display(group, spot !== null);
  if (spot === null) return;
  const at = piece.view.whole ? spot : nearTo(piece, spot, vessel);
  const far = rangeParts(to.far);
  const words = `${to.bearing}°  ${far.text} ${far.unit}`;
  const long = Math.hypot(at[0] - vessel[0], at[1] - vessel[1]);
  const wide = words.length * parseFloat(word[0].style.fontSize) * CHAR_WIDE;
  let laid = dimension(vessel, at, WAYLINE.gaps);
  if (long - WAYLINE.gaps[0] - WAYLINE.gaps[1] < wide) {
    // The line is shorter than its number: that stands past the place, on from the vessel, and stays on the map.
    const [cos, sin] = long > 0 ? [(at[0] - vessel[0]) / long, (at[1] - vessel[1]) / long] : [1, 0];
    const anchor = Math.abs(cos) < NUMBER.beside ? "middle" : cos > 0 ? "start" : "end";
    const { x: left, w } = piece.room;
    const reach = { start: [0, wide], middle: [wide / 2, wide / 2], end: [wide, 0] }[anchor];
    const x = Math.min(Math.max(at[0] + cos * WAYLINE.past, left + reach[0]), left + w - reach[1]);
    laid = { d: laid.d, x: Math.round(x), y: Math.round(at[1] + sin * WAYLINE.past + NUMBER.drop), anchor };
  }
  set(line, "d", laid.d);
  write(word, words);
  set(word, "x", laid.x);
  set(word, "y", laid.y);
  setStyle(word, "textAnchor", laid.anchor);
}

/**
 * The scale bar of a close view: the longest round length that fits, with its end ticks and its word over it. A row with
 * a long name reaches as far as the bar: then the bar is left out, and the scales tell the lengths alone.
 */
function paintBar(piece) {
  const { view, room } = piece;
  const { group, line, word, rows } = piece.standing.scalebar;
  const close = !view.whole && view.step <= BAR_FROM_DEG && view.metres > 0;
  const perMetre = close ? room.h / view.latSpan / view.metres : 1;
  const metres = roundUnder(BAR.most / perMetre);
  const [from, to] = [room.x + room.w - BAR.right - metres * perMetre, room.x + room.w - BAR.right].map(sharp);
  // The row as it stands on the screen: what is not displayed in it has no size.
  const rowEnd = () => Math.max(...rows.map((row) => row.getBBox()).map((box) => (box.width > 0 ? box.x + box.width : -Infinity)));
  const shown = close && rowEnd() + BAR.clear <= from;
  display(group, shown);
  if (!shown) return;
  const level = Number(word[0].getAttribute("y")) + BAR_LINE.drop;
  const [over, under] = [level - BAR_LINE.tick, level + BAR_LINE.tick];
  set(line, "d", `M${from},${over}V${under}M${to},${over}V${under}M${from},${level}H${to}`
    + lineOf([[from + HEAD[0], level - HEAD[1]], [from, level], [from + HEAD[0], level + HEAD[1]]])
    + lineOf([[to - HEAD[0], level - HEAD[1]], [to, level], [to - HEAD[0], level + HEAD[1]]]));
  write(word, metres >= 1000 ? `${metres / 1000} km` : `${metres} m`);
  set(word, "x", Math.round((from + to) / 2));
}

/**
 * Everything the map shows of a vessel that stands, beside the things on it. In flight all of it is hidden.
 * @param {object|null} stand  the stand of the model, null in flight and without a vessel
 * @param {number[]|null} vessel  where the box of the vessel is, px
 */
export function paintStand(piece, stand, vessel) {
  const { more, arrow } = piece.standing.target;
  const laps = stand?.more ?? [];
  display(more, laps.length > 0);
  if (laps.length > 0) set(more, "d", laps.map((places) => trackLine(piece, places.map((place) => placeOf(piece, place))).d).join(""));
  paintHead(piece, arrow, stand?.head === true ? stand.targetTrack.map((place) => placeOf(piece, place)) : undefined);
  paintWay(piece, stand?.trail ?? null);
  paintOver(piece, vessel, stand);
  const launch = stand?.pad ?? null;
  paintPad(piece, vessel ?? [0, 0], launch);
  paintCourse(piece, vessel ?? [0, 0], launch?.heading ?? stand?.pass?.course, launch !== null);
  paintWayline(piece, vessel, stand?.way ?? null);
  paintBar(piece);
}

/** True when a view differs from the one the map shows by enough to see: another size, or moved by a part of a px. */
export function viewMoved(piece, view) {
  const { view: shown, room } = piece;
  if (shown.whole !== view.whole || shown.lonSpan !== view.lonSpan || shown.latSpan !== view.latSpan) return true;
  return Math.abs(view.west - shown.west) / view.lonSpan * room.w >= DRAW_MIN_PX
    || Math.abs(view.north - shown.north) / view.latSpan * room.h >= DRAW_MIN_PX;
}
