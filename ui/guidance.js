// Ascent maths for the ASCENT window: the reference path, the corridor around it, the best pitch and the lines
// ahead of the vessel. No page, no telemetry. km, degrees and m/s. Kerbin's line comes from a table worked out
// from 43 logged flights. The Mun's is a rule of thumb.

import { DEG, clamp } from "./maths.js";

// The turn and the graph frames per body. A body that is not in here gets no reference.
export const BODIES = {
  Kerbin: {
    // peak: highest terrain, m, from a table: the game's own estimate read 4355. beta: tonnes of rocket per m2 of drag area
    // until the drag has been measured. bandKm: half width of one corridor band at sea level.
    peak: 6764, beta: 25, bandKm: 0.8,
    // With lines the turn follows the rocket: path angle = 90 - tip x (1 - e^(-(h - start) / scale)), h in km.
    lines: {
      // A cell's off holds for a target of offFor km. Another target: off + offGain x ln(target / offFor), km.
      offFor: 80, offGain: 10,
      // Rows: thrust-to-weight at liftoff. A rocket faster off the pad than the last row gets the last row.
      twr: [1.15, 1.3, 1.5, 1.75],
      // Columns: tonnes of rocket per m2 of drag area.
      beta: [8, 12, 18, 27, 40, 60],
      // [start km, tip deg, scale km, off km]. off: the altitude the engine goes off at. Read between the cells, held at the edges.
      cells: [
        [[3.05, 66.6, 15.0, 41.7], [2.19, 68.2, 12.8, 40.9], [1.56, 70.0, 11.1, 39.9], [1.09, 72.0, 9.8, 38.5], [0.76, 74.0, 9.1, 37.0], [0.50, 76.2, 8.7, 35.0]],
        [[1.60, 61.3, 14.3, 38.7], [1.14, 62.7, 11.7, 38.1], [0.81, 64.3, 9.6, 37.4], [0.58, 66.2, 8.0, 36.4], [0.41, 68.4, 6.9, 35.2], [0.29, 70.9, 6.3, 33.8]],
        [[0.62, 55.6, 12.5, 35.7], [0.43, 56.6, 9.7, 35.1], [0.30, 58.0, 7.6, 34.5], [0.22, 60.0, 5.9, 33.8], [0.17, 62.3, 4.9, 33.0], [0.14, 65.2, 4.5, 32.1]],
        [[0.10, 50.3, 8.8, 33.4], [0.05, 50.9, 6.6, 32.5], [0.05, 52.2, 5.0, 31.8], [0.05, 54.2, 4.1, 31.0], [0.05, 56.9, 3.9, 30.4], [0.07, 60.3, 4.3, 29.7]],
      ],
    },
    // [width km, tick step km], smallest first. 50 x 20, 100 x 40 and 200 x 80 are 1:1 on a graph of 790 x 316 px.
    frames: [[50, 10], [100, 20], [200, 40]],
    // The altitude each frame ends at, km. A frame without a top gets one from flight.js: what fits the target, or the burn.
    tops: [20, 40, 80],
    // Past the last frame comes one more: as high as the flight needs and this many times as wide. 2.5 = the shape of the graph.
    fit: 2.5,
    presets: [80, 100, 150],
  },
  Mun: {
    // Without lines: straight up to start (km above the launch site), then a power curve that is level at end (km above sea level).
    // shape: its exponent, smaller = turns over sooner.
    start: 0.15, end: 8, shape: 0.35, peak: 7061,
    // Not 1:1: about 2.3 x stretched upward at the start, so the picture reads like Kerbin's.
    frames: [[30, 5], [90, 20], [270, 50], [810, 200]],
    tops: [],
    presets: [10, 15, 30],
  },
};

// The same for every body.
export const RULE = {
  // The reference stops burning where the coast up to the target would leave a circularisation
  // burn of this share of circular speed. 0.06: about 130 m/s for Kerbin at 71 km.
  cut: 0.06,
  // Corridor: half width of one band = band0 x turn end + bandSlope x altitude. Kerbin: 0.8 km + 7 %.
  band0: 0.8 / 60,
  bandSlope: 0.07,
  // Best pitch off the line: [degrees per band of offset, degrees at most]. In air the nose has to stay near the airflow.
  // Without air it needs more: with 3 and 8 a lander followed the cue and still flew two and a half bands high.
  steerAir: [3, 8],
  steerVacuum: [8, 30],
};

/**
 * The four numbers of the line for one rocket, read between the cells of a body's table.
 * @param {object} lines  the `lines` of a BODIES entry
 * @param {number} twr    thrust-to-weight at liftoff
 * @param {number} beta   tonnes per m2 of drag area
 * @returns {{start: number, tip: number, scale: number, off: number}}
 */
export function lineNumbers(lines, twr, beta) {
  // Where a value sits in a list of rising numbers: [index of the cell below, share of the way to the next]. Held at both ends.
  const place = (list, value, scale) => {
    const v = clamp(value, list[0], list[list.length - 1]);
    let i = 0;
    while (i < list.length - 2 && list[i + 1] <= v) i += 1;
    return [i, (scale(v) - scale(list[i])) / (scale(list[i + 1]) - scale(list[i]))];
  };
  const [row, u] = place(lines.twr, twr, (x) => x);
  // Drag per tonne by its logarithm: from 8 to 12 is as big a step as from 40 to 60.
  const [col, w] = place(lines.beta, beta, Math.log);
  const mix = (k) => (1 - u) * ((1 - w) * lines.cells[row][col][k] + w * lines.cells[row][col + 1][k])
    + u * ((1 - w) * lines.cells[row + 1][col][k] + w * lines.cells[row + 1][col + 1][k]);
  return { start: mix(0), tip: mix(1), scale: mix(2), off: mix(3) };
}

/** Rounds up to the next round number: 88.75 gives 90, 187.5 gives 200. */
export function roundUp(value) {
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 9, 10];
  const scale = 10 ** Math.floor(Math.log10(value));
  // 1e-9 covers float error: 30 / 10 can come out as 3.0000000000000004.
  return scale * steps.find((step) => step >= value / scale - 1e-9);
}

/** Tick step for an axis that ends at top: at most 5 steps, and the last tick lands on the top. */
export function tickStep(top) {
  const scale = 10 ** Math.floor(Math.log10(top));
  const fits = (step) => {
    const count = top / step;
    return count <= 5.01 && Math.abs(count - Math.round(count)) < 1e-6;
  };
  // 1, 2 and 5 first. 3, 4 and 6 only when those do not divide the top (90 gets 30).
  for (const steps of [[1, 2, 5, 10], [3, 4, 6]]) {
    for (const power of [scale / 10, scale]) {
      const step = steps.find((candidate) => fits(candidate * power));
      if (step !== undefined) return step * power;
    }
  }
  return top;
}

/** Lowest target orbit that clears the air or the terrain, whole km. */
export function lowestTarget(atmoTop, peak) {
  // 1 km over the top of the air: at 70 km on the dot Kerbin still drags. Without air: 1 km over the highest peak.
  return atmoTop > 0 ? Math.floor(atmoTop) + 1 : Math.round(peak + 1);
}

/**
 * The frame of the main graph: how many km it shows, and its ticks.
 * @param {object} body    entry of BODIES
 * @param {number} index   which frame, 0 = the smallest
 * @param {number} reach   km the altitude axis has to cover at least
 * @param {number} [wide]  km the downrange axis has to cover at least. Only the fitted frame asks.
 */
export function frameAt(body, index, reach, wide = 0) {
  if (body.fit !== undefined && index >= body.frames.length) {
    const top = roundUp(reach);
    // Round numbers, so the ticks come out even: 300 for a top of 120, 500 for 200.
    const width = roundUp(Math.max(body.fit * top, wide));
    return { index: body.frames.length, width, xStep: tickStep(width), top, yStep: tickStep(top), last: true };
  }
  const i = Math.min(index, body.frames.length - 1);
  const [width, xStep] = body.frames[i];
  const top = body.tops[i] ?? roundUp(reach);
  return { index: i, width, xStep, top, yStep: tickStep(top), last: i === body.frames.length - 1 && body.fit === undefined };
}

/**
 * Builds the reference path for one body and one target orbit.
 * @param {object} p  radius km, gm m3/s2, air (true with an atmosphere), site km (altitude of the liftoff
 *                    point), target km, and the rule numbers: start, and either end, shape, cut or tip, scale, off
 * @returns {object|null} null when the target does not clear the turn
 */
export function buildReference(p) {
  const startAlt = p.air ? Math.max(p.start, p.site) : p.site + p.start;
  // tip given: the line of a body with a table. It never goes level, the cut-off ends it.
  const tabled = p.tip !== undefined;
  // A launch site near the top of the turn would leave no turn at all. 2 km of it at least.
  const endAlt = tabled ? p.target : Math.max(p.end, startAlt + 2);
  if (!(p.target > startAlt + 0.5)) return null;

  // Straight up below the start. Then over: fast at first and less and less (table), or by a power curve to level at the end.
  const pitch = tabled
    ? (h) => (h <= startAlt ? 90 : 90 - p.tip * (1 - Math.exp(-(h - startAlt) / p.scale)))
    : (h) => (h <= startAlt ? 90 : Math.max(0, 90 - 90 * ((h - startAlt) / (endAlt - startAlt)) ** p.shape));

  const cutOff = findCutOff(p, pitch, startAlt, endAlt, tabled);
  if (cutOff === null) return null;
  const { arc, joinAlt } = cutOff;

  // x = downrange along the ground, h = altitude, a = path angle against the local horizon.
  const points = [{ x: 0, h: p.site, a: 90 }, { x: 0, h: startAlt, a: 90 }];
  let x = 0;
  const steps = 240;
  for (let i = 1; i <= steps; i++) {
    const h0 = startAlt + (joinAlt - startAlt) * (i - 1) / steps;
    const h1 = startAlt + (joinAlt - startAlt) * i / steps;
    const mid = (h0 + h1) / 2;
    // Downrange is counted on the ground. Up at h the same angle round the body is a longer way: radius / (radius + h).
    x += (h1 - h0) / Math.tan(pitch(mid) * DEG) * p.radius / (p.radius + mid);
    points.push({ x, h: h1, a: pitch(h1) });
  }

  // The coast: a piece of an ellipse from the cut-off up to its Ap at the target. nu = angle round the body from Pe.
  const coastSteps = 80;
  for (let i = 1; i <= coastSteps; i++) {
    const nu = arc.nu0 + (Math.PI - arc.nu0) * i / coastSteps;
    const r = arc.semiLatus / (1 + arc.ecc * Math.cos(nu));
    points.push({
      x: x + p.radius * (nu - arc.nu0),
      h: r / 1000 - p.radius,
      a: Math.atan2(arc.ecc * Math.sin(nu), 1 + arc.ecc * Math.cos(nu)) / DEG,
    });
  }
  // Level at the target from the Ap on. Ten times round the body is far enough for any graph.
  points.push({ x: points[points.length - 1].x + 20 * Math.PI * p.radius, h: p.target, a: 0 });

  return {
    points, startAlt, joinAlt,
    // Half width of one corridor band at an altitude, km.
    band: (h) => (tabled ? p.bandKm : p.band0 * endAlt) + p.bandSlope * Math.max(h, 0),
  };
}

/**
 * Where the reference stops burning: the altitude, and the coast from there up to the target.
 * @param {(h: number) => number} pitch  path angle of the turn at an altitude, degrees
 * @returns {{arc: object, joinAlt: number}|null} null when no cut-off has a coast to the target
 */
function findCutOff(p, pitch, startAlt, endAlt, tabled) {
  const ceiling = Math.min(endAlt, p.target) - 0.02;
  let joinAlt = ceiling;
  let arc = null;
  // A tabled line knows where its engine goes off. 2 km under the target at most, or there is no coast left to draw.
  if (tabled) {
    joinAlt = Math.min(p.off, p.target - 2);
    arc = coastArc(p.radius, p.gm, joinAlt, pitch(joinAlt), p.target);
  }
  // Without a table, or should that cut-off have no coast to the target: scanned upward for one.
  // The higher the cut-off, the flatter the coast and the smaller the burn at Ap.
  for (let h = startAlt + 0.05; (!tabled || arc === null) && h <= ceiling; h += (ceiling - startAlt) / 400) {
    const candidate = coastArc(p.radius, p.gm, h, pitch(h), p.target);
    if (candidate === null) continue;
    arc = candidate;
    joinAlt = h;
    if (candidate.circ <= p.cut * candidate.vCirc) break;
  }
  return arc === null ? null : { arc, joinAlt };
}

/**
 * The coast from one point up to an Ap at the target: the one ellipse that does it.
 * @returns {object|null} circ = the burn at Ap that makes the orbit round and vCirc = the speed of that orbit, m/s.
 *   The ellipse itself as ecc, semiLatus (m) and nu0 (rad, where the coast starts). null when there is no such ellipse
 */
function coastArc(radius, gm, alt, angle, target) {
  const r0 = (radius + alt) * 1000;
  const ra = (radius + target) * 1000;
  const cos = Math.cos(angle * DEG);
  const lack = 1 - (r0 * cos / ra) ** 2;
  if (!(ra > r0) || !(lack > 0)) return null;

  // Energy and angular momentum are the same at the cut-off and at Ap. Two equations, the speed falls out.
  const v0 = Math.sqrt(2 * gm * (1 / r0 - 1 / ra) / lack);
  const momentum = r0 * v0 * cos;
  const sma = 1 / (2 / r0 - v0 * v0 / gm);
  const ecc = Math.sqrt(Math.max(0, 1 - momentum * momentum / (gm * sma)));
  if (!(ecc > 1e-9) || !(sma > 0)) return null;
  const semiLatus = sma * (1 - ecc * ecc);
  const nu0 = Math.acos(clamp((semiLatus / r0 - 1) / ecc, -1, 1));

  const vAp = momentum / ra;
  const vCirc = Math.sqrt(gm / ra);
  return { vCirc, circ: vCirc - vAp, ecc, semiLatus, nu0 };
}

/**
 * Where the vessel is against the reference: the nearest point of the path.
 * @returns {object} offset km (plus = above or left of the path: too steep), bands (the same in band
 *   widths), angle (path angle of the reference there), alt and x of that point, index of its segment
 */
export function project(ref, x, h) {
  const pts = ref.points;
  let best = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dh = b.h - a.h;
    const length2 = dx * dx + dh * dh;
    if (length2 === 0) continue;
    const t = clamp(((x - a.x) * dx + (h - a.h) * dh) / length2, 0, 1);
    const px = a.x + t * dx;
    const ph = a.h + t * dh;
    const distance2 = (x - px) ** 2 + (h - ph) ** 2;
    if (best !== null && distance2 >= best.distance2) continue;
    // Cross product of the path direction and the way to the vessel: plus = vessel on the left, which is above.
    const side = dx * (h - ph) - dh * (x - px);
    best = { distance2, side, index: i, t, x: px, alt: ph, angle: a.a + t * (b.a - a.a) };
  }
  const offset = Math.sign(best.side) * Math.sqrt(best.distance2);
  return {
    offset, bands: offset / ref.band(best.alt), angle: best.angle, alt: best.alt, x: best.x, index: best.index,
    // Below the start of the turn there is nothing to steer by: straight up.
    rising: h <= ref.startAlt,
  };
}

/** How fast the reference turns at a place on it, degrees per km of path. Minus = pitching over. */
export function turnPerKm(ref, at) {
  const pts = ref.points;
  const i = clamp(at.index, 1, pts.length - 2);
  const a = pts[i];
  const b = pts[i + 1];
  const length = Math.hypot(b.x - a.x, b.h - a.h);
  return length > 0 ? (b.a - a.a) / length : 0;
}

/** The pitch to fly: the reference angle, turned toward the line when the vessel is off it. */
export function bestPitch(at, rule) {
  if (at.rising) return 90;
  const correction = clamp(rule.gain * at.bands, -rule.limit, rule.limit);
  // Above the line: lower the nose. Never past straight up, never below the horizon.
  return clamp(at.angle - correction, 0, 90);
}

/**
 * The corridor: for each of the three bands the outline to fill, in km.
 * @returns {Array<Array<{x: number, h: number}>>} outer band first
 */
export function corridor(ref, xMax) {
  const pts = [];
  // The level part runs ten times round the body. Cut at the edge of the graph, with room for the widest band.
  for (const point of ref.points) {
    if (point.x > xMax && pts.length > 0 && pts[pts.length - 1].x > xMax) break;
    pts.push(point);
  }
  const bands = [];
  for (let band = 3; band >= 1; band--) {
    bands.push([...edge(pts, ref, band, 1), ...edge(pts, ref, band, -1).reverse()]);
  }
  return bands;
}

/**
 * One edge of a band: the path moved sideways by the band's width.
 * @param {number} side  1 = left of the way the path runs, -1 = right
 */
function edge(pts, ref, band, side) {
  const spots = [];
  for (let i = 0; i < pts.length; i++) {
    const before = pts[Math.max(i - 1, 0)];
    const after = pts[Math.min(i + 1, pts.length - 1)];
    const length = Math.hypot(after.x - before.x, after.h - before.h);
    if (length === 0) continue;
    // Unit vector square to the path, pointing left of the way it runs.
    const nx = -(after.h - before.h) / length;
    const nh = (after.x - before.x) / length;
    const width = band * ref.band(pts[i].h);
    const spot = { x: pts[i].x + side * nx * width, h: pts[i].h + side * nh * width };
    // On the inside of the bend the moved line folds back on itself. A point that ends up
    // closer to the path than its band is such a fold, and it goes.
    if (nearest(pts, spot) >= width * 0.985) spots.push(spot);
  }
  return spots;
}

/** Distance from a spot to the path, km. */
function nearest(pts, spot) {
  let least = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dh = b.h - a.h;
    const length2 = dx * dx + dh * dh;
    if (length2 === 0) continue;
    const t = clamp(((spot.x - a.x) * dx + (spot.h - a.h) * dh) / length2, 0, 1);
    least = Math.min(least, Math.hypot(spot.x - a.x - t * dx, spot.h - a.h - t * dh));
  }
  return least;
}

/**
 * The turn rate gravity alone gives the velocity, degrees per s. Zero angle of attack, no steering.
 * @param {number} gravity   m/s2 at the vessel
 * @param {number} radiusM   distance to the body centre, m
 * @param {number} speed     against the ground, m/s
 * @param {number} sideways  horizontal speed against the stars, m/s: that is what lifts the vessel off the curve of the body
 * @param {number} angle     path angle against the ground, degrees
 */
export function naturalTurn(gravity, radiusM, speed, sideways, angle) {
  if (!(speed > 0)) return 0;
  return -(gravity - sideways * sideways / radiusM) * Math.cos(angle * DEG) / speed / DEG;
}

/**
 * One line ahead of the vessel: where a turn rate leads from here, with the speed building as it does now.
 * @param {object} from    x km, h km, angle deg, speed m/s, accel m/s2 along the path
 * @param {(state: object) => number} rate  turn rate in deg/s at a state { x, h, angle, speed }
 * @param {number} length  km of path to draw
 * @param {number} radius  km, body radius
 * @returns {Array<{x: number, h: number}>}
 */
export function lineAhead(from, rate, length, radius) {
  const points = [{ x: from.x, h: from.h }];
  let { x, h, angle, speed } = from;
  let gone = 0;
  // 0.5 s steps, 120 s at most. A vessel that stands still gets no line.
  for (let i = 0; i < 240 && gone < length; i++) {
    const dt = 0.5;
    const step = Math.max(speed, 0) * dt / 1000;
    if (!(step > 0)) break;
    x += step * Math.cos(angle * DEG) * radius / (radius + h);
    h += step * Math.sin(angle * DEG);
    gone += step;
    angle += rate({ x, h, angle, speed }) * dt;
    speed += from.accel * dt;
    points.push({ x, h });
  }
  return points;
}
