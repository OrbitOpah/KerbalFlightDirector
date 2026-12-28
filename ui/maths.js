// Maths that belongs to no window: angles, clamping, the log scale of the curved scales, the vectors and rotations the
// FLIGHT window turns its ball with, and the search for the zero and for the lowest point of a function of one number.
// Numbers in, numbers out. No page, no telemetry. A vector is [x, y, z].

// rad per degree, and a full turn in rad.
export const DEG = Math.PI / 180;
export const TURN = 2 * Math.PI;
// A zero is closed in on in this many steps at the most, and to this where the caller names no sharpness of its own.
// It takes 2 to 8, seldom more.
const HONE_STEPS = 20;
const HONE_SHARP = 1e-7;
/** The share a golden section search keeps of its stretch at each step. */
export const GOLDEN = (Math.sqrt(5) - 1) / 2;

export function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

/** Where a value sits on a log scale: -1 to 1, 0 in the middle. */
export function logPlace(value, max) {
  return Math.sign(value) * Math.min(1, Math.log10(1 + Math.abs(value)) / Math.log10(1 + max));
}

export function add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function mul(a, k) {
  return [a[0] * k, a[1] * k, a[2] * k];
}

export function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function size(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

export function unit(a) {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
}

/** The angle between two directions of length 1, rad. */
export function angleBetween(a, b) {
  // Clamped: rounding can push the dot product a hair past 1, and acos answers that with NaN.
  return Math.acos(clamp(dot(a, b), -1, 1));
}

/** A direction on the local horizon as east, north, up. Degrees in. */
export function enu(heading, pitch) {
  return [
    Math.cos(pitch * DEG) * Math.sin(heading * DEG),
    Math.cos(pitch * DEG) * Math.cos(heading * DEG),
    Math.sin(pitch * DEG),
  ];
}

/** The vessel's right, nose and top as east, north, up. Degrees in, plus roll = right side down. */
export function axes(heading, pitch, roll) {
  const nose = enu(heading, pitch);
  const level = [Math.cos(heading * DEG), -Math.sin(heading * DEG), 0];
  const over = cross(level, nose);
  const c = Math.cos(roll * DEG);
  const s = Math.sin(roll * DEG);
  return [add(mul(level, c), mul(over, -s)), nose, add(mul(level, s), mul(over, c))];
}

/** Three axes as one rotation (w, x, y, z), so two attitudes can be blended. */
export function quat(m) {
  const trace = m[0][0] + m[1][1] + m[2][2];
  let w, x, y, z, s;
  if (trace > 0) {
    s = Math.sqrt(trace + 1) * 2;
    w = s / 4; x = (m[2][1] - m[1][2]) / s; y = (m[0][2] - m[2][0]) / s; z = (m[1][0] - m[0][1]) / s;
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2;
    w = (m[2][1] - m[1][2]) / s; x = s / 4; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s;
  } else if (m[1][1] > m[2][2]) {
    s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2;
    w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = s / 4; z = (m[1][2] + m[2][1]) / s;
  } else {
    s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2;
    w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = s / 4;
  }
  return [w, x, y, z];
}

/** The way back from quat(). */
export function axesOf([w, x, y, z]) {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

/**
 * One rotation blended into another the shortest way round, t from 0 to 1. Heading, pitch and roll are never blended
 * as three numbers: heading jumps at 359 to 0, and all three flip near straight up.
 */
export function slerp(from, to, t) {
  let d = from[0] * to[0] + from[1] * to[1] + from[2] * to[2] + from[3] * to[3];
  // q and -q are the same attitude. Take the near one.
  if (d < 0) {
    to = to.map((value) => -value);
    d = -d;
  }
  if (d > 0.9995) {
    const mixed = from.map((value, i) => value + (to[i] - value) * t);
    const length = Math.hypot(...mixed);
    return mixed.map((value) => value / length);
  }
  const angle = Math.acos(d);
  const a = Math.sin((1 - t) * angle) / Math.sin(angle);
  const b = Math.sin(t * angle) / Math.sin(angle);
  return from.map((value, i) => value * a + to[i] * b);
}

/** The angle between two attitudes, radians. */
export function turnBetween(a, b) {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, d));
}

/**
 * Where a miss is 0 between two places at which it has the one sign and the other: by false position with the Illinois
 * rule. undefined = it does not close in: the miss jumps there, or it is no number.
 * @param {number} sharp  a miss under this counts as 0, in the unit of the miss
 */
export function closeIn(miss, from, offFrom, to, offTo, sharp = HONE_SHARP) {
  let [low, offLow, high, offHigh] = [from, offFrom, to, offTo];
  let kept = 0;
  for (let i = 0; i < HONE_STEPS; i += 1) {
    const at = low - offLow * (high - low) / (offHigh - offLow);
    const off = miss(at);
    if (Number.isNaN(off)) return undefined;
    if (Math.abs(off) < sharp) return at;
    if (off * offHigh > 0) {
      [high, offHigh] = [at, off];
      // The end that was kept twice running counts half, or the other end creeps.
      if (kept === -1) offLow /= 2;
      kept = -1;
    } else {
      [low, offLow] = [at, off];
      if (kept === 1) offHigh /= 2;
      kept = 1;
    }
  }
  return undefined;
}

/**
 * The lowest of a cost between two places, by golden section search: for a cost with one dip between them.
 * @param {(at: number) => {cost: number}} costAt  what there is at a place, with its cost
 * @param {number} sharp  the search ends when it has the dip to within this
 * @returns {{cost: number}} what costAt gave at the lower of the last two places
 */
export function lowest(costAt, low, high, sharp) {
  let near = high - GOLDEN * (high - low);
  let far = low + GOLDEN * (high - low);
  let [atNear, atFar] = [costAt(near), costAt(far)];
  while (high - low > sharp) {
    if (atNear.cost < atFar.cost) {
      [high, far, atFar] = [far, near, atNear];
      near = high - GOLDEN * (high - low);
      atNear = costAt(near);
    } else {
      [low, near, atNear] = [near, far, atFar];
      far = low + GOLDEN * (high - low);
      atFar = costAt(far);
    }
  }
  return atNear.cost < atFar.cost ? atNear : atFar;
}
