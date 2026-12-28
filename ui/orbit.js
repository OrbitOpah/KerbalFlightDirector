// The two pictures of the ORBIT window, both drawn from kfd.orbit.track (computed.js).
// Time bar: one lap as a timeline, the vessel on it, and the time to Ap and Pe, or to the next two things on the way.
// Shape: the outline of the orbit with the body at its focus and an arrow for the way round.

import { GLIDE_MIN_PX } from "./constants.js";
import { eccentricAnomaly } from "./kepler.js";
import { startGlide, stopGlide, stopPicture } from "./glide.js";
import { DEG, TURN, clamp } from "./maths.js";
import { display, partsOf, px, set } from "./svg.js";
import { barX, paintDims, paintTicks, placeMarks, readBar } from "./timebar.js";

const TRACK = "kfd.orbit.track";

// Words over the marks that would touch: the one earlier in this list stays. The two ends beat them all.
const WORD_RANK = ["ap", "soi", "pe", "entry", "exit"];

// The outline is a chain of short straight lines. 3 degrees a piece is 0.03 px off the true curve at this size.
const CURVE_STEP = 3 * DEG;
// A hyperbola is drawn up to this far from its asymptote. Closer, and r heads for infinity.
const ASYMPTOTE_CLEAR = 0.05;

// A change in the shape glides over one update. A step larger than this is time warp or a revert, not flight: the vessel jumps.
const GLIDE_MAX = 90 * DEG;
// The direction arrow sits this far outside the line, px. Clear of the vessel's diamond when it passes under.
const TURN_OUT = 14;

/** An angle folded into -pi..pi, for the shortest way from one place to the next. */
function nearest(angle) {
  return angle - TURN * Math.round(angle / TURN);
}

/** The marks on the bar: Pe, Ap, in and out of the air, the ground, the edge of the sphere of influence. */
function paintMarks(view, bar, xOf) {
  // Every mark is its own piece in the drawing, named role-what: start-pe, mid-ap, end-surface.
  const shown = new Map();
  for (const { at, what, role } of bar.marks) {
    const mark = view.marks.get(`${role}-${what}`);
    if (mark !== undefined) shown.set(mark, { x: xOf(at), rank: role === "mid" ? 1 + WORD_RANK.indexOf(what) : 0 });
  }
  placeMarks(view, shown);
}

/** What the dimension lines go to: Ap and Pe, or the next two marks ahead. */
function eventsAhead(view, bar) {
  // After a change of sphere of influence the marks are gone from the list already (computed.js).
  const all = bar.marks.filter((mark) => mark.at > bar.now);
  // Ap and Pe both ahead: the lines go to those two, whatever lies between (Exit, Entry). They are
  // the point of the window. One of them missing (sub-orbital, escape, an encounter): the next two things.
  const apsides = all.filter((mark) => mark.what === "ap" || mark.what === "pe");
  return (apsides.length >= 2 ? apsides : all).slice(0, view.dims.length);
}

function paintTime(view) {
  const track = view.read(TRACK);
  // No track: on the ground, or no data. A track without a bar: an escape path with no edge to run to.
  const bar = track?.bar ?? null;
  display(view.noOrbit, track === undefined);
  display(view.lineOff, bar === null);
  // Everything else sits in one group. The example orbit in the drawing must never pass for live.
  display(view.live, bar !== null);
  if (bar === null) return;

  const xOf = barX(view, bar);

  // Solid up to a change of sphere of influence. Past it the lap is never flown: dashed.
  const end = bar.cut === undefined ? view.x1 : xOf(bar.cut);
  set(view.line, "x2", end);
  display(view.rest, bar.cut !== undefined);
  set(view.rest, "x1", end);
  // "flown" = the bar behind the vessel, drawn dim.
  set(view.flown, "x2", xOf(bar.now));

  // The hatch: the stretches inside the atmosphere. Two at most, and none past the cut.
  view.hatch.forEach((rect, i) => {
    const zone = bar.zones[i];
    const left = zone === undefined ? 0 : xOf(zone[0]);
    const right = zone === undefined ? 0 : Math.min(xOf(zone[1]), end);
    display([rect], right > left);
    if (right <= left) return;
    set([rect], "x", left);
    set([rect], "width", right - left);
  });

  paintTicks(view, bar);
  paintMarks(view, bar, xOf);
  set(view.ship, "transform", `translate(${xOf(bar.now)},${view.y})`);
  paintDims(view, bar, xOf, eventsAhead(view, bar));
}

/** One stretch of a curve as path data. at(u) gives the point at parameter u. */
function stretch(at, u1, u2) {
  if (!(u2 > u1)) return "";
  const count = Math.ceil((u2 - u1) / CURVE_STEP);
  let d = "";
  for (let i = 0; i <= count; i += 1) {
    const [x, y] = at(u1 + (u2 - u1) * i / count);
    d += `${i === 0 ? "M" : "L"} ${px(x)},${px(y)} `;
  }
  return d;
}

/**
 * A closed orbit as a curve. Along it the parameter is the eccentric anomaly: Pe at 0 on the right,
 * Ap at pi on the left, counter-clockwise.
 * @returns {object} what drawShape needs: at(u), the stretches to draw, and where the marks and the vessel go
 */
function closedCurve(view, s, ecc, nuNow) {
  // True shape: height = width x sqrt(1 - e2). A very long orbit would be a hairline, so the
  // height stops shrinking at view.minRatio. The body still sits at e x half the width from the middle.
  const height = view.half * Math.max(Math.sqrt(1 - ecc * ecc), view.minRatio);
  // Prograde runs counter-clockwise, as seen from the north. Retrograde is the same picture upside down.
  const side = s.retro ? -1 : 1;
  const at = (u) => [view.cx + view.half * Math.cos(u), view.cy - side * height * Math.sin(u)];

  // Where the path comes out of the ground and goes back in. 0 and a full turn when it never does.
  const up = s.nuSurface === undefined ? 0 : eccentricAnomaly(ecc, s.nuSurface);
  const down = TURN - up;
  const air = s.nuAtmo === undefined ? undefined : eccentricAnomaly(ecc, s.nuAtmo);
  // A glide can carry the angle past a full turn. Folded back, or the vessel would be clamped to the start.
  const ship = eccentricAnomaly(ecc, ((nuNow % TURN) + TURN) % TURN);

  return {
    at,
    flight: [[up, down]],
    // Underground is drawn dashed: the orbit goes there, the vessel does not.
    ghost: up > 0 ? [[-up, up]] : [],
    airs: s.allAtmo ? [[up, down]] : air === undefined ? [] : [[up, air], [TURN - air, down]],
    airTicks: air === undefined ? [] : [air, TURN - air],
    ship: clamp(ship, up, down),
    focus: view.cx + view.half * ecc,
    ap: true,
    tip: undefined,
    // Over the top of the outline: x, y and the way it points, degrees. 180 = to the left.
    turn: [view.cx, view.cy - height - TURN_OUT, s.retro ? 0 : 180],
  };
}

/**
 * An open path as a curve: a hyperbola, or an ellipse too long to come back. The parameter is the true anomaly, 0 at Pe,
 * negative on the way in. Not to scale: Pe is drawn view.pePx from the body, and the path is cut where it leaves the box.
 */
function openCurve(view, s, ecc, nuNow) {
  const focus = view.cx + view.half - view.peInset - view.pePx;
  const p = view.pePx * (1 + ecc);
  const side = s.retro ? -1 : 1;
  const at = (nu) => {
    const r = p / (1 + ecc * Math.cos(nu));
    return [focus + r * Math.cos(nu), view.cy - side * r * Math.sin(nu)];
  };

  // How far round the path stays inside the box, and off its asymptote.
  let edge = 0;
  for (let nu = CURVE_STEP; nu < Math.PI; nu += CURVE_STEP) {
    if (1 + ecc * Math.cos(nu) < ASYMPTOTE_CLEAR) break;
    const [x, y] = at(nu);
    if (Math.abs(x - view.cx) > view.half || Math.abs(y - view.cy) > view.half) break;
    edge = nu;
  }
  // An ellipse too long to come back can fit the box whole. It still ends where the sphere of influence does.
  if (s.nuEdge !== undefined) edge = Math.min(edge, s.nuEdge);
  const clip = (nu) => clamp(nu, -edge, edge);

  const inbound = nuNow < 0;
  const ground = s.nuSurface === undefined ? undefined : clip(s.nuSurface);
  const air = s.nuAtmo === undefined || s.nuAtmo > edge ? undefined : s.nuAtmo;
  // The vessel flies from the edge on the way in, from Pe or the ground on the way out.
  const start = inbound ? -edge : ground ?? 0;
  // The part the vessel flies, and the rest of the curve, dashed: the leg it never came down,
  // or what lies past the point where it hits the ground.
  let flight = [[start, edge]];
  let ghost = [[-edge, start]];
  let airs = air === undefined ? [] : [[start, air]];
  let airTicks = air === undefined ? [] : [air];
  if (inbound && ground === undefined) {
    ghost = [];
    if (air !== undefined) {
      airs = [[-air, air]];
      airTicks = [-air, air];
    }
  } else if (inbound) {
    flight = [[-edge, -ground]];
    ghost = [[-ground, edge]];
    airs = air === undefined ? [] : [[-air, -ground]];
    airTicks = air === undefined ? [] : [-air];
  }

  return {
    at,
    flight,
    ghost,
    airs,
    airTicks,
    ship: clamp(clip(nuNow), flight[0][0], flight[0][1]),
    focus,
    ap: false,
    // Beside Pe, outside the bend. -90 = pointing up.
    turn: [focus + view.pePx + TURN_OUT, view.cy, s.retro ? 90 : -90],
    // The arrow at the far end: the path goes on from here. Not when it ends in the ground.
    tip: inbound && ground !== undefined ? undefined : edge,
  };
}

/** Draws the shape for one track, with the eccentricity and the vessel's angle a glide is at right now. */
function drawShape(view, track, ecc, nuNow) {
  const curve = track.open ? openCurve(view, track, ecc, nuNow) : closedCurve(view, track, ecc, nuNow);
  const { at } = curve;
  const path = (stretches) => stretches.map(([u1, u2]) => stretch(at, u1, u2)).join("");

  set(view.orbit, "d", path(curve.flight));
  set(view.ghost, "d", path(curve.ghost));
  set(view.air, "d", path(curve.airs));

  // A piece drawn pointing right, put on the curve and turned to run along it.
  const along = (els, u) => {
    const [x, y] = at(u);
    const [x1, y1] = at(u - DEG);
    const [x2, y2] = at(u + DEG);
    const turn = Math.atan2(y2 - y1, x2 - x1) / DEG;
    set(els, "transform", `translate(${px(x)},${px(y)}) rotate(${px(turn)})`);
  };
  // The yellow ticks where the path crosses the top of the air. Drawn upright, so along() lays them across the line.
  view.airTicks.forEach((el, i) => {
    display([el], curve.airTicks[i] !== undefined);
    if (curve.airTicks[i] !== undefined) along([el], curve.airTicks[i]);
  });
  display(view.tip, curve.tip !== undefined);
  if (curve.tip !== undefined) along(view.tip, curve.tip);

  // The arrow that says which way round. Its 1.5 px line is kept on the half pixel.
  const [turnX, turnY, turnTo] = curve.turn;
  set(view.turn, "transform", `translate(${Math.round(turnX - 0.5) + 0.5},${Math.round(turnY - 0.5) + 0.5}) rotate(${turnTo})`);

  set(view.focus, "transform", `translate(${px(curve.focus)},${view.cy})`);
  display(view.apMark, curve.ap);
  // Pe: blue in the open, grey when it lies underground.
  const [peX, peY] = at(0);
  const underground = track.nuSurface !== undefined;
  display(view.peMark, !underground);
  display(view.peGhost, underground);
  set([...view.peMark, ...view.peGhost], "transform", `translate(${px(peX)},${px(peY)})`);

  const [x, y] = at(curve.ship);
  set(view.ship, "transform", `translate(${px(x)},${px(y)})`);
}

/** Draws the shape from the newest values, gliding there when the change is large enough to see. */
function paintShape(view) {
  const track = view.read(TRACK);
  display(view.noOrbit, track === undefined);
  display(view.live, track !== undefined);
  if (track === undefined) {
    stopPicture(view);
    return;
  }

  const from = view.drawn;
  // On a closed orbit the angle wraps at Pe: 359 to 1 degrees is a step of 2, not of -358.
  const turn = from === null ? 0 : track.open ? track.nu - from.nu : nearest(track.nu - from.nu);
  // How far the picture moves with this update, px, near enough: the vessel along the line, the outline in or out.
  const move = from === null ? 0 : (Math.abs(turn) + Math.abs(track.ecc - from.ecc)) * view.half;

  // No glide for the first paint, from ellipse to hyperbola or back, when the picture turns upside down
  // (inclination through 90), for a jump, or for a step nobody can see.
  const sameKind = from !== null && from.open === track.open && from.retro === track.retro;
  if (!sameKind || Math.abs(turn) > GLIDE_MAX || move < GLIDE_MIN_PX) {
    stopGlide(view);
    view.drawn = { open: track.open, retro: track.retro, ecc: track.ecc, nu: track.nu };
    drawShape(view, track, track.ecc, track.nu);
    return;
  }

  // From whatever is drawn now, also in the middle of the last glide.
  const ecc0 = from.ecc;
  const nu0 = from.nu;
  const nu1 = from.nu + turn;
  startGlide(view, (t) => {
    from.ecc = ecc0 + (track.ecc - ecc0) * t;
    from.nu = nu0 + (nu1 - nu0) * t;
    drawShape(view, track, from.ecc, from.nu);
  });
}

/**
 * Reads the time bar: what every bar has, and the parts only this one has.
 * @param {SVGGElement} el  the group with data-plot="orbit-time"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readTimePlot(el, read) {
  const parts = partsOf(el);
  return {
    ...readBar(el),
    names: [TRACK],
    read,
    noOrbit: parts("none"),
    lineOff: parts("line-off"),
    live: parts("live"),
    line: parts("line"),
    rest: parts("rest"),
    flown: parts("flown"),
    hatch: parts("hatch"),
    show: paintTime,
  };
}

/**
 * Reads the shape picture: its fixed numbers and its moving parts.
 * @param {SVGGElement} el  the group with data-plot="orbit-shape"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to, show() and stop()
 */
export function readShapePlot(el, read) {
  const number = (mark) => Number(el.getAttribute(mark));
  const parts = partsOf(el);
  return {
    el,
    names: [TRACK],
    read,
    // Middle of the picture and half its width, px in the home slot. The box is square.
    cx: number("data-cx"),
    cy: number("data-cy"),
    half: number("data-half"),
    // The flattest a closed orbit is drawn: height / width.
    minRatio: number("data-min-ratio"),
    // Open paths: Pe this far from the body, and this far in from the right edge of the box.
    pePx: number("data-pe-px"),
    peInset: number("data-pe-inset"),
    noOrbit: parts("none"),
    live: parts("live"),
    orbit: parts("orbit"),
    ghost: parts("ghost"),
    air: parts("air"),
    airTicks: parts("air-tick"),
    tip: parts("tip"),
    turn: parts("turn"),
    focus: parts("focus"),
    apMark: parts("ap-mark"),
    peMark: parts("pe-mark"),
    peGhost: parts("pe-ghost"),
    ship: parts("ship"),
    // drawn = what is on screen now: open or closed, which way round, eccentricity, the vessel's angle.
    // glide and frame = the glide in progress (glide.js).
    drawn: null,
    glide: null,
    frame: 0,
    show: paintShape,
    stop: stopPicture,
  };
}
