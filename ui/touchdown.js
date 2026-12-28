// The model of the LAND window: reads the plugin's pack kfdp.land and the game's switches, works out the sums of a powered
// landing (the sink to hold, where the vessel stops, what the cue says) and takes the clicks. No drawing: land.js draws from
// what update() hands out. Needs the plugin's packs kfdp.land and kfdp.prop.

import * as telemetry from "./telemetry.js";
import * as settings from "./settings.js";
import {
  BODY_KEY, IDLE, LAND_GRID_SIDE, LAND_GROUND_FROM_M, LAND_LEVEL_DEG, LAND_SCOPE_PX, MASS_KEY, PAUSED_KEY, SAS_HOLD_MS, SAS_MODE_KEY,
  SAS_ON_KEY, STABILITY, THRUST_MAX_KEY,
} from "./constants.js";
import { clamp } from "./maths.js";
import { readCells, slopeAt, steepOutlines, toGround } from "./slopes.js";

// The numbers of the pack kfdp.land (packs.js) that the window reads. What each one means, and its sign: the comment at
// ReadLand in plugin/KfdFlight.Land.cs.
const FIELDS = [
  "height", "g", "ahead", "vRight", "vAhead", "aRight", "aAhead", "upX", "upZ", "gndX", "slope", "downhill", "legs",
  "legsDown", "limit", "tip", "siteRight", "siteAhead", "gridRange", "gridEast", "gridNorth",
];
const CELLS_KEY = "kfdp.land.cells";
const LANDED_KEY = "v.landedOrSplashed";
// m/s, plus is up.
const CLIMB_KEY = "v.verticalSpeed";

// The four switches of the game: the key that says whether one is on, the action a click fires, and its word for on and off.
// Their keys sit behind the antenna gate, as the SAS keys do: without an antenna they send the p.paused number.
const SWITCHES = {
  gear: { value: "v.gearValue", action: "f.gear", on: "DOWN", off: "UP" },
  lights: { value: "v.lightValue", action: "f.light", on: "ON", off: "OFF" },
  brakes: { value: "v.brakeValue", action: "f.brake", on: "ON", off: "OFF" },
  rcs: { value: "v.rcsValue", action: "f.rcs", on: "ON", off: "OFF" },
};
// The three SAS keys and the mode of the game each one holds. The game has RadialIn and RadialOut backwards (seen in the
// game): RadialIn sends the nose away from the body. Not a typo here.
const SAS_MODES = { stab: STABILITY, retro: "Retrograde", up: "RadialIn" };

/** Every key the window reads. computed.js subscribes to them while the window is shown. */
export const KEYS = [
  ...FIELDS.map((field) => `kfdp.land.${field}`), CELLS_KEY, BODY_KEY, LANDED_KEY, CLIMB_KEY, MASS_KEY, THRUST_MAX_KEY,
  SAS_ON_KEY, SAS_MODE_KEY, PAUSED_KEY, ...Object.values(SWITCHES).map((key) => key.value),
];

// UNVERIFIED: that the vessel goes the way of the plugin's ahead when it pitches down. Nose up, press W: the drift arrow
// has to grow upward. If it grows downward, make this -1: the scope and both leans then turn half round.
const AHEAD_WAY = 1;
// UNVERIFIED: that upX is under 0 while the vessel leans to its right. While the drift arrow grows to the right, the
// right end of the level line has to rise and the cue has to read RIGHT. -1 turns both round.
const LEAN_X_WAY = 1;
// UNVERIFIED: that upZ is under 0 while the vessel leans ahead. While the drift arrow grows upward, the diamond has to
// rise and the cue has to read FWD. -1 turns both round.
const LEAN_Z_WAY = 1;

// FINAL starts under this height, m: the top mark of the ladder. With it come the ladder, the lines of the ground and
// the too-steep hatch. It ends over the second height, so the word does not flicker at the line.
const FINAL_UNDER_M = 500;
const FINAL_ENDS_OVER_M = 550;

// The ranges of the scope, m, and the one the window starts on. A key of SETUP has that range as its word, in the
// drawing: "150 m".
const RANGES = [20, 50, 150, 500, 1500];
const RANGE_AT_START = 2;
// AUTO takes the smallest range that holds this share of the height, and this many times the way to the site and to
// the stop mark.
const AUTO_HEIGHT_SHARE = 0.5;
const AUTO_ROOM = 1.25;
// AUTO goes back down a range only when the smaller one would hold with this share of it to spare, so the scope does
// not jump to and fro at a line.
const AUTO_DOWN_SHARE = 0.9;

// Under this speed over the ground there is no drift to show, m/s: no arrow, no stop mark.
const DRIFT_FROM_MS = 0.2;
// The vessel brakes its drift from this deceleration up, m/s2. Under it the stop mark waits at the rim.
const BRAKING_FROM = 0.02;
// A mark out of range waits this far inside the rim of the scope, px. MARK_MOST: the same as a share of the range.
const RIM_GAP_PX = 12;
const MARK_MOST = (LAND_SCOPE_PX - RIM_GAP_PX) / LAND_SCOPE_PX;
// Radius of the dashed ring round the own vessel, px, as drawn. The stop mark within it of the site is on the site.
const RING_PX = 27;

// The sink to go to, m/s: what a braking with this share of the engines' spare acceleration brings to GO_FLOOR_MS at
// the ground. Never more than GO_MOST_MS.
const GO_SHARE = 0.5;
const GO_FLOOR_MS = 1;
const GO_MOST_MS = 100;
// The throttle to go to adds this much acceleration per m/s the sink is off, m/s2 per m/s.
const GO_GAIN = 0.3;
// The throttle to go to lets the planned braking in as the sink comes up to the plan: sink over (go - GO_FLOOR_MS). That
// divisor is never under this, m/s: at the ground the plan itself is GO_FLOOR_MS.
const GO_RAMP_MIN_MS = 0.1;
// BRAKE: the sink is over what a braking with this share of the spare acceleration still stops.
const BRAKE_SHARE = 0.8;
// The landing needs this many times the delta-v of a perfect one.
const DV_ROOM = 1.5;

// Ground is too steep from this share of the angle the vessel tips over at, and from this angle at the most, degrees.
// Without a tip angle (fewer than three legs down) the second number alone.
const STEEP_SHARE = 0.5;
const STEEP_MOST_DEG = 20;
const STEEP_NO_TIP_DEG = 10;

// GEAR DOWN and TOO STEEP come under these heights, m.
const GEAR_UNDER_M = 200;
const STEEP_UNDER_M = 200;
// TOO STEEP looks under the vessel itself while it drifts slower than this, m/s.
const STEEP_HERE_UNDER_MS = 1;
// TOO STEEP stays this long after the ground was last too steep, ms, and meanwhile holds down to this many degrees
// under the limit. The stop mark wanders, and the slope under it with it.
const STEEP_HOLD_MS = 1000;
const STEEP_LEAVE_DEG = 1;
// TILT comes under this height for any tilt over LAND_LEVEL_DEG, m. Higher up only for a tilt over the second number,
// degrees, and only while the drift is under its limit: a vessel that kills its drift has to lean.
const TILT_UNDER_M = 15;
const TILT_HIGH_DEG = 5;
// KILL DRIFT: the speed over the ground may be this, m/s, plus one more for every DRIFT_M_PER_MS of height.
const DRIFT_FLOOR_MS = 1;
const DRIFT_M_PER_MS = 50;

// The range of the scope as its place in RANGES, and whether AUTO picks it, which starts as SETUP keeps it.
let rangeAt = RANGE_AT_START;
let auto = settings.atStart("landRange") === "auto";
// The switch Site: false hides the site.
let siteOn = true;
// True while the word of the state line is FINAL.
let final = false;
// The range the plugin was last told, m. null = not since its pack came.
let toldRange = null;
// SAS as the last click wants it, shown until the game had time to answer: { until, on, mode }. null = none.
let held = null;
// Until when TOO STEEP holds, ms of performance.now().
let steepUntil = 0;
// The cells the outlines were made from, and the limit, so they are made once per grid and not once per update.
let outlinesOf = { text: null, limit: null, slopes: null, outlines: null };
// What the clicks need to know of the last update: whether there is a site, the antenna, and SAS as the game has it.
let latest = { hasSite: false, antenna: false, sasOn: undefined, sasMode: undefined };

/** The word of the state line: LANDED, FINAL, DESCENT, or none without a height. Keeps FINAL until FINAL_ENDS_OVER_M. */
function stateWord(height, landed) {
  if (height === undefined) final = false;
  else final = final ? !(height > FINAL_ENDS_OVER_M) : height < FINAL_UNDER_M;
  if (landed) return "LANDED";
  if (height === undefined) return "";
  return final ? "FINAL" : "DESCENT";
}

/**
 * Where the vessel stops if it keeps the braking it has now.
 * @param {number[]|null} drift  the velocity over the ground, m/s. null: none to show
 * @param {number[]|null} gain  the acceleration over the ground, m/s2. null: not known
 * @returns {{way: number[], far: number}|null} the way of the drift, and the m to the stop: Infinity while the vessel
 *   does not brake. null without a drift
 */
function stopOf(drift, gain) {
  if (drift === null) return null;
  const speed = Math.hypot(drift[0], drift[1]);
  const way = [drift[0] / speed, drift[1] / speed];
  // Minus the acceleration along the drift: plus while the vessel slows down.
  const braking = gain === null ? 0 : -(gain[0] * way[0] + gain[1] * way[1]);
  return { way, far: braking > BRAKING_FROM ? (speed * speed) / (2 * braking) : Infinity };
}

/** The range AUTO wants for a need in m: the smallest that holds it, and not a smaller one than now without room to spare. */
function autoRange(need) {
  let at = rangeAt;
  while (at < RANGES.length - 1 && need > RANGES[at]) at += 1;
  while (at > 0 && need <= AUTO_DOWN_SHARE * RANGES[at - 1]) at -= 1;
  return at;
}

/** A mark of the scope by the way to it and its distance in m: its place in ranges. Out of range it waits at MARK_MOST. */
function markAt(way, far, range) {
  const out = Math.min(far / range, MARK_MOST);
  return [way[0] * out, way[1] * out];
}

/** The outlines of the ground at or over the too-steep limit, made again only when the grid or the limit is another. */
function steepGround(text, limit) {
  if (text !== outlinesOf.text || limit !== outlinesOf.limit) {
    const slopes = text === outlinesOf.text ? outlinesOf.slopes : readCells(text);
    outlinesOf = { text, limit, slopes, outlines: steepOutlines(slopes, LAND_GRID_SIDE, limit) };
  }
  return outlinesOf;
}

/** The slope of the grid under a place, degrees. place: right and ahead of the vessel in m. undefined off the grid. */
function slopeUnder(grid, place, bearing) {
  const [east, north] = toGround(place, bearing);
  const cell = (2 * grid.range) / LAND_GRID_SIDE;
  return slopeAt(grid.slopes, LAND_GRID_SIDE, [(east - grid.east + grid.range) / cell, (north - grid.north + grid.range) / cell]);
}

/**
 * The slope under the stop mark where the scope draws it, degrees, and under the vessel itself while it hardly drifts.
 * @param {number[]|null} stopAt  the stop mark's place on the scope, in ranges
 * @returns {number|undefined} undefined off the grid
 */
function steepAhead(grid, stopAt, speed, range, bearing) {
  if (speed < STEEP_HERE_UNDER_MS || stopAt === null) return slopeUnder(grid, [0, 0], bearing);
  return slopeUnder(grid, [stopAt[0] * range, stopAt[1] * range], bearing);
}

/** The tilt cue: TILT, the larger of the two tilts in whole degrees, and the side the vessel leans to. */
function tiltWord(leanX, leanZ) {
  const sideways = Math.abs(leanX) >= Math.abs(leanZ);
  const size = Math.round(Math.abs(sideways ? leanX : leanZ));
  if (sideways) return `TILT ${size}° ${leanX < 0 ? "RIGHT" : "LEFT"}`;
  return `TILT ${size}° ${leanZ < 0 ? "FWD" : "BACK"}`;
}

/** SAS as the window shows it: what the last click wants while it is held, else what the game has. */
function sasNow(antenna) {
  if (held !== null && performance.now() >= held.until) held = null;
  if (held !== null) return held;
  return { on: antenna ? telemetry.read(SAS_ON_KEY) : undefined, mode: antenna ? telemetry.read(SAS_MODE_KEY) : undefined };
}

/** How every key of the window shows: "on" = lit, "off", or "gone" = it cannot be used now. And the word of a key that has one. */
function keysNow(antenna, sas, hasSite) {
  const keys = {};
  for (const [name, key] of Object.entries(SWITCHES)) {
    const on = antenna ? telemetry.read(key.value) : undefined;
    if (typeof on !== "boolean") keys[name] = { state: "gone" };
    else keys[name] = { state: on ? "on" : "off", word: on ? key.on : key.off };
  }
  for (const [name, mode] of Object.entries(SAS_MODES)) {
    if (typeof sas.on !== "boolean") keys[name] = { state: "gone" };
    else keys[name] = { state: sas.on && sas.mode === mode ? "on" : "off" };
  }
  keys.minus = { state: "off" };
  keys.plus = { state: "off" };
  keys.auto = { state: auto ? "on" : "off" };
  // Without a target on the ground the switch reads OFF, whatever it is set to.
  keys.site = { state: siteOn && hasSite ? "on" : "off", word: siteOn && hasSite ? "TGT" : "OFF" };
  return keys;
}

function readPack() {
  const pack = {};
  for (const field of FIELDS) pack[field] = telemetry.number(`kfdp.land.${field}`);
  return pack;
}

/**
 * The drift over the ground as the scope draws it: x to the right, y ahead, and the bearing of its top. With AHEAD_WAY -1
 * the plugin's right and ahead both point the other way, and its bearing is that of the scope's bottom.
 */
function overGround(pack) {
  const framed = pack.ahead !== undefined && pack.vRight !== undefined && pack.vAhead !== undefined;
  const bearing = framed ? (pack.ahead + (AHEAD_WAY === 1 ? 0 : 180)) % 360 : undefined;
  const speed = framed ? Math.hypot(pack.vRight, pack.vAhead) : undefined;
  const drift = speed >= DRIFT_FROM_MS ? [AHEAD_WAY * pack.vRight, AHEAD_WAY * pack.vAhead] : null;
  const gain = pack.aRight !== undefined && pack.aAhead !== undefined ? [AHEAD_WAY * pack.aRight, AHEAD_WAY * pack.aAhead] : null;
  const stop = stopOf(drift, gain);
  return { framed, bearing, speed, drift, stop };
}

/** The range of the scope, m. While AUTO is on it is picked again: room for the height, the site and the stop mark. */
function rangeNow(live, height, siteFar, stop) {
  if (auto && live) {
    const need = Math.max(
      AUTO_HEIGHT_SHARE * (height ?? 0),
      AUTO_ROOM * (siteFar ?? 0),
      stop !== null && Number.isFinite(stop.far) ? AUTO_ROOM * stop.far : 0,
    );
    rangeAt = autoRange(need);
  }
  return RANGES[rangeAt];
}

/**
 * Tells the plugin the range when it is another: the plugin makes its slope grid for the range it was told last. A pack
 * that just came may be from a plugin that was told nothing yet: a new flight, or the game started again.
 */
function tellRange(live, range) {
  if (!live) {
    toldRange = null;
  } else if (range !== toldRange) {
    telemetry.run([`kfdp.land.range[${range}]`]);
    toldRange = range;
  }
}

/** The places of the stop mark and the site on the scope, in ranges, and whether the vessel stops on the site. */
function marksOn(pack, stop, siteFar, range) {
  const stopAt = stop === null ? null : markAt(stop.way, stop.far, range);
  let siteAt = null;
  if (siteFar !== undefined) {
    const way = siteFar > 0 ? [(AHEAD_WAY * pack.siteRight) / siteFar, (AHEAD_WAY * pack.siteAhead) / siteFar] : [0, 1];
    siteAt = markAt(way, siteFar, range);
  }
  const apart = stopAt !== null && siteAt !== null ? Math.hypot(stopAt[0] - siteAt[0], stopAt[1] - siteAt[1]) : undefined;
  // A mark that waits inside the rim is not where it is drawn: two of those on one spot are not a landing on the site.
  const inRange = stop !== null && stop.far <= MARK_MOST * range && siteFar <= MARK_MOST * range;
  const onSite = inRange && apart <= RING_PX / LAND_SCOPE_PX;
  return { stopAt, siteAt, apart, onSite };
}

/** The slope grid with the outlines of its too-steep ground. null while a number of the grid or of the frame is missing. */
function gridNow(pack, cells, framed, steep) {
  const gridThere = typeof cells === "string" && pack.gridRange !== undefined && pack.gridEast !== undefined && pack.gridNorth !== undefined;
  return gridThere && framed
    ? { ...steepGround(cells, steep), range: pack.gridRange, east: pack.gridEast, north: pack.gridNorth }
    : null;
}

/** The sums of the landing. aMax: what the engines can do, m/s2 (kN over t). spare: what is left of it over gravity. */
function sumsOf(pack, { live, landed, height, speed, fuel, dvStage }) {
  const mass = telemetry.number(MASS_KEY);
  const thrustMax = telemetry.number(THRUST_MAX_KEY);
  const climb = telemetry.number(CLIMB_KEY);
  const sink = climb === undefined ? undefined : -climb;
  const aMax = thrustMax !== undefined && mass > 0 ? thrustMax / mass : undefined;
  const spare = aMax !== undefined && live ? aMax - pack.g : undefined;
  const canBrake = spare > 0 && height !== undefined && sink !== undefined;
  const flying = canBrake && !landed;

  const hover = aMax > 0 && live && (100 * pack.g) / aMax <= 100 ? (100 * pack.g) / aMax : undefined;
  let go;
  let thrGo;
  if (flying) {
    go = Math.min(GO_FLOOR_MS + Math.sqrt(2 * GO_SHARE * spare * height), GO_MOST_MS);
    // The braking of the plan, let in as the sink comes up to the plan, then gravity, then a push for what the sink is off.
    const planned = GO_SHARE * spare * Math.min(1, sink / Math.max(go - GO_FLOOR_MS, GO_RAMP_MIN_MS));
    thrGo = clamp((100 * (pack.g + planned + GO_GAIN * (sink - go))) / aMax, 0, 100);
  }
  let needs;
  if (canBrake && fuel !== undefined && dvStage > 0 && speed !== undefined) {
    const dvNeed = (DV_ROOM * Math.sqrt(speed * speed + sink * sink + 2 * pack.g * height) * aMax) / spare;
    needs = Math.min(100, (fuel * dvNeed) / dvStage);
  }
  return { climb, sink, spare, flying, hover, go, thrGo, needs };
}

/** The lean of the vessel in the frame of the scope, degrees: x under 0 = to the right, z under 0 = ahead. */
function leanOf(pack, live, height) {
  const leanX = live ? LEAN_X_WAY * AHEAD_WAY * pack.upX : undefined;
  const leanZ = live ? LEAN_Z_WAY * AHEAD_WAY * pack.upZ : undefined;
  // The ground's normal the same way, and the lean the level line shows: against the ground once it is in view.
  const groundX = pack.gndX === undefined ? leanX : LEAN_X_WAY * AHEAD_WAY * pack.gndX;
  const lineX = height < LAND_GROUND_FROM_M ? groundX : leanX;
  const tilt = live ? Math.max(Math.abs(leanX), Math.abs(leanZ)) : undefined;
  return { leanX, leanZ, groundX, lineX, tilt };
}

/** True while TOO STEEP holds: under STEEP_UNDER_M, with the ground ahead at the limit now or within the last STEEP_HOLD_MS. */
function steepNow(grid, steep, height, stopAt, speed, range, bearing) {
  let tooSteep = false;
  if (height < STEEP_UNDER_M && grid !== null) {
    const margin = performance.now() < steepUntil ? STEEP_LEAVE_DEG : 0;
    if (steepAhead(grid, stopAt, speed, range, bearing) >= steep - margin) steepUntil = performance.now() + STEEP_HOLD_MS;
    tooSteep = performance.now() < steepUntil;
  }
  return tooSteep;
}

/** The cue: the first that holds. None without the pack, and none once landed. */
function cueOf({
  pack, live, landed, height, speed, fuel, stopAt, siteAt, apart, flying, sink, spare, needs, tilt, leanX, leanZ, tooSteep,
}) {
  const driftLimit = height === undefined ? undefined : DRIFT_FLOOR_MS + height / DRIFT_M_PER_MS;
  let cue = "none";
  let cueWord;
  const say = (text) => {
    cue = "word";
    cueWord = text;
  };
  if (!live || landed) {
    // Nothing to say.
  } else if (flying && sink > GO_FLOOR_MS + Math.sqrt(2 * BRAKE_SHARE * spare * height)) {
    cue = "brake";
  } else if (fuel < needs) {
    say("FUEL SHORT");
  } else if (pack.legs > 0 && pack.legsDown < pack.legs && height < GEAR_UNDER_M) {
    say("GEAR DOWN");
  } else if (tooSteep) {
    say("TOO STEEP");
  } else if (tilt > LAND_LEVEL_DEG && (height < TILT_UNDER_M || (tilt > TILT_HIGH_DEG && speed < driftLimit))) {
    say(tiltWord(leanX, leanZ));
  } else if (speed > driftLimit && !(siteAt !== null && stopAt !== null && apart < Math.hypot(siteAt[0], siteAt[1]))) {
    say("KILL DRIFT");
  }
  return { cue, cueWord };
}

/**
 * Works out everything the LAND window shows. computed.js calls it once per refresh.
 * @param {number|undefined} fuel  the lowest tank among the propellants the engines burn, 0 to 100
 * @param {number|undefined} dvStage  the delta-v of the stage on the engines, m/s
 * @returns {object} one field per kfd.land. value. A field without data is undefined
 */
export function update({ fuel, dvStage }) {
  const pack = readPack();
  // The plugin writes g and both tilts in every pack: with them the pack is there.
  const live = pack.g !== undefined && pack.upX !== undefined && pack.upZ !== undefined;
  const cells = telemetry.read(CELLS_KEY);

  const antenna = telemetry.read(PAUSED_KEY) === 0;
  const sas = sasNow(antenna);
  const landed = telemetry.read(LANDED_KEY) === true;
  const body = telemetry.read(BODY_KEY);
  const word = stateWord(pack.height, landed);
  // The 500 m rule: the ladder, the lines of the ground, the hatch and the slope notch show from FINAL on.
  const low = landed || final;
  const height = pack.height === undefined ? undefined : Math.max(pack.height, 0);

  const { framed, bearing, speed, drift, stop } = overGround(pack);
  const hasSite = framed && pack.siteRight !== undefined && pack.siteAhead !== undefined;
  const siteFar = hasSite && siteOn ? Math.hypot(pack.siteRight, pack.siteAhead) : undefined;
  const range = rangeNow(live, height, siteFar, stop);
  tellRange(live, range);
  const { stopAt, siteAt, apart, onSite } = marksOn(pack, stop, siteFar, range);

  const steep = pack.tip === undefined ? STEEP_NO_TIP_DEG : Math.min(STEEP_SHARE * pack.tip, STEEP_MOST_DEG);
  const grid = gridNow(pack, cells, framed, steep);
  const { climb, sink, spare, flying, hover, go, thrGo, needs } = sumsOf(pack, { live, landed, height, speed, fuel, dvStage });
  const { leanX, leanZ, groundX, lineX, tilt } = leanOf(pack, live, height);
  const tooSteep = steepNow(grid, steep, height, stopAt, speed, range, bearing);
  const { cue, cueWord } = cueOf({
    pack, live, landed, height, speed, fuel, stopAt, siteAt, apart, flying, sink, spare, needs, tilt, leanX, leanZ, tooSteep,
  });

  latest = { hasSite, antenna, sasOn: sas.on, sasMode: sas.mode };
  const title = typeof body !== "string" || body === "" ? undefined : `${body.toUpperCase()}  ${word}`.trimEnd();

  return {
    title,
    cue,
    cueWord,
    hover,
    thrGo,
    fuel,
    fuelNeeds: needs,
    // New objects at every refresh, so the pictures repaint at every update: they skip the work themselves when nothing moved.
    level: !live ? IDLE : {
      live: true,
      height,
      low,
      landed,
      // Degrees. sideways and ground: plus turns the line clockwise. foreAft: plus moves the diamond down.
      sideways: lineX,
      ground: groundX,
      foreAft: leanZ,
      level: Math.abs(lineX) <= LAND_LEVEL_DEG,
      boxed: Math.abs(leanZ) <= LAND_LEVEL_DEG,
      range,
      // Where the top of the scope points, degrees from north through east.
      bearing,
      grid: low ? grid : null,
    },
    bars: { height, climb, go, limit: live ? pack.limit : undefined, word: pack.legsDown > 0 ? "legs" : "hull" },
    scope: {
      live: live && framed,
      range,
      low,
      bearing,
      drift,
      speed,
      stop: stopAt,
      site: siteAt,
      siteFar,
      onSite,
      grid: low ? grid : null,
      slope: low ? pack.slope : undefined,
      downhill: pack.downhill,
    },
    keys: keysNow(antenna, sas, hasSite),
  };
}

/** The window left the screen. Nothing may pass for fresh at the next show, and the plugin is told the range again. */
export function sleep() {
  final = false;
  toldRange = null;
  held = null;
}

/**
 * A click on a key of the window.
 * @param {string} name  the key's data-land mark
 * @returns {boolean} true when the page itself has something new to show at once. false: the game answers, or nothing changed
 */
export function press(name) {
  if (name === "minus" || name === "plus") {
    const to = clamp(rangeAt + (name === "plus" ? 1 : -1), 0, RANGES.length - 1);
    if (to === rangeAt) return false;
    rangeAt = to;
    auto = false;
    return true;
  }
  if (name === "auto") {
    auto = true;
    return true;
  }
  if (name === "site") {
    // Without a target on the ground there is nothing to switch.
    if (!latest.hasSite) return false;
    siteOn = !siteOn;
    return true;
  }
  if (!latest.antenna) return false;

  const key = SWITCHES[name];
  if (key !== undefined) {
    telemetry.run([key.action]);
    return false;
  }
  const mode = SAS_MODES[name];
  if (mode === undefined) return false;
  const lit = latest.sasOn === true && latest.sasMode === mode;
  if (!lit) {
    // A mode set while SAS is off does nothing, so SAS is switched on first. Both actions go in one message.
    telemetry.run(latest.sasOn === true ? [`f.setSASMode[${mode}]`] : ["f.sas[true]", `f.setSASMode[${mode}]`]);
    held = { on: true, mode };
  } else if (mode === STABILITY) {
    telemetry.run(["f.sas[false]"]);
    held = { on: false, mode };
  } else {
    telemetry.run([`f.setSASMode[${STABILITY}]`]);
    held = { on: true, mode: STABILITY };
  }
  // Shown at once, and held until the game had time to answer.
  held.until = performance.now() + SAS_HOLD_MS;
  return true;
}
