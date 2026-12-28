// The pictures of the DOCK window: the docking cam with its three curved scales, the side view and the top view, and the
// twelve keys. All drawn from kfd.dock.view, which alignment.js works out. binder.js gets the three plot readers.

import { glideTo, stopPicture } from "./glide.js";
import {
  DOCK_ACROSS_MOST_M, DOCK_ARROW_FROM_M, DOCK_BULGE_MOST_PX, DOCK_BULGE_POWER, DOCK_CAM_FOCAL_PX, DOCK_CAM_NEAREST_M,
  DOCK_PORT_RADIUS_M, DOCK_SET_POINT_M, DOCK_TILT_LIMIT_DEG,
} from "./constants.js";
import { DEG, clamp, logPlace } from "./maths.js";
import { colour, display, lineOf, partsOf, px, set, setStyle, write } from "./svg.js";

// The name the three plots hang on.
const VIEW = "kfd.dock.view";

// A turn counts as the px it moves a point this far from its middle: the pointers of the cam ride that far out.
const TURN_REACH_PX = 140;

// Half the arc of a curved scale, degrees, as drawn. And which way plus runs round the cam on each: the pointer stands where
// the port is, so on the side of the key that takes the vessel there.
const SCALE_HALF_DEG = 35;
const SCALE_WAY = { roll: -1, pitch: 1, yaw: 1 };
// A curved scale ends at this angle, degrees. The marks in the drawing stand for 1, 2, 5, 10 and this.
const SCALE_MOST_DEG = 20;
// The cam sees a port only while the nose is within this of the way into it, degrees. Past 90 the port is behind the vessel,
// and tan would put it back on the screen on the wrong side.
const CAM_SEES_DEG = 85;
// The bulge ring is drawn as this many straight pieces.
const RING_STEPS = 180;

// An extension line of a double arrow starts this far from the port's edge and ends this far past the arrow, px. The line
// at the target port is drawn that way in the drawing.
const EXT_GAP_PX = 4;
const EXT_PAST_PX = 5;

/**
 * How far one bulge lifts the ring at a point, px.
 * @param {number} height  of the bulge, px: plus bulges to its plus side (right, down), minus to the other
 * @param {number} cos  of the angle between the point and the plus side, seen from the middle of the cam
 */
function bulgeAt(height, cos) {
  const toward = Math.sign(height) * cos;
  return toward > 0 ? Math.abs(height) * toward ** DOCK_BULGE_POWER : 0;
}

/**
 * The ring of the cam as a closed line.
 * @param {number} right  height of the bulge of the yaw, px: plus bulges right, minus left
 * @param {number} down   height of the bulge of the pitch, px: plus bulges down, minus up
 */
function ringLine(view, right, down) {
  const points = [];
  for (let step = 0; step < RING_STEPS; step += 1) {
    const angle = ((step * 360) / RING_STEPS) * DEG;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const r = view.ringR + bulgeAt(right, cos) + bulgeAt(down, sin);
    points.push([view.cx + r * cos, view.cy + r * sin]);
  }
  return lineOf(points) + "Z";
}

/** The height of a bulge for an angle off, px: at the tilt limit it touches the dashed circle. Signed as the angle. */
function bulgeHeight(view, degrees) {
  const height = (Math.abs(degrees) / DOCK_TILT_LIMIT_DEG) * (view.circleR - view.ringR);
  return Math.sign(degrees) * Math.min(DOCK_BULGE_MOST_PX, height);
}

/**
 * The cam as numbers: where the port is and how large (px), how it is turned (degrees), where the three pointers stand
 * (degrees round the cam from the middle of their scale) and how high the two bulges are (px, plus = right and down).
 */
function camScene(view, about) {
  const seen = Math.abs(about.pitch) < CAM_SEES_DEG && Math.abs(about.yaw) < CAM_SEES_DEG;
  const z = Math.max(about.z, DOCK_CAM_NEAREST_M);
  const pointer = (axis) => SCALE_WAY[axis] * SCALE_HALF_DEG * logPlace(about[axis], SCALE_MOST_DEG);
  return [
    // The port stands left when the vessel is right of its axis or the nose points right, and low when the vessel is high
    // or the nose points up.
    seen ? view.cx + DOCK_CAM_FOCAL_PX * (-about.x / z - Math.tan(about.yaw * DEG)) : NaN,
    seen ? view.cy - DOCK_CAM_FOCAL_PX * (-about.y / z - Math.tan(about.pitch * DEG)) : NaN,
    seen ? (DOCK_CAM_FOCAL_PX * DOCK_PORT_RADIUS_M) / z : NaN,
    // A vessel rolled right sees the port turned left.
    -about.roll,
    pointer("roll"),
    pointer("pitch"),
    pointer("yaw"),
    // The ring bulges to the side the nose is off: right for a nose that points right, down for one that points low.
    bulgeHeight(view, about.yaw),
    bulgeHeight(view, -about.pitch),
  ];
}

/** Draws the cam at one set of numbers, in the order of camScene(). This runs at every frame of a glide. */
function drawCam(view, scene) {
  const [x, y, r, turn, roll, pitch, yaw, right, down] = scene;
  const seen = Number.isFinite(x);
  display(view.port, seen);
  if (seen) {
    // Drawn one unit in radius round 0,0, with its up mark at the top. Its outlines are divided by the size, or they
    // would grow with it.
    set(view.port, "transform", `translate(${px(x)},${px(y)}) rotate(${px(turn)}) scale(${px(r, 3)})`);
    setStyle(view.portLines, "strokeWidth", px(view.portLine / r, 4));
  }
  set(view.ticks, "transform", `rotate(${px(turn)},${view.middle})`);
  // Each pointer is drawn at the middle of its scale.
  set(view.pointers.roll, "transform", `rotate(${px(roll)},${view.middle})`);
  set(view.pointers.pitch, "transform", `rotate(${px(pitch)},${view.middle})`);
  set(view.pointers.yaw, "transform", `rotate(${px(yaw)},${view.middle})`);
  set(view.ring, "d", ringLine(view, right, down));

  // A bulge across the dashed circle is filled: the part of the drawing fills what lies between the two lines of each pair.
  const over = view.about.over;
  display(view.over, over.yaw || over.pitch);
  if (over.yaw || over.pitch) {
    const plain = ringLine(view, 0, 0);
    const yawFill = over.yaw ? ringLine(view, right, 0) + plain : "";
    const pitchFill = over.pitch ? ringLine(view, 0, down) + plain : "";
    set(view.over, "d", yawFill + pitchFill);
  }
}

/** Puts the cam at the newest place of the vessel. Without a place: no port, no ring, no pointers, and a grey circle. */
function paintCam(view) {
  const about = view.read(VIEW);
  const live = about !== undefined && about.live;
  display(view.live, live);
  const green = live && about.green.cam;
  if (green !== view.shownGreen) {
    colour(view.circle, "stroke", green);
    view.shownGreen = green;
  }
  if (!live) {
    stopPicture(view);
    display(view.over, false);
    display(view.port, false);
    view.sign = null;
    return;
  }
  view.about = about;
  const to = camScene(view, about);
  // The port turns the short way round: at 180 degrees the roll jumps to -180.
  if (view.drawn !== null) view.drawn[3] += 360 * Math.round((to[3] - view.drawn[3]) / 360);
  // The amber fill follows the two flags, also when the ring itself hardly moves.
  const sign = `${about.over.yaw}${about.over.pitch}`;
  const force = sign !== view.sign;
  view.sign = sign;
  glideTo(view, to, force, (scene) => drawCam(view, scene));
}

/**
 * Reads the docking cam and the three curved scales round it.
 * @param {SVGGElement} el  the group with data-plot="dock-cam"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readCamPlot(el, read) {
  const number = (mark) => Number(el.getAttribute(mark));
  const parts = partsOf(el);
  const pointers = { roll: parts("pointer-roll"), pitch: parts("pointer-pitch"), yaw: parts("pointer-yaw") };
  const turn = TURN_REACH_PX * DEG;
  return {
    el,
    names: [VIEW],
    read,
    // Middle of the cam, radius of the plain ring and of the dashed circle, width of the port's outlines. px in the body
    // of the window.
    cx: number("data-cx"),
    cy: number("data-cy"),
    ringR: number("data-ring"),
    circleR: number("data-circle"),
    portLine: number("data-port-line"),
    middle: `${px(number("data-cx"))},${px(number("data-cy"))}`,
    port: parts("port"),
    portLines: parts("port-line"),
    over: parts("over"),
    circle: parts("circle"),
    ring: parts("ring"),
    ticks: parts("ticks"),
    pointers,
    // What is only there with a place to show. The port also goes when the vessel looks away from it.
    live: [...parts("ring"), ...parts("ticks"), ...pointers.roll, ...pointers.pitch, ...pointers.yaw],
    levers: [1, 1, 1, turn, turn, turn, turn, 1, 1],
    about: null,
    sign: null,
    shownGreen: undefined,
    drawn: null,
    glide: null,
    frame: 0,
    show: paintCam,
    stop: stopPicture,
  };
}

/**
 * Draws one view. This runs at every frame of a glide.
 * @param {number[]} scene  how far out the vessel's port stands and how far off the centre line, px, and its tilt, degrees
 */
function drawView(view, scene) {
  const [along, across, tilt] = scene;
  // A place of the view on the screen: px out from the face of the target port, and px off its centre line to the side
  // that is up in the side view and right in the top view.
  const at = (out, off) => [view.x + out * view.cos + off * view.sin, view.y + out * view.sin - off * view.cos];
  const point = (place) => `${px(place[0])},${px(place[1])}`;

  // The vessel is drawn with the middle of its port's face on 0,0 and the disc to the right of it.
  const face = at(along, across);
  set(view.vessel, "transform", `translate(${point(face)}) rotate(${px(view.turn - tilt)})`);

  // The line along the vessel's own axis, from its port to the plane of the target port's face.
  const hit = at(0, across - along * Math.tan(tilt * DEG));
  set(view.axis, "x1", px(face[0]));
  set(view.axis, "y1", px(face[1]));
  set(view.axis, "x2", px(hit[0]));
  set(view.axis, "y2", px(hit[1]));

  // The double arrow starts at the target port, as drawn. Its other end follows the vessel's port.
  const tip = at(along, view.arrow);
  set(view.arrowLine, "x2", px(tip[0]));
  set(view.arrowLine, "y2", px(tip[1]));
  set(view.head, "transform", `translate(${point(tip)}) rotate(${px(view.turn)})`);
  const from = at(along, across + view.portHalf + EXT_GAP_PX);
  const to = at(along, view.arrow + EXT_PAST_PX);
  set(view.ext, "x1", px(from[0]));
  set(view.ext, "y1", px(from[1]));
  set(view.ext, "x2", px(to[0]));
  set(view.ext, "y2", px(to[1]));

  // The number sits at the middle of the arrow, and stays put once the arrow is too short to carry it.
  const number = at(Math.max(along / 2, view.numberFrom), view.arrow);
  set(view.number, "x", px(number[0] + view.numberDx));
  set(view.number, "y", px(number[1] + view.numberDy));
}

/** The range as the views write it: one decimal, none from 100 m so it stays inside the window. */
function rangeText(metres) {
  // 99.95 is where one decimal would round up to 100.0.
  return metres.toFixed(metres < 99.95 ? 1 : 0);
}

/** Puts one view at the newest place of the vessel. Without a place only the wall, the port and the dotted lines stay. */
function paintView(view) {
  const about = view.read(VIEW);
  const live = about !== undefined && about.live;
  display(view.live, live);
  const green = live && about.green[view.which];
  if (green !== view.shownGreen) {
    colour(view.guides, "stroke", green);
    view.shownGreen = green;
  }
  if (!live) {
    stopPicture(view);
    display(view.far, false);
    display(view.arrowGroup, false);
    return;
  }

  // Past the set point the vessel waits at it, and a break in the dotted lines and in the arrow says that there is more.
  display(view.far, about.z > DOCK_SET_POINT_M);
  display(view.arrowGroup, about.z >= DOCK_ARROW_FROM_M);
  write(view.range, rangeText(about.range));
  const side = view.which === "side";
  const to = [
    clamp(about.z, 0, DOCK_SET_POINT_M) * view.scale,
    clamp(side ? about.y : about.x, -DOCK_ACROSS_MOST_M, DOCK_ACROSS_MOST_M) * view.scale,
    // A nose that points up or right turns the far side of the disc down or left. It stops where the curved scales end.
    clamp(side ? -about.pitch : -about.yaw, -SCALE_MOST_DEG, SCALE_MOST_DEG),
  ];
  glideTo(view, to, false, (scene) => drawView(view, scene));
}

/**
 * Reads the side view or the top view. The two are one picture: the top view is the side view turned a quarter.
 * @param {SVGGElement} el  the group with data-plot="dock-view"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readViewPlot(el, read) {
  const number = (mark) => Number(el.getAttribute(mark));
  const parts = partsOf(el);
  const numberEl = parts("number")[0];
  const turn = number("data-turn");
  return {
    el,
    names: [VIEW],
    read,
    // "side" shows the offset up and down and the pitch, "top" the offset left and right and the yaw.
    which: el.getAttribute("data-view"),
    // The middle of the target port's face, and the way out of it in degrees: 0 = to the right, 90 = down the screen.
    x: number("data-x"),
    y: number("data-y"),
    turn,
    cos: Math.cos(turn * DEG),
    sin: Math.sin(turn * DEG),
    // px per metre, how far the double arrow runs from the centre line, and half the width of a port's face. All px.
    scale: number("data-scale"),
    arrow: number("data-arrow"),
    portHalf: number("data-port"),
    guides: parts("guide"),
    vessel: parts("vessel"),
    axis: parts("axis"),
    // The whole double arrow, and its three parts that follow the vessel's port.
    arrowGroup: parts("arrow"),
    arrowLine: parts("arrow-line"),
    head: parts("head"),
    ext: parts("ext"),
    // The breaks in the dotted lines and in the arrow.
    far: parts("break"),
    number: [numberEl],
    range: parts("range"),
    // The number keeps at least this far out along the arrow, px, and sits this far from the arrow's middle.
    numberFrom: Number(numberEl.getAttribute("data-from")),
    numberDx: Number(numberEl.getAttribute("data-dx")),
    numberDy: Number(numberEl.getAttribute("data-dy")),
    live: [...parts("vessel"), ...parts("axis"), numberEl],
    levers: [1, 1, TURN_REACH_PX * DEG],
    shownGreen: undefined,
    drawn: null,
    glide: null,
    frame: 0,
    show: paintView,
    stop: stopPicture,
  };
}

/** Lights the keys the vessel needs now, and darkens the rest. */
function paintKeys(view) {
  const about = view.read(VIEW);
  const lit = about !== undefined && about.live ? about.lit : "";
  if (lit === view.shownLit) return;
  view.shownLit = lit;
  for (const key of view.keys) colour(key.els, "fill", lit.includes(key.letter));
}

/**
 * Reads the twelve keys round the pictures.
 * @param {SVGGElement} el  the group with data-plot="dock-keys"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readKeysPlot(el, read) {
  return {
    el,
    names: [VIEW],
    read,
    // Each key with its letter and its pieces: the box, the letter and, on a key that moves the vessel, the arrow head.
    keys: [...el.querySelectorAll("[data-key]")].map((keyEl) => ({
      letter: keyEl.getAttribute("data-key"),
      els: [...keyEl.querySelectorAll("[data-color-on]")],
    })),
    shownLit: undefined,
    show: paintKeys,
  };
}
