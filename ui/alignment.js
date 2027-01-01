// The model of the DOCK window: reads the plugin's pack kfdp.dock and says what the window shows: the angles and offsets
// port against port, which keys are lit and what is out of limits. No drawing: dock.js draws from what update() hands out.
// Needs the plugin's pack kfdp.dock: without it the window has no data.

import * as telemetry from "./telemetry.js";
import {
  DOCK_CLOSING_MOST_MS, DOCK_CLOSING_NEAR_M, DOCK_CLOSING_NEAR_MS, DOCK_CLOSING_SHARE, DOCK_CONTACT_FROM_MS,
  DOCK_GO_UNDER_MS, DOCK_KEY_ANGLE_DEG, DOCK_KEY_OFFSET_M, DOCK_SET_POINT_M, DOCK_TILT_LIMIT_DEG, IDLE,
} from "./constants.js";

// The pack kfdp.dock by its fields (packs.js). What each one means, and its sign: at ReadDock and MeasureDock in
// plugin/KfdFlight.Dock.cs.
const STATE_KEY = "kfdp.dock.state";
const NAME_KEY = "kfdp.dock.name";
const PLACE_KEYS = [
  "kfdp.dock.x", "kfdp.dock.y", "kfdp.dock.z", "kfdp.dock.range", "kfdp.dock.pitch", "kfdp.dock.yaw", "kfdp.dock.roll",
];
const CLOSING_KEY = "kfdp.dock.closing";

/** Every key the window reads. computed.js subscribes to them while the window is shown. */
export const KEYS = [STATE_KEY, NAME_KEY, ...PLACE_KEYS, CLOSING_KEY];

// The plugin's state number as a word: 0 no target, 1 the target is no docking port, 2 the vessel is not controlled from a
// docking port, 3 measuring, 4 docked.
const STATES = ["none", "noport", "nocontrol", "measuring", "docked"];

// What update() hands back without data: every field undefined.
const NOTHING = {};

/** An angle as its field shows it: sign and degree sign, one decimal under 10 degrees, none from there so 180 fits too. */
function angleText(degrees) {
  const size = Math.abs(degrees);
  // 9.95 is where one decimal would round up to 10.0.
  const text = size.toFixed(size < 9.95 ? 1 : 0);
  if (Number(text) === 0) return `${text}°`;
  return `${degrees > 0 ? "+" : "-"}${text}°`;
}

/** Seconds as m:ss. The minutes count on past 59, so an hour and more still fits the box. */
function contactText(seconds) {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Everything the window shows for one place of the vessel against the target port.
 * @param {string} state  "measuring" or "docked"
 * @param {number[]} place  x, y, z and range in m, pitch, yaw and roll in degrees, as in the pack
 * @param {number|undefined} closing  m/s, plus when the range shrinks. undefined = not known
 */
function shown(state, place, closing, name) {
  const [x, y, z, range, pitch, yaw, roll] = place;
  const docked = state === "docked";
  const limitFar = Math.min(DOCK_CLOSING_MOST_MS, DOCK_CLOSING_SHARE * range);
  const limit = range <= DOCK_CLOSING_NEAR_M ? DOCK_CLOSING_NEAR_MS : limitFar;
  const tooFast = closing !== undefined && closing > limit;

  // Each key with what lights it. A key takes the vessel back: J goes left, so it is lit when the vessel stands right.
  const off = DOCK_KEY_OFFSET_M;
  const turned = DOCK_KEY_ANGLE_DEG;
  const turnAndMove = [
    ["J", x > off], ["L", x < -off], ["K", y < -off], ["I", y > off],
    ["A", yaw > turned], ["D", yaw < -turned], ["S", pitch < -turned], ["W", pitch > turned],
    ["Q", roll > turned], ["E", roll < -turned], ["N", tooFast],
  ].filter(([, on]) => on).map(([key]) => key).join("");
  const go = turnAndMove === "" && closing !== undefined && closing < DOCK_GO_UNDER_MS;
  // Locked ports need no key.
  const lit = docked ? "" : turnAndMove + (go ? "H" : "");

  const noneOf = (keys) => ![...keys].some((key) => lit.includes(key));
  const over = { pitch: Math.abs(pitch) > DOCK_TILT_LIMIT_DEG, yaw: Math.abs(yaw) > DOCK_TILT_LIMIT_DEG };

  return {
    // A new object at every refresh, so the pictures repaint at every update: they skip the work themselves when nothing
    // moved. green: the keys of that picture are all dark. over: the bulge of that angle is across the dashed circle.
    view: {
      live: true, x, y, z, range, pitch, yaw, roll, lit, over,
      green: { side: noneOf("KISW"), top: noneOf("JLAD"), cam: noneOf("QESWAD") },
    },
    state: docked ? "docked" : range > DOCK_SET_POINT_M ? "approach" : "final",
    name,
    roll: angleText(roll),
    pitch: angleText(pitch),
    yaw: angleText(yaw),
    pitchState: over.pitch ? "caution" : "normal",
    yawState: over.yaw ? "caution" : "normal",
    tiltState: over.pitch || over.yaw ? "caution" : "normal",
    closing,
    closingState: tooFast ? "caution" : "normal",
    contact: closing !== undefined && closing > DOCK_CONTACT_FROM_MS ? contactText(range / closing) : undefined,
    // A tape shows where the port is: up when the vessel is low, left when the vessel stands right.
    tapeSide: -y,
    tapeTop: -x,
  };
}

/**
 * Works out everything the DOCK window shows. computed.js calls it once per refresh.
 * @returns {object} one field per kfd.dock. value. Every field undefined = no data
 */
export function update() {
  const state = STATES[telemetry.number(STATE_KEY)];
  if (state === undefined) return NOTHING;
  if (state !== "measuring" && state !== "docked") return { state, view: IDLE };

  const name = telemetry.read(NAME_KEY);
  // The plugin sends no place for locked ports: face on face, nothing left to turn or move.
  if (state === "docked") return shown(state, [0, 0, 0, 0, 0, 0, 0], 0, name);

  const place = PLACE_KEYS.map((key) => telemetry.number(key));
  if (place.includes(undefined)) return NOTHING;
  return shown(state, place, telemetry.number(CLOSING_KEY), name);
}
