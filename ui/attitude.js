// The pictures of the FLIGHT window: the ball with the vessel inside, the aim scope with its three rate scales, and the
// aim buttons. All drawn from kfd.att.view, which aim.js works out. binder.js gets the three plot readers,
// picker.js hands over the clicks.

import * as aim from "./aim.js";
import { DRAW_MIN_PX } from "./constants.js";
import { startGlide, stopGlide, stopPicture } from "./glide.js";
import { DEG, add, angleBetween, axesOf, clamp, cross, dot, enu, logPlace, mul, quat, slerp, turnBetween, unit } from "./maths.js";
import { display, lineOf, partsOf, px, set, setStyle } from "./svg.js";

// The name both plots and the buttons hang on.
const VIEW = "kfd.att.view";

// The look of the ball in numbers. The pieces themselves are in the drawing.
// Wall lines, px: at the deepest point, at the rim, at the nearest point. Black edge of the near lines, px a side.
const LINE_DEEP = 1.0;
const LINE_RIM = 1.8;
const LINE_NEAR = 3.4;
const EDGE = 3.2;
// The edge is full this far in front of the rim, as a part of the radius. It grows from nothing, so nothing pops.
const EDGE_FULL_AT = 0.18;
// Far lines dim to this at the deepest point, in four steps: one drawn piece per step.
const DIM = 0.72;
// The horizon is this much wider than the other lines.
const HORIZON_WIDER = 1.3;
// Wall lines inside the nose spot.
const SPOT_WIDER = 1.25;
// Rocket length as a part of the ball's radius. Heading letters fade inside 0.9 of that.
const ROCKET = 0.324;
// The turn path is drawn in this many steps, with an arrowhead every 12 from the 10th on.
const PATH_STEPS = 90;

// The camera never leaves the vessel: 45 degrees off the nose to the right, 15 degrees above its level plane.
// In body axes (right, nose, top): CAM[0] and CAM[1] lie in the screen, CAM[2] points at the viewer.
const CAM_Z = [Math.sin(45 * DEG) * Math.cos(15 * DEG), -Math.cos(45 * DEG) * Math.cos(15 * DEG), Math.sin(15 * DEG)];
const CAM_Y = unit(add([0, 0, 1], mul(CAM_Z, -CAM_Z[2])));
const CAM = [cross(CAM_Y, CAM_Z), CAM_Y, CAM_Z];

// Rate scales: 20 deg/s at the end, on a log scale so the last tenth before "stopped" has room.
const RATE_MAX = 20;
// The aim scope: 90 degrees off at the rim, log scale too.
const SCOPE_MAX = 90;
// A scale number steps aside when the pointer is within this of it, degrees along the arc.
const LABEL_CLEAR = 6;
// The three scales as drawn round the scope: where zero sits (degrees, 0 = right, 90 = down), half the arc,
// and which way plus runs.
const SCALES = {
  roll: { zero: -90, half: 35, way: 1 },
  pitch: { zero: 0, half: 35, way: -1 },
  yaw: { zero: 90, half: 35, way: -1 },
};

// The button under the mouse, and the button plot once it is read.
let hovered = null;
let aimView = null;

/** Puts an element into a layer, on top of what is there. Only when it is not in it already. */
function moveTo(el, layer) {
  if (el.parentNode !== layer) layer.appendChild(el);
}

/**
 * Cuts a curve where it crosses the rim and gives back the pieces of one half.
 * @param {number[][]} points  the curve in camera axes: x right, y up, z at the viewer
 * @param {boolean} far        true = the pieces behind the rim
 */
function runs(points, far) {
  const out = [];
  let run = [];
  let before = null;
  for (const point of points) {
    if (before !== null && before[2] <= 0 !== point[2] <= 0) {
      // The crossing itself, pushed out to the rim. Both halves end on it, so the line has no gap and no step.
      const t = before[2] / (before[2] - point[2]);
      const x = before[0] + (point[0] - before[0]) * t;
      const y = before[1] + (point[1] - before[1]) * t;
      const length = Math.hypot(x, y) || 1;
      const edge = [x / length, y / length, 0];
      run.push(edge);
      if (run.length > 1 && before[2] <= 0 === far) out.push(run);
      run = [edge];
    }
    run.push(point);
    before = point;
  }
  if (run.length > 1 && before[2] <= 0 === far) out.push(run);
  return out;
}

/** How wide a wall line is at a depth: -1 = the deepest point, 0 = the rim, 1 = the nearest point. */
function lineWidth(z) {
  return z <= 0 ? LINE_DEEP + (LINE_RIM - LINE_DEEP) * (1 + z) : LINE_RIM + (LINE_NEAR - LINE_RIM) * z ** 0.85;
}

/** How much of the black edge a depth gets, 0 to 1. */
function edgePart(z) {
  return clamp(z / EDGE_FULL_AT, 0, 1);
}

/**
 * One connected line whose width follows depth, as closed outlines for a filled path.
 * @param {number[][]} run     points in camera axes
 * @param {(p: number[]) => number[]} place  camera axes to the screen
 * @param {(z: number) => number} width     px at a depth
 * @param {((z: number) => number)|null} step  which drawn piece a depth belongs to, null = all in one
 * @param {string[]} into      one text per piece, added to
 */
function ribbon(run, place, width, step, into) {
  const on = run.map(place);
  const left = [];
  const right = [];
  for (let i = 0; i < run.length; i += 1) {
    const a = on[Math.max(0, i - 1)];
    const b = on[Math.min(run.length - 1, i + 1)];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
    const half = width(run[i][2]) / 2;
    const nx = (-(b[1] - a[1]) / length) * half;
    const ny = ((b[0] - a[0]) / length) * half;
    left.push([on[i][0] + nx, on[i][1] + ny]);
    right.push([on[i][0] - nx, on[i][1] - ny]);
  }
  const stepAt = (i) => (step === null ? 0 : step((run[i][2] + run[i + 1][2]) / 2));
  let i = 0;
  while (i < run.length - 1) {
    let j = i;
    while (j + 1 < run.length - 1 && stepAt(j + 1) === stepAt(i)) j += 1;
    const outline = [...left.slice(i, j + 2), ...right.slice(i, j + 2).reverse()];
    // All outlines turn the same way round. Two that cross and turn opposite ways would punch a hole in each other.
    let area = 0;
    for (let k = 0; k < outline.length; k += 1) {
      const p = outline[k];
      const q = outline[(k + 1) % outline.length];
      area += p[0] * q[1] - q[0] * p[1];
    }
    if (area < 0) outline.reverse();
    into[stepAt(i)] += lineOf(outline) + "Z";
    i = j + 1;
  }
}

/**
 * The sky part of the bowl: the far half of the horizon, closed along the rim on the side where up is.
 * That half of the rim is also drawn on its own, over the ground colour of the whole rim.
 */
function drawSky(view, see, place) {
  const up = see([0, 0, 1]);
  const flat = Math.hypot(up[0], up[1]);
  if (flat < 1e-4) {
    // Looking straight along up: the wall behind and the rim are all sky or all ground.
    const sky = up[2] < 0;
    const { cx, cy, r } = view;
    set(view.sky, "d", sky ? `M${px(cx - r)},${px(cy - r)}h${px(2 * r)}v${px(2 * r)}h${px(-2 * r)}Z` : "");
    set(view.rimSky, "d", sky ? `M${px(cx - r)},${px(cy)}A${px(r)},${px(r)} 0 1,0 ${px(cx + r)},${px(cy)}A${px(r)},${px(r)} 0 1,0 ${px(cx - r)},${px(cy)}Z` : "");
    return;
  }
  const e1 = [up[1] / flat, -up[0] / flat, 0];
  let e2 = cross(up, e1);
  if (e2[2] > 0) e2 = mul(e2, -1);
  const out = [up[0] / flat, up[1] / flat, 0];
  const horizon = [];
  const rim = [];
  for (let a = 0; a <= 180; a += 3) horizon.push(place(add(mul(e1, Math.cos(a * DEG)), mul(e2, Math.sin(a * DEG)))));
  for (let a = 0; a <= 180; a += 3) rim.push(place(add(mul(e1, -Math.cos(a * DEG)), mul(out, Math.sin(a * DEG)))));
  set(view.sky, "d", lineOf([...horizon, ...rim]) + "Z");
  set(view.rimSky, "d", lineOf(rim));
}

/** The wall lines. Far: four pieces per colour, dimmer with depth. Near: black edge under, colour over. */
function drawWall(view, see, place) {
  const far = { sky: ["", "", "", ""], gnd: ["", "", "", ""] };
  const near = { sky: [""], gnd: [""] };
  const edge = [""];
  const spot = [""];
  const dimStep = (z) => Math.round((DIM + (1 - DIM) * (1 + z)) * 10) - 7;
  for (const curve of CURVES) {
    const points = curve.points.map(see);
    const wider = curve.kind === "hor" ? HORIZON_WIDER : 1;
    // The horizon is drawn in the sky pieces: the same green.
    const colour = curve.kind === "gnd" ? "gnd" : "sky";
    for (const run of runs(points, true)) {
      ribbon(run, place, (z) => lineWidth(z) * wider, dimStep, far[colour]);
      ribbon(run, place, (z) => lineWidth(z) * wider * SPOT_WIDER, null, spot);
    }
    for (const run of runs(points, false)) {
      ribbon(run, place, (z) => lineWidth(z) * wider + 2 * EDGE * edgePart(z), null, edge);
      ribbon(run, place, (z) => lineWidth(z) * wider, null, near[colour]);
    }
  }
  view.farSky.forEach((el, i) => set([el], "d", far.sky[i]));
  view.farGnd.forEach((el, i) => set([el], "d", far.gnd[i]));
  set(view.spot, "d", spot[0]);
  set(view.nearEdge, "d", edge[0]);
  set(view.nearSky, "d", near.sky[0]);
  set(view.nearGnd, "d", near.gnd[0]);
}

/**
 * Heading letters ride on the far wall, 8 degrees above the horizon. They fade out towards the rim
 * and behind the rocket: a letter that pops in and out is worse than none.
 * @param {number} yawWay  -1 with yaw reversed: east and west trade places, and the letters go with them
 */
function drawLetters(view, yawWay, see, place) {
  for (const letter of view.letters) {
    // Still 8 degrees up, whatever pitch does.
    const heading = yawWay * letter.heading;
    const depth = see(enu(heading, 0))[2];
    const at = place(see(enu(heading, 8)));
    const fromMiddle = Math.hypot(at[0] - view.cx, at[1] - view.cy);
    const show = clamp((-depth - 0.12) / 0.15, 0, 1) * clamp((fromMiddle - view.r * ROCKET * 0.9) / 20, 0, 1);
    display([letter.el], show > 0);
    if (show <= 0) continue;
    set([letter.el], "x", px(at[0]));
    set([letter.el], "y", px(at[1] + 6));
    setStyle([letter.el], "opacity", String(Math.round(show * 100) / 100));
  }
}

/**
 * One marker and its spoke. Thin when far, thick with a black edge when near: stroke, size and edge all
 * follow depth, so nothing jumps when one crosses the rim. Only the layer changes there.
 * @param {number[]|undefined} dir  where it points, east, north, up. undefined = no such marker now
 */
function drawMark(view, mark, dir, see, place) {
  display([mark.el, mark.spoke], dir !== undefined);
  if (dir === undefined) return;
  const q = see(dir);
  const [x, y] = place(q);
  const z = q[2];
  const front = z > 0.02;
  const stroke = z <= 0 ? 1.3 + 0.6 * (1 + z) : 1.9 + 2.3 * z;
  const size = z <= 0 ? 8.5 + (1 + z) : 9.5 + 2.5 * z;
  const edged = edgePart(z);
  // Drawn 10 px in size. The strokes are divided by the scale, or they would grow with it.
  const scale = size / 10;
  moveTo(mark.el, front ? view.nearMarks : view.farMarks);
  moveTo(mark.spoke, front ? view.nearSpokes : view.farSpokes);
  set([mark.el], "transform", `translate(${px(x)},${px(y)})`);
  set(mark.symbol, "transform", `scale(${px(scale)})`);
  display(mark.edge, edged > 0);
  setStyle(mark.edgeLines, "strokeWidth", px((stroke + 2 * EDGE * edged) / scale));
  setStyle(mark.lines, "strokeWidth", px(stroke / scale));
  set(mark.word, "x", px(size * 1.7 + 4));
  setStyle(mark.word, "strokeWidth", px(3.5 * edged));

  // The spoke stops 13 px short of the marker.
  const dx = x - view.cx;
  const dy = y - view.cy;
  const length = Math.hypot(dx, dy) || 1;
  const reach = Math.max(0, (length - 13) / length);
  set([...mark.spokeEdge, ...mark.spokeLine], "x2", px(view.cx + dx * reach));
  set([...mark.spokeEdge, ...mark.spokeLine], "y2", px(view.cy + dy * reach));
  setStyle(mark.spokeEdge, "opacity", px(edged));
}

/**
 * The turn path: along the ball from the nose to the lit marker, in that marker's colour, arrowheads on the way.
 * @param {number[]} nose  where the nose points, east, north, up
 */
function drawTurnPath(view, nose, about, see, place) {
  let farPath = "";
  let nearPath = "";
  const target = about.target;
  const angle = target === undefined ? 0 : angleBetween(nose, target);
  // Under 2 degrees the path is shorter than its own arrowhead. And straight behind there is no shortest way.
  if (angle > 2 * DEG && angle < 179.5 * DEG) {
    const points = [];
    for (let i = 0; i <= PATH_STEPS; i += 1) {
      const a = Math.sin((1 - i / PATH_STEPS) * angle) / Math.sin(angle);
      const b = Math.sin((i / PATH_STEPS) * angle) / Math.sin(angle);
      points.push(see(add(mul(nose, a), mul(target, b))));
    }
    for (const run of runs(points, true)) farPath += lineOf(run.map(place));
    for (const run of runs(points, false)) nearPath += lineOf(run.map(place));
    for (let i = 10; i < PATH_STEPS - 6; i += 12) {
      const before = place(points[i - 1]);
      const after = place(points[i + 1]);
      const along = Math.atan2(after[1] - before[1], after[0] - before[0]);
      const [x, y] = place(points[i]);
      // 2.6 rad off the way of travel, either side: the two barbs of an arrowhead, 7 px long.
      const head = [2.6, -2.6].map((da) => `M${px(x)},${px(y)}L${px(x + 7 * Math.cos(along + da))},${px(y + 7 * Math.sin(along + da))}`).join("");
      if (points[i][2] <= 0) farPath += head;
      else nearPath += head;
    }
    setStyle([...view.farPath, ...view.nearPath], "stroke", view.colours[about.lit]);
  }
  set(view.farPath, "d", farPath);
  set(view.nearPath, "d", nearPath);
  set(view.nearPathEdge, "d", nearPath);
}

/**
 * Draws the ball at one attitude. All of it: this runs at every frame of a glide.
 * @param {number[][]} body  the vessel's right, nose and top as east, north, up
 */
function drawBall(view, body) {
  const about = view.about;
  const place = (q) => [view.cx + view.r * q[0], view.cy - view.r * q[1]];
  // East, north, up to camera axes in one step: the body axes turn, the camera stays on them.
  const turn = CAM.map((row) => add(add(mul(body[0], row[0]), mul(body[1], row[1])), mul(body[2], row[2])));
  const see = (dir) => [dot(turn[0], dir), dot(turn[1], dir), dot(turn[2], dir)];

  drawSky(view, see, place);
  drawWall(view, see, place);
  drawLetters(view, about.ways.yaw, see, place);
  for (const mark of view.marks) drawMark(view, mark, about.dirs[mark.name], see, place);
  drawTurnPath(view, body[1], about, see, place);
}

/** Stops the glide and forgets what is drawn. The next show puts the ball straight in its place. */
function stopBall(view) {
  stopGlide(view);
  view.drawn = null;
  view.sign = null;
}

/** Turns the ball to the newest attitude, gliding there over one update. */
function paintBall(view) {
  const about = view.read(VIEW);
  const live = about !== undefined && about.body !== null;
  display(view.live, live);
  if (!live) {
    stopBall(view);
    return;
  }
  view.about = about;
  const to = quat(about.body);
  // What else the picture depends on: which markers there are and where, which one is lit, which turns are reversed.
  const sign = JSON.stringify([about.lit, about.dirs, about.ways]);

  if (view.drawn === null) {
    view.drawn = to;
    view.sign = sign;
    drawBall(view, about.body);
    return;
  }
  // A vessel that holds still costs the browser nothing. The step is measured against what is on screen,
  // so a slow drift adds up until it shows.
  if (sign === view.sign && turnBetween(view.drawn, to) * view.r < DRAW_MIN_PX) return;
  view.sign = sign;
  // From whatever is drawn now, also in the middle of the last glide.
  const from = view.drawn;
  startGlide(view, (t) => {
    view.drawn = slerp(from, to, t);
    drawBall(view, axesOf(view.drawn));
  });
}

// The grid, once, as directions on the ball: meridians every 45 degrees, rings at 45 above and below, the horizon.
// A point every 3 degrees, 2 on the horizon: finer does not show on a ball of 372 px.
const CURVES = [];
for (let heading = 0; heading < 360; heading += 45) {
  const above = [];
  const below = [];
  // From 0: both halves start on the horizon. One step off it and every meridian has a hole there.
  for (let pitch = 0; pitch <= 90; pitch += 3) {
    above.push(enu(heading, pitch));
    below.push(enu(heading, -pitch));
  }
  CURVES.push({ kind: "sky", points: above }, { kind: "gnd", points: below });
}
{
  const above = [];
  const below = [];
  const level = [];
  for (let heading = 0; heading <= 360; heading += 3) {
    above.push(enu(heading, 45));
    below.push(enu(heading, -45));
  }
  for (let heading = 0; heading <= 360; heading += 2) level.push(enu(heading, 0));
  CURVES.push({ kind: "sky", points: above }, { kind: "gnd", points: below }, { kind: "hor", points: level });
}

/** One marker of the ball with its spoke, as the parts drawMark() moves. */
function readMark(globeEl, markEl) {
  const name = markEl.getAttribute("data-marker");
  const inMark = partsOf(markEl);
  const spoke = globeEl.querySelector(`[data-spoke="${name}"]`);
  const inSpoke = partsOf(spoke);
  return {
    name,
    el: markEl,
    symbol: inMark("symbol"),
    edge: inMark("edge"),
    edgeLines: inMark("edge-line"),
    lines: inMark("line"),
    word: inMark("word"),
    spoke,
    spokeEdge: inSpoke("spoke-edge"),
    spokeLine: inSpoke("spoke-line"),
  };
}

/**
 * Reads the ball: its place and size, and its moving pieces.
 * @param {SVGGElement} el  the group with data-plot="att-globe"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readGlobePlot(el, read) {
  const number = (mark) => Number(el.getAttribute(mark));
  const parts = partsOf(el);
  const marks = [...el.querySelectorAll("[data-marker]")].map((markEl) => readMark(el, markEl));
  // The marker's own colour, as drawn. The turn path borrows it.
  const colours = {};
  for (const mark of marks) colours[mark.name] = mark.lines[0].style.stroke;
  return {
    el,
    names: [VIEW],
    read,
    // Middle and radius of the ball, px in the home slot.
    cx: number("data-cx"),
    cy: number("data-cy"),
    r: number("data-r"),
    // Everything that needs an attitude. Without one only the rocket in its empty bowl is left.
    live: parts("live"),
    sky: parts("sky"),
    rimSky: parts("rim-sky"),
    // Four pieces each, dimmest first.
    farSky: parts("far-sky"),
    farGnd: parts("far-gnd"),
    spot: parts("spot-lines"),
    nearEdge: parts("near-edge"),
    nearSky: parts("near-sky"),
    nearGnd: parts("near-gnd"),
    letters: parts("letter").map((letterEl) => ({ el: letterEl, heading: Number(letterEl.getAttribute("data-heading")) })),
    farPath: parts("far-path"),
    nearPath: parts("near-path"),
    nearPathEdge: parts("near-path-edge"),
    // The four layers a marker and its spoke move between. One element each.
    farSpokes: parts("far-spokes")[0],
    farMarks: parts("far-marks")[0],
    nearSpokes: parts("near-spokes")[0],
    nearMarks: parts("near-marks")[0],
    marks,
    colours,
    // about = the newest values. drawn = the attitude on screen now, as a rotation. sign = the markers on screen.
    // glide and frame = the glide in progress (glide.js).
    about: null,
    drawn: null,
    sign: null,
    glide: null,
    frame: 0,
    show: paintBall,
    stop: stopBall,
  };
}

/** Where a rate sits on its scale, degrees round the scope. */
function scaleAngle(scale, rate) {
  return scale.zero + scale.way * scale.half * logPlace(rate, RATE_MAX);
}

/**
 * One rate scale: its pointer, the green from zero to the pointer, and the numbers the pointer covers.
 * @param {number} rate  deg/s. NaN = no data
 */
function drawScale(view, axis, rate) {
  const scale = SCALES[axis];
  const parts = view.scales[axis];
  const there = Number.isFinite(rate);
  display(parts.pointer, there);
  // Under 0.04 deg/s the green would be a sliver next to the pointer.
  display(parts.fill, there && Math.abs(rate) > 0.04);
  if (!there) {
    for (const label of parts.labels) display([label.el], true);
    return;
  }
  const at = scaleAngle(scale, rate);
  // Drawn at zero. Turned round the middle of the scope.
  set(parts.pointer, "transform", `rotate(${px(at - scale.zero)},${px(view.cx)},${px(view.cy)})`);
  // The green runs from zero to the pointer, down the middle of the band.
  const arc = [];
  const from = scale.zero;
  const steps = Math.max(1, Math.ceil(Math.abs(at - from) / 2));
  for (let k = 0; k <= steps; k += 1) {
    const a = (from + ((at - from) * k) / steps) * DEG;
    arc.push([view.cx + view.band * Math.cos(a), view.cy + view.band * Math.sin(a)]);
  }
  set(parts.fill, "d", lineOf(arc));
  for (const label of parts.labels) display([label.el], Math.abs(scaleAngle(scale, label.rate) - at) > LABEL_CLEAR);
}

/** Draws the scope at one set of values: [marker x, marker y, roll, pitch, yaw]. NaN = not there. */
function drawScope(view, values) {
  const [x, y] = values;
  const aimed = Number.isFinite(x);
  display(view.aim, aimed);
  if (aimed) {
    set(view.aimLines, "x2", px(x));
    set(view.aimLines, "y2", px(y));
    set([view.aimMark], "transform", `translate(${px(x)},${px(y)})`);
  }
  Object.keys(SCALES).forEach((axis, i) => drawScale(view, axis, values[2 + i]));
}

/** The lit marker's own symbol on the scope, copied from the ball. Copied again only when another one is lit. */
function copyLitSymbol(view, lit) {
  if (lit === view.shownLit) return;
  view.shownLit = lit;
  view.aimMark.replaceChildren();
  const source = lit === null ? null : view.el.ownerSVGElement.querySelector(`[data-marker="${lit}"] [data-part="lines"]`);
  if (source === null) return;
  // The copy keeps the 10 px size it was drawn in.
  const copy = source.cloneNode(true);
  copy.removeAttribute("id");
  for (const el of copy.querySelectorAll("[id]")) el.removeAttribute("id");
  for (const el of copy.querySelectorAll('[data-part="line"]')) el.style.strokeWidth = "2.5";
  view.aimMark.appendChild(copy);
  for (const el of view.aimColoured) el.style.stroke = copy.querySelector('[data-part="line"]').style.stroke;
}

/** Where the lit marker sits on the scope, px: [x, y]. NaN for both without a marker or without an attitude. */
function aimOnScope(view, about) {
  if (about.body === null || about.target === undefined) return [NaN, NaN];
  // The marker in the vessel's own axes: right and top span the scope, the nose is its middle.
  const right = dot(about.target, about.body[0]);
  const top = dot(about.target, about.body[2]);
  const off = angleBetween(about.target, about.body[1]) / DEG;
  const across = Math.hypot(right, top) || 1e-9;
  // Past 90 degrees off the marker waits on the rim.
  const out = view.r * logPlace(off, SCOPE_MAX);
  return [view.cx + (out * right) / across, view.cy - (out * top) / across];
}

/** Puts the lit marker on the scope where the nose has to go, and the three rates on their scales. */
function paintScope(view) {
  const about = view.read(VIEW);
  if (about === undefined) {
    stopPicture(view);
    drawScope(view, [NaN, NaN, NaN, NaN, NaN]);
    view.shownLit = undefined;
    view.aimMark.replaceChildren();
    return;
  }
  copyLitSymbol(view, about.lit);

  const [x, y] = aimOnScope(view, about);
  const number = (value) => (value === undefined ? NaN : clamp(value, -RATE_MAX, RATE_MAX));
  const to = [x, y, number(about.rates.roll), number(about.rates.pitch), number(about.rates.yaw)];

  if (view.drawn === null) {
    view.drawn = to;
    drawScope(view, to);
    return;
  }
  const from = view.drawn;
  startGlide(view, (t) => {
    // A value that just came or went has nothing to glide from: it jumps.
    view.drawn = to.map((end, i) => (Number.isFinite(end) && Number.isFinite(from[i]) ? from[i] + (end - from[i]) * t : end));
    drawScope(view, view.drawn);
  });
}

/**
 * Reads the aim scope and the three rate scales round it.
 * @param {SVGGElement} el  the group with data-plot="att-scope"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readScopePlot(el, read) {
  const number = (mark) => Number(el.getAttribute(mark));
  const parts = partsOf(el);
  const scales = {};
  for (const axis of Object.keys(SCALES)) {
    scales[axis] = {
      pointer: parts(`pointer-${axis}`),
      fill: parts(`fill-${axis}`),
      labels: parts(`label-${axis}`).map((labelEl) => ({ el: labelEl, rate: Number(labelEl.getAttribute("data-rate")) })),
    };
  }
  return {
    el,
    names: [VIEW],
    read,
    // Middle and radius of the scope, and the radius down the middle of the rate bands. px in the home slot.
    cx: number("data-cx"),
    cy: number("data-cy"),
    r: number("data-r"),
    band: number("data-band"),
    aim: parts("aim"),
    aimLines: [...parts("aim-edge"), ...parts("aim-line")],
    aimColoured: parts("aim-line"),
    // One element: the copy of the lit marker's symbol goes inside it.
    aimMark: parts("aim-mark")[0],
    scales,
    shownLit: undefined,
    drawn: null,
    glide: null,
    frame: 0,
    show: paintScope,
    stop: stopPicture,
  };
}

/** on, off, or gone for a marker that is not there. */
function buttonState(button) {
  if (button.flip !== null) return aim.isFlipped(button.flip) ? "on" : "off";
  if (button.mode !== null) return aim.useIs(button.mode) ? "on" : "off";
  return aim.markerState(button.name);
}

/** Paints the aim buttons, the switch and the invert buttons: lit, dark, or grey for a marker that is not there. */
function paintAim(view) {
  for (const button of view.buttons) {
    const state = buttonState(button);
    const mark = `data-color-${state}`;
    button.box.style.fill = button.box.getAttribute(state === "gone" ? "data-color-gone-fill" : mark);
    // Bright outline under the mouse, but not on a button that does nothing.
    button.box.style.stroke = button.box.getAttribute(hovered === button.el && state !== "gone" ? "data-color-hover" : mark);
    button.text.style.fill = button.text.getAttribute(mark);
  }
}

/**
 * Reads the aim buttons, the SAS / GUIDE switch and the three invert buttons.
 * @param {SVGGElement} el  the group with data-plot="att-aim"
 * @param {(name: string) => *} read  the binder's value of a name. Not used: the buttons paint from what aim.js holds.
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readAimPlot(el, read) {
  aimView = {
    el,
    names: [VIEW],
    read,
    buttons: [...el.querySelectorAll("[data-aim], [data-aimmode], [data-invert]")].map((buttonEl) => ({
      el: buttonEl,
      // Two of the three are null: a button names a marker, a use, or a turn to reverse.
      name: buttonEl.getAttribute("data-aim"),
      mode: buttonEl.getAttribute("data-aimmode"),
      flip: buttonEl.getAttribute("data-invert"),
      box: buttonEl.querySelector('[data-part="box"]'),
      text: buttonEl.querySelector('[data-part="text"]'),
    })),
    show: paintAim,
  };
  return aimView;
}

/**
 * The bright outline on the button under the mouse.
 * @param {Element|null} el  a [data-aim], [data-aimmode] or [data-invert] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  if (aimView !== null) paintAim(aimView);
}

/**
 * A click on an aim button, on the switch or on an invert button.
 * @param {Element} el  the [data-aim], [data-aimmode] or [data-invert] element that was hit
 * @param {() => void} refresh  repaints the window at once: in a pause no update ever comes
 */
export function clickControl(el, refresh) {
  const flip = el.getAttribute("data-invert");
  const use = el.getAttribute("data-aimmode");
  if (flip !== null) aim.flipTurn(flip);
  else if (use !== null) aim.setUse(use);
  // A button with nothing to aim at does nothing.
  else if (!aim.aimAt(el.getAttribute("data-aim"))) return;
  refresh();
}
