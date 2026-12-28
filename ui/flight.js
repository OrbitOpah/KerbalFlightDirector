// The ASCENT window's brain: follows a flight from liftoff to orbit, works out the cue, keeps the flown path
// and writes the flight log. computed.js calls update() once per refresh.
// Runs only while the ASCENT window is displayed: a closed window is a gap in the path and in the log.

import * as telemetry from "./telemetry.js";
import * as storage from "./storage.js";
import * as settings from "./settings.js";
import * as G from "./guidance.js";
import { G0, GROUNDED, THRUST_RUNNING_KN, VESSEL_NAME_KEY } from "./constants.js";
import { DEG, clamp } from "./maths.js";

// Drag per tonne is measured in these first seconds: fast enough for a drag reading worth having, slow enough
// that the line has settled before it matters. m/s against the ground.
const DRAG_FROM_MS = 30;
const DRAG_TO_MS = 120;
// Nose within this of the airflow, or the reading is the side of the rocket and not its front. Degrees.
const DRAG_NOSE_DEG = 5;
// What a degree off the airflow adds to the drag, as a share. The four test rockets: 0.09 to 0.16.
const DRAG_PER_DEG = 0.12;
// Thrust-to-weight is taken over the first seconds off the ground, then frozen: the line must not wander as the tanks drain.
const TWR_FOR_S = 3;

// Flames: the game draws them above Mach 2.5 while the air is thicker than a density that falls with speed. From five
// logged flights: gone at 0.0026 kg/m3 at 1108 m/s, and at about the fourth power less for more speed.
const FLAME_MACH = 2.5;
const FLAME_RHO = 0.0026;
const FLAME_MS = 1108;
const FLAME_POWER = 4.04;
// The air tape runs from 0 to this, as drawn.
const TAPE_TOP = 1.5;

// Everything update() reads straight from Telemachus. computed.js subscribes to these for every ascent value.
export const KEYS = [
  "v.altitude", "v.srfSpeed", "v.verticalSpeed", "v.surfaceSpeed", "v.obtSpeed", "v.lat", "v.long",
  "n.pitch", "n.heading", "v.mass", "f.throttle", "v.atmosphericDensity", "v.dynamicPressurekPa", "v.mach",
  "v.geeForce", "v.terrainHeight", "v.situation", "v.body", VESSEL_NAME_KEY, "t.universalTime",
  "o.ApA", "o.PeA", "o.timeToAp", "o.eccentricity", "o.inclination",
  "kfdp.engine.thrust", "kfdp.aero.drag", "kfdp.aero.aoa",
  "kfdp.launch.lat", "kfdp.launch.lon", "kfdp.launch.alt", "dv.totalDVActual",
  // For the flight log only, nothing on screen reads these.
  "kfdp.aero.lift", "kfdp.heat.skin", "kfdp.heat.core", "kfdp.fx.scalar", "kfdp.fx.state",
];

// Slower than this over the ground, m/s, and the direction of flight is noise: no path angle, no turn rate.
const MOVING_MS = 5;
// Turn rate and acceleration are slopes over the last so many s of game time. Shorter is twitchy, longer lags.
const SLOPE_S = 2;
// An Ap this close under the target, km, counts as there. Nobody cuts an engine to the metre.
const AP_SLACK_KM = 0.5;
// The best turn rate closes a pitch error over this many s.
const SETTLE_S = 5;
// The white line ahead takes the nose as its mean over this many s. A hand on the stick wobbles; the line should not.
const NOSE_S = 3;
// CUT ENGINE comes up when the Ap is this many s from the target at the rate it climbs, and stays until it is this far again.
const CUT_SOON_S = 5;
const CUT_KEEP_S = 8;
// This close it says so outright: a finger needs about a second.
const CUT_NOW_S = 1;
// The line ahead of the vessel: this share of the width of the graph, as km of path.
const AHEAD_SHARE = 0.22;
// A hole this long in the samples, s, breaks the flown line. The window was closed, or the link was gone.
const GAP_S = 3;
// A hop shorter than this, s, with less than this many m gained, is landing legs settling. Not a flight.
const HOP_S = 4;
const HOP_M = 20;
// The graph steps out when the vessel passes this share of its width or height, and when the Ap passes that one.
const STEP_AT = 0.85;
const STEP_AT_AP = 0.95;
// And when the Ap stands higher than this share of the height: over it is room for its mark and its name.
const STEP_AT_AP_UP = 0.92;
// Without air the graph fits the burn: up to this many times the altitude where the reference cuts its engine.
const REACH_OVER_CUT = 1.5;
// The pitch graph: 4 minutes across at first, doubled each time the flight gets to 90 % of it.
const SPAN_S = 240;
// Its scale in air, degrees each way from prograde. The green bar of the drawing is the middle third: 3 degrees,
// what the line asks of the nose. Further out the trace sits on the edge: how far off is not the point.
const PITCH_END_AIR = 9;

// Where finished flights wait for a download, in the session storage: they survive a reload and go when the tab closes.
const STORE = "kfd.ascent.flights";
// About 5 MB is all the browser gives. Oldest flights go first.
const STORE_FLIGHTS_MAX = 30;

// Per body name: what was asked for once and kept. radius km, gm m3/s2, curve = air densities, peak m.
const bodies = new Map();
// The keys asked of Telemachus right now for those one-time answers.
let asking = [];

// Target orbit per body name, km: what the player set, and at first what SETUP keeps for Kerbin and the Mun. Without an
// entry the body gets its default.
const targets = new Map([["Kerbin", settings.atStart("ascentKerbin")], ["Mun", settings.atStart("ascentMun")]]);

// The flight being followed, or null. See startFlight() for what is in it.
let flight = null;
// Finished flights, oldest first: { summary, rows }.
let finished = loadFinished();
// The number of the newest flight. Carried on from the stored ones, so a number is never given out twice.
let flightCount = finished.reduce((highest, entry) => Math.max(highest, entry.summary?.flight ?? 0), 0);

// What the last update saw: for liftoff, vessel changes and the slopes.
let last = { grounded: undefined, vessel: undefined, ut: undefined };
// Where the vessel stood when the page last saw it on the ground. The fallback for a plugin without a liftoff point.
let groundSpot = null;
// The last few s of game time: { ut, fpa, speed, orbital, ap }.
let recent = [];
// Degrees the nose was above prograde over the last NOSE_S: { ut, off }.
let nose = [];
// The reference path in use, and what it was built for.
let reference = { key: "", ref: null, bands: null, bandsFor: "" };
// The target box as last handed out. A new object only when something in it changed.
let targetInfo = null;
// What the last update handed out, for the click handlers.
let latest = null;

/** Asks Telemachus for keys whose answer never changes, keeps the answers and drops the keys again. */
function askOnce(keys) {
  const fresh = keys.filter((key) => !asking.includes(key));
  const gone = asking.filter((key) => !keys.includes(key));
  if (fresh.length > 0) telemetry.want(fresh);
  if (gone.length > 0) telemetry.drop(gone);
  asking = keys;
}

/** The window left the screen: nothing stays subscribed. */
export function sleep() {
  askOnce([]);
  askStages(false);
  recent = [];
  nose = [];
  // vessel and ut stay: a flight that carries on behind a closed window is the same flight when it opens again.
  // What the vessel did meanwhile was not seen, so a liftoff behind the closed window is not "seen from the ground up".
  last.grounded = undefined;
}

/**
 * What is known about the body the vessel is at. Asks for what is missing.
 * @param {string} name     v.body
 * @param {number} index    the body's number, for the b.* keys. undefined until computed.js found it
 * @returns {object} radius, gm, curve, top, peak: each undefined until its answer is in
 */
function bodyFacts(name, index) {
  let facts = bodies.get(name);
  if (facts === undefined) {
    facts = { radius: undefined, gm: undefined, curve: undefined, top: undefined, step: undefined, peak: undefined };
    bodies.set(name, facts);
  }
  const keys = [];
  if (index !== undefined && (facts.radius === undefined || facts.gm === undefined)) {
    const radiusKey = `b.radius[${index}]`;
    const gmKey = `b.o.gravParameter[${index}]`;
    const radius = telemetry.number(radiusKey);
    const gm = telemetry.number(gmKey);
    if (radius > 0 && gm > 0) {
      facts.radius = radius / 1000;
      facts.gm = gm;
    } else {
      keys.push(radiusKey, gmKey);
    }
  }
  if (facts.curve === undefined) {
    // "Kerbin;70000;1000;1.225;1.085;...": name, top m, step m, then one density per step (plugin/KfdFlight.Body.cs).
    const text = telemetry.read("kfdp.body.atmo");
    const parts = typeof text === "string" ? text.split(";") : [];
    // The name has to be this body's. Right after a change of body the plugin may still hold the last one.
    if (parts.length >= 3 && parts[0] === name) {
      facts.top = Number(parts[1]) / 1000;
      facts.step = Number(parts[2]) / 1000;
      facts.curve = parts.slice(3).map(Number);
      // The game's own estimate. Only used for a body the table in guidance.js does not know.
      facts.peak = telemetry.number("kfdp.body.peak");
    } else {
      keys.push("kfdp.body.atmo", "kfdp.body.peak");
    }
  }
  askOnce(keys);
  return facts;
}

/** Distance over the ground between two places on a body, km. Haversine: good down to a few m. */
function overGround(radius, lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * DEG;
  const dLon = (lon2 - lon1) * DEG;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Slope of one field of the recent samples, per s. Least squares, so one odd sample does not swing it. */
function slope(field) {
  const rows = recent.filter((row) => row[field] !== undefined);
  if (rows.length < 3 || rows[rows.length - 1].ut - rows[0].ut < 0.5) return undefined;
  const meanT = rows.reduce((sum, row) => sum + row.ut, 0) / rows.length;
  const meanV = rows.reduce((sum, row) => sum + row[field], 0) / rows.length;
  let top = 0;
  let bottom = 0;
  for (const row of rows) {
    top += (row.ut - meanT) * (row[field] - meanV);
    bottom += (row.ut - meanT) ** 2;
  }
  return bottom > 0 ? top / bottom : undefined;
}

// What the line table is read with: the vessel it is for, thrust-to-weight, tonnes per m2 of drag area,
// the readings behind that, and whether both are final.
let liner = { vessel: "", twr: undefined, beta: undefined, readings: [], locked: false };
// Drag per tonne of vessels flown before, by name. So the line is right from the pad the second time.
const dragSeen = new Map();

/**
 * Keeps thrust-to-weight and drag per tonne for the line table up to date. On the ground: what the stage would give, and
 * the drag of the last flight if there was one. Then measured over the first seconds, and frozen.
 */
function followLine(now, inputs, gravity) {
  if (now.grounded || liner.vessel !== now.id) {
    const twr = inputs.stage.twr ?? (liner.vessel === now.id ? liner.twr : undefined);
    liner = { vessel: now.id, twr, beta: dragSeen.get(now.id), readings: [], locked: false };
    if (now.grounded) return;
  }
  if (liner.locked || flight === null) return;
  // Thrust over weight, kN over t x m/s2.
  // Only on a flight seen from the ground up. Walked in on half way, the thrust-to-weight of now says nothing about liftoff.
  if (flight.complete && now.t <= TWR_FOR_S && now.thrust > 0 && now.mass > 0 && gravity > 0) liner.twr = now.thrust / (now.mass * gravity);
  // Drag area = drag / Q, kN over kPa = m2. Tonnes over that is the number the table wants.
  if (now.speed >= DRAG_FROM_MS && now.speed <= DRAG_TO_MS && now.aoa < DRAG_NOSE_DEG && now.drag > 0 && now.q > 0 && now.mass > 0) {
    // Nose-on area: a few degrees off the airflow already show some of the rocket's side. About 12 % per degree on the test rockets.
    liner.readings.push(now.mass * now.q / now.drag * (1 + DRAG_PER_DEG * now.aoa));
    // The middle one of all readings so far: one odd reading moves nothing.
    const sorted = [...liner.readings].sort((a, b) => a - b);
    liner.beta = sorted[Math.floor(sorted.length / 2)];
  }
  if (now.speed > DRAG_TO_MS) {
    liner.locked = true;
    if (liner.beta !== undefined) dragSeen.set(now.id, liner.beta);
  }
}

/** The rule numbers for a body, from the table in guidance.js. undefined = body not in the table. */
function ruleFor(name, air, targetKm) {
  const body = G.BODIES[name];
  if (body === undefined) return undefined;
  const [gain, limit] = air ? G.RULE.steerAir : G.RULE.steerVacuum;
  if (body.lines === undefined) {
    return { start: body.start, end: body.end, shape: body.shape, cut: G.RULE.cut, gain, limit };
  }
  // Whole steps: thrust-to-weight to 0.01 and drag per tonne to 1, or the path would be built again at every reading.
  const twr = Math.round((liner.twr ?? body.lines.twr[1]) * 100) / 100;
  const beta = Math.round(liner.beta ?? body.beta);
  const line = G.lineNumbers(body.lines, twr, beta);
  const tidy = (value, digits) => Number(value.toFixed(digits));
  return {
    start: tidy(line.start, 2), tip: tidy(line.tip, 1), scale: tidy(line.scale, 1),
    // The engine-off altitude of the table is for one target. A higher orbit burns longer.
    off: tidy(line.off + body.lines.offGain * Math.log(targetKm / body.lines.offFor), 1),
    bandKm: body.bandKm, twr, beta, gain, limit,
  };
}

/** Frames for a body the table does not know: Kerbin's or the Mun's, scaled to its size. */
function framesFor(name, air, top, radius) {
  if (G.BODIES[name] !== undefined) return G.BODIES[name];
  const like = air ? G.BODIES.Kerbin : G.BODIES.Mun;
  const scale = air ? top / 70 : radius / 200;
  return {
    frames: like.frames.map(([width]) => {
      const wide = G.roundUp(width * scale);
      return [wide, G.tickStep(G.roundUp(wide))];
    }),
    tops: like.tops.map((value) => G.roundUp(value * scale)),
    fit: like.fit,
    presets: [],
  };
}

/** The target orbit and what the target box shows. A new object only on a change. */
function targetFor(name, top, peakKm, soiKm, radius) {
  const lowest = G.lowestTarget(top, peakKm);
  // Four digits fit the field. And an orbit has to stay inside the sphere of influence.
  const highest = Math.max(lowest, Math.min(9999, Math.floor((soiKm ?? Infinity) - radius) - 1));
  const km = clamp(targets.get(name) ?? lowest, lowest, highest);
  // A body the table does not know gets round numbers a bit over its lowest orbit.
  const listed = G.BODIES[name]?.presets ?? [1.15, 1.4, 2].map((times) => G.roundUp(lowest * times));
  const more = listed.filter((value) => value > lowest);
  const presets = [lowest, ...more].slice(0, 4);
  const same = targetInfo !== null && targetInfo.body === name && targetInfo.km === km &&
    targetInfo.lowest === lowest && targetInfo.highest === highest && targetInfo.presets.join() === presets.join();
  if (!same) targetInfo = { body: name, km, lowest, highest, presets };
  return targetInfo;
}

/** Sets the target orbit of the body the vessel is at, in km. Out of range becomes the nearest allowed number. */
export function setTarget(km) {
  if (targetInfo === null || !Number.isFinite(km)) return;
  targets.set(targetInfo.body, clamp(Math.round(km), targetInfo.lowest, targetInfo.highest));
}

/** The reference path for the numbers given, built once and kept until one of them changes. */
function referenceFor(name, facts, air, site, target, rule) {
  if (rule === undefined || facts.radius === undefined) return null;
  // Site to 10 m: on the pad the altitude wobbles by cm, and every wobble would build the path again.
  const siteKm = Math.round(site * 100) / 100;
  const key = [name, target, siteKm, rule.start, rule.end, rule.shape, rule.cut, rule.tip, rule.scale, rule.off].join("|");
  if (key !== reference.key) {
    reference = {
      key,
      ref: G.buildReference({
        radius: facts.radius, gm: facts.gm, air, site: siteKm, target,
        start: rule.start, end: rule.end, shape: rule.shape, cut: rule.cut,
        tip: rule.tip, scale: rule.scale, off: rule.off, bandKm: rule.bandKm,
        band0: G.RULE.band0, bandSlope: G.RULE.bandSlope,
      }),
      bands: null,
      bandsFor: "",
    };
  }
  return reference.ref;
}

/** The corridor outlines for the width of the graph in use. Rebuilt when the graph steps out. */
function bandsFor(width) {
  if (reference.ref === null) return null;
  const forWhat = `${reference.key}|${width}`;
  if (reference.bandsFor !== forWhat) {
    reference.bandsFor = forWhat;
    // 15 % past the edge, so the outline does not close inside the picture.
    reference.bands = G.corridor(reference.ref, width * 1.15);
  }
  return reference.bands;
}

/** A new flight. complete = seen from the ground up, false for one the page walked in on. */
function startFlight(now, complete, origin) {
  flightCount += 1;
  return {
    number: flightCount,
    vessel: now.vessel, body: now.body, air: now.air, complete, origin,
    // Real time, for the log. Game time for everything else.
    started: new Date().toISOString().slice(0, 19).replace("T", " "),
    startUt: now.ut, startMass: now.mass, startAlt: now.alt,
    // Flown line: { x, h, t } or null for a gap. Terrain under it.
    path: [], terrain: [],
    // The pitch graph: t = s since liftoff, pitch = degrees the nose is above prograde.
    series: { t: [], pitch: [] },
    // CUT ENGINE: shown right now, and done with once the first coast began. The burn at Ap must not bring it back.
    cutOn: false, coasted: false,
    rows: [], events: [],
    // Sums since liftoff, m/s: what the engines gave, and where it went.
    spent: 0, lostGravity: 0, lostDrag: 0, lostSteer: 0,
    maxQ: null, maxG: 0, outside: 0, flying: 0, offsetSum: 0, offsetCount: 0,
    // Hottest skin and inside over their limits (1 = the part blows), strongest flame effect. undefined = the plugin sent none.
    maxSkin: undefined, maxCore: undefined, maxFx: undefined,
    lastSecond: -1, lastPoint: -1, gaps: 0, lastSample: undefined,
    wasRunning: undefined, stage: undefined, sawAp: false, sawSpace: false,
    frame: 0, reach: 0, wide: 0, span: SPAN_S,
    // closed: undefined while flying. Then "orbit", "ground", "left".
    closed: undefined, frozen: null, rule: null, target: undefined,
  };
}

/** Ends the flight, files it for the log and keeps it for the picture until the next launch. */
function closeFlight(result, now) {
  if (flight === null || flight.closed !== undefined) return;
  flight.closed = result;
  flight.events.push(result);
  const lastRow = flight.rows[flight.rows.length - 1];
  if (lastRow !== undefined) lastRow.event = [lastRow.event, result].filter(Boolean).join(" ");
  const maxQRow = flight.maxQ === null ? undefined : flight.rows.find((row) => row.t >= flight.maxQ.t);
  if (maxQRow !== undefined && flight.complete) maxQRow.event = [maxQRow.event, "maxq"].filter(Boolean).join(" ");

  // A hop of the landing legs is not a flight. Neither is anything without a single row.
  const hop = flight.flying < HOP_S && (flight.maxAlt ?? 0) - flight.startAlt * 1000 < HOP_M;
  if (flight.rows.length === 0 || hop) {
    flightCount -= 1;
    flight = null;
    return;
  }

  finished.push({ summary: summaryOf(result, now), rows: flight.rows });
  storeFinished();
  console.info(`KFD: ascent flight ${flight.number} ended (${result}), ${flight.rows.length} rows in the log.`);
}

/**
 * The one line of the log that sums a flight up.
 * @param {string} result       how it ended: "orbit", "ground", "left", or "in flight" for one still going
 * @param {object|null} now     the vessel at that moment. null when it is gone (other vessel, revert)
 */
function summaryOf(result, now) {
  const rule = flight.rule ?? {};
  return {
    flight: flight.number, started: flight.started, vessel: flight.vessel, body: flight.body,
    target_km: flight.target, rule_start_km: rule.start, rule_end_km: rule.end, rule_shape: rule.shape,
    rule_cut: rule.cut, rule_tip: rule.tip, rule_scale_km: rule.scale, rule_off_km: rule.off, rule_twr: rule.twr, rule_beta: rule.beta,
    steer_gain: rule.gain, steer_limit: rule.limit,
    recorded: flight.complete ? "complete" : "partial", gaps: flight.gaps, origin: flight.origin.from, result,
    time_s: Math.round(flight.lastSample?.t ?? 0),
    dv_spent: round(flight.spent, 1), loss_gravity: round(flight.lostGravity, 1),
    loss_drag: round(flight.lostDrag, 1), loss_steering: round(flight.lostSteer, 1),
    dv_left: round(now?.dvLeft, 0), mass_start_t: round(flight.startMass, 3), mass_end_t: round(now?.mass, 3),
    ap_km: round(now?.ap, 2), pe_km: round(now?.pe, 2), ecc: round(now?.ecc, 4), inc_deg: round(now?.inc, 2),
    max_q_kpa: flight.complete ? round(flight.maxQ?.q, 2) : undefined,
    max_q_alt_km: flight.complete ? round(flight.maxQ?.alt, 2) : undefined, max_g: round(flight.maxG, 2),
    max_heat_skin: round(flight.maxSkin, 3), max_heat_core: round(flight.maxCore, 3), max_fx: round(flight.maxFx, 3),
    outside_corridor_s: round(flight.outside, 0),
    mean_offset_bands: flight.offsetCount > 0 ? round(flight.offsetSum / flight.offsetCount, 2) : undefined,
  };
}

function round(value, decimals) {
  return typeof value === "number" && Number.isFinite(value) ? Number(value.toFixed(decimals)) : undefined;
}

function loadFinished() {
  const stored = storage.read("session", STORE);
  return Array.isArray(stored) ? stored : [];
}

function storeFinished() {
  while (finished.length > STORE_FLIGHTS_MAX) finished.shift();
  // Refused: the storage is full. The oldest flight goes, until it fits or nothing is left to throw out.
  while (!storage.write("session", STORE, finished) && finished.length > 1) finished.shift();
}

/** How many flights a click on LOG would save. */
export function logCount() {
  return finished.length + (flight !== null && flight.closed === undefined && flight.rows.length > 0 ? 1 : 0);
}

/**
 * The log as one text: a table with one row per flight, an empty line, then every sample with its flight number.
 * Written the way the browser writes numbers, so Excel on the same PC opens it: 1,5 with ; between, or 1.5 with , between.
 * @returns {{ name: string, text: string }|null} null when nothing is recorded
 */
export function logFile() {
  const flights = [...finished];
  if (flight !== null && flight.closed === undefined && flight.rows.length > 0) {
    flights.push({ summary: summaryOf("in flight", flight.lastSample ?? null), rows: flight.rows });
  }
  if (flights.length === 0) return null;

  const comma = (1.5).toLocaleString().includes(",");
  const between = comma ? ";" : ",";
  const cell = (value) => {
    if (value === undefined || value === null) return "";
    if (typeof value === "number") return comma ? String(value).replace(".", ",") : String(value);
    // A name with the separator or a quote in it goes in quotes, quotes doubled. Vessel names are free text.
    const text = String(value);
    return /[",;\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const table = (records) => {
    const columns = [];
    for (const record of records) {
      for (const name of Object.keys(record)) if (!columns.includes(name)) columns.push(name);
    }
    return [columns.join(between), ...records.map((record) => columns.map((name) => cell(record[name])).join(between))];
  };

  const lines = [
    ...table(flights.map((entry) => entry.summary)),
    "",
    ...table(flights.flatMap((entry) => entry.rows.map((row) => ({ flight: entry.summary.flight, ...row })))),
  ];
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  // \r\n: the line end Excel and Notepad both take.
  return { name: `kfd-ascent-log-${stamp}.csv`, text: lines.join("\r\n") + "\r\n" };
}

/** One row of the log. Units are in the column names. */
function logRow(now, guide, event) {
  return {
    t: Math.round(now.t), phase: now.cue,
    alt_m: round(now.alt * 1000, 0), downrange_m: round(now.x * 1000, 0), lat: round(now.lat, 4), lon: round(now.lon, 4),
    pitch: round(now.pitch, 1), heading: round(now.heading, 1), fpa: round(now.fpa, 1), aoa: round(now.aoa, 1),
    v_srf: round(now.speed, 1), v_orb: round(now.orbital, 1), v_vert: round(now.vertical, 1), v_horz: round(now.sideways, 1),
    pitch_best: round(guide.pitchBest, 1), turn_now: round(guide.turnNow, 3), turn_best: round(guide.turnBest, 3),
    turn_natural: round(guide.natural, 3), offset_bands: round(guide.at?.bands, 2), offset_km: round(guide.at?.offset, 3),
    throttle: round(now.throttle, 2), thrust_kn: round(now.thrust, 1), mass_t: round(now.mass, 3), drag_kn: round(now.drag, 2),
    lift_kn: round(now.lift, 2),
    speed_ratio: round(guide.ratio, 2), q_kpa: round(now.q, 2), mach: round(now.mach, 2), rho: round(now.rho, 5),
    ap_km: round(now.ap, 2), pe_km: round(now.pe, 2), t_ap_s: round(now.tAp, 0), stage: now.stage,
    dv_stage: round(now.dvStage, 0), dv_left: round(now.dvLeft, 0), g: round(now.gee, 2),
    dv_spent: round(flight.spent, 1), loss_gravity: round(flight.lostGravity, 1), loss_drag: round(flight.lostDrag, 1),
    loss_steering: round(flight.lostSteer, 1),
    heat_skin: round(now.heatSkin, 3), heat_core: round(now.heatCore, 3), fx: round(now.fx, 3), fx_state: round(now.fxState, 2), event,
  };
}

/** Burn time for a delta-v in s, through as many stages as it takes. undefined when the vessel does not have it. */
function burnTime(need, now, stage) {
  if (!(need > 0)) return need === 0 ? 0 : undefined;
  const one = (mass, thrust, isp, dv) => mass * isp * G0 / thrust * (1 - Math.exp(-dv / (isp * G0)));
  if (stage.dv === undefined || !(stage.thrust > 0) || !(stage.isp > 0) || now.mass === undefined) return undefined;
  if (need <= stage.dv) {
    askStages(false);
    return one(now.mass, stage.thrust, stage.isp, need);
  }

  // The stage on the engine now does not have it. The rest comes from the stages after it.
  // dv.stages is a fat key, the whole table at every update. Asked for only in this corner, and dropped again.
  askStages(true);
  const table = telemetry.read("dv.stages");
  if (!Array.isArray(table) || stage.number === undefined) return undefined;
  let time = one(now.mass, stage.thrust, stage.isp, stage.dv);
  let left = need - stage.dv;
  // Stages fire downward: after stage 2 comes stage 1.
  const later = table.filter((entry) => entry.stage < stage.number).sort((a, b) => b.stage - a.stage);
  for (const entry of later) {
    if (!(entry.deltaVVac > 0) || !(entry.thrustVac > 0) || !(entry.ispVac > 0)) continue;
    const part = Math.min(left, entry.deltaVVac);
    time += one(entry.startMass, entry.thrustVac, entry.ispVac, part);
    left -= part;
    if (left <= 0) return time;
  }
  return undefined;
}

let stagesAsked = false;
function askStages(on) {
  if (on === stagesAsked) return;
  stagesAsked = on;
  if (on) telemetry.want(["dv.stages"]);
  else telemetry.drop(["dv.stages"]);
}

/** The vessel as the newest update has it. A field without data is undefined. km, m/s, degrees, t and kN. */
function readVessel(inputs, body, situation, altM, ut) {
  const vessel = telemetry.read(VESSEL_NAME_KEY);
  const grounded = GROUNDED.includes(situation);
  const now = {
    body, vessel, ut, grounded,
    // What a flight belongs to: another vessel or another body is another flight.
    id: `${vessel}|${body}`,
    // air: true with an atmosphere, false without, undefined until computed.js has looked the body up.
    air: inputs.atmo === undefined ? undefined : inputs.atmo > 0,
    t: 0,
    alt: altM / 1000,
    speed: telemetry.number("v.srfSpeed"), vertical: telemetry.number("v.verticalSpeed"), sideways: telemetry.number("v.surfaceSpeed"),
    orbital: telemetry.number("v.obtSpeed"), lat: telemetry.number("v.lat"), lon: telemetry.number("v.long"),
    pitch: telemetry.number("n.pitch"), heading: telemetry.number("n.heading"), mass: telemetry.number("v.mass"),
    rho: telemetry.number("v.atmosphericDensity"), q: telemetry.number("v.dynamicPressurekPa"), mach: telemetry.number("v.mach"),
    gee: telemetry.number("v.geeForce"), terrain: telemetry.number("v.terrainHeight"),
    thrust: telemetry.number("kfdp.engine.thrust"),
    drag: telemetry.number("kfdp.aero.drag"), aoa: telemetry.number("kfdp.aero.aoa"),
    lift: telemetry.number("kfdp.aero.lift"), heatSkin: telemetry.number("kfdp.heat.skin"), heatCore: telemetry.number("kfdp.heat.core"),
    fx: telemetry.number("kfdp.fx.scalar"), fxState: telemetry.number("kfdp.fx.state"),
    ap: undefined, pe: undefined, tAp: telemetry.number("o.timeToAp"),
    ecc: telemetry.number("o.eccentricity"), inc: telemetry.number("o.inclination"),
    dvLeft: telemetry.number("dv.totalDVActual"), dvStage: inputs.stage.dv, stage: inputs.stage.number,
    x: undefined, cue: "idle",
  };
  // f.throttle sits behind the antenna gate: without an antenna it sends the p.paused number.
  now.throttle = telemetry.read("p.paused") === 0 ? telemetry.number("f.throttle") : undefined;
  // On the ground the game still reports an orbit, with its Ap at the pad.
  if (!grounded) {
    const ap = telemetry.number("o.ApA");
    const pe = telemetry.number("o.PeA");
    now.ap = ap === undefined ? undefined : ap / 1000;
    now.pe = pe === undefined ? undefined : pe / 1000;
  }
  // Without the plugin there is no thrust reading. Then the throttle is the best guess there is.
  now.running = now.thrust !== undefined ? now.thrust > THRUST_RUNNING_KN : now.throttle > 0;

  // Path angle against the ground. asin, clamped: 1.0000001 gives NaN.
  if (now.speed > MOVING_MS && now.vertical !== undefined) {
    now.fpa = Math.asin(clamp(now.vertical / now.speed, -1, 1)) / DEG;
  }
  return now;
}

/** Sideways speed against the stars, m/s: the spin of the body counts toward staying up. */
function speedAround(now) {
  return Math.sqrt(Math.max(0, now.orbital * now.orbital - now.vertical * now.vertical));
}

/** Another vessel, another body, or a step back in game time (a revert, a quickload): what was being followed is over. */
function forgetOnChange(now) {
  const other = last.vessel !== undefined && last.vessel !== now.id;
  const back = last.ut !== undefined && now.ut < last.ut - 1;
  if (!other && !back) return;
  closeFlight("left", null);
  flight = null;
  recent = [];
  nose = [];
  groundSpot = null;
  last = { grounded: undefined, vessel: undefined, ut: undefined };
}

/**
 * Adds the newest update to the last few s, for the slopes.
 * @returns {boolean} false when game time did not move: a refresh without a new update adds nothing
 */
function keepRecent(now) {
  if (last.ut !== undefined && !(now.ut > last.ut)) return false;
  recent.push({ ut: now.ut, fpa: now.fpa, speed: now.speed, orbital: now.orbital, ap: now.ap });
  recent = recent.filter((row) => row.ut >= now.ut - SLOPE_S);
  if (now.pitch !== undefined && now.fpa !== undefined) nose.push({ ut: now.ut, off: now.pitch - now.fpa });
  nose = nose.filter((row) => row.ut >= now.ut - NOSE_S);
  return true;
}

/**
 * The body at the vessel's place, and the target orbit there. km, with radiusM in m, gravity in m/s2 and vCirc in m/s.
 * @returns {object} ready = air and size of the body are known. Without that, target is null and the numbers are undefined.
 */
function bodyNumbers(now, facts, inputs) {
  const air = now.air;
  const top = air === undefined ? undefined : inputs.atmo / 1000;
  const peakKm = (G.BODIES[now.body]?.peak ?? facts.peak ?? 0) / 1000;
  const ready = air !== undefined && facts.radius !== undefined;
  const soiKm = inputs.soi === undefined ? undefined : inputs.soi / 1000;
  const target = ready ? targetFor(now.body, top, peakKm, soiKm, facts.radius) : null;
  const radiusM = ready ? (facts.radius + now.alt) * 1000 : undefined;
  const gravity = ready ? facts.gm / (radiusM * radiusM) : undefined;
  // The speed of a circular orbit at the target.
  const vCirc = ready ? Math.sqrt(facts.gm / ((facts.radius + target.km) * 1000)) : undefined;
  // In orbit: round the body without touching the air or the highest peak.
  const floor = air ? top : peakKm;
  const inOrbit = !now.grounded && now.pe !== undefined && now.ecc < 1 && ready && now.pe >= floor;
  return { facts, air, top, peakKm, ready, target, radiusM, gravity, vCirc, inOrbit };
}

/** Where the vessel left the ground, as the plugin has it: it knows the place across a reload. null without the plugin. */
function pluginSpot() {
  const lat = telemetry.number("kfdp.launch.lat");
  const lon = telemetry.number("kfdp.launch.lon");
  const alt = telemetry.number("kfdp.launch.alt");
  if (lat === undefined || lon === undefined || alt === undefined) return null;
  return { lat, lon, alt: alt / 1000, from: "plugin" };
}

/** True while a flight is being followed: lifted off, and neither in orbit nor back on the ground yet. */
function isFollowing() {
  return flight !== null && flight.closed === undefined;
}

/**
 * Ends a flight that is back on the ground, and starts one at liftoff or when the page walks in on a climb.
 * Sets the flight's own clock (now.t) and the downrange (now.x).
 * @returns {number} altitude of the liftoff site, km
 */
function followFlight(now, here) {
  const fromPlugin = pluginSpot();
  const placed = now.lat !== undefined && now.lon !== undefined;
  // Without the plugin the page counts from where it saw the vessel on the ground itself.
  if (now.grounded && placed) groundSpot = { lat: now.lat, lon: now.lon, alt: now.alt, from: "page" };
  // Seen in the air only, and no plugin: count from here, and take the ground under the vessel for the site.
  const hereSpot = { lat: now.lat, lon: now.lon, alt: here.air === false ? Math.max(now.terrain ?? 0, 0) / 1000 : 0, from: "page" };

  if (now.grounded) {
    // Back on the ground, or still on it. A flight that was going is over, and the next liftoff starts clean.
    if (flight !== null) {
      closeFlight("ground", now);
      flight = null;
    }
  } else if (flight === null && placed) {
    if (last.grounded === true) {
      flight = startFlight(now, true, fromPlugin ?? groundSpot ?? hereSpot);
    } else if (last.grounded === undefined && !here.inOrbit && now.vertical > 0 && here.ready && now.alt < here.target.km) {
      // The page walked in on a flight. Going up and below the target: taken for an ascent.
      // FIXME: the plugin's liftoff point outlives a change of body, so a flyby that climbs below the target gets the old one.
      flight = startFlight(now, false, fromPlugin ?? hereSpot);
    }
  }
  // "Not on the ground" only counts once the body is known. Until then the first look at a flying vessel is still to come.
  last = { grounded: now.grounded || here.ready ? now.grounded : last.grounded, vessel: now.id, ut: now.ut };
  // The flight's own clock: s since liftoff, or since the page walked in. Not v.missionTime: a lander leaving
  // the Mun is days into its mission.
  if (flight !== null) now.t = now.ut - flight.startUt;

  // Downrange: over the ground from the liftoff point. Without a flight there is none.
  if (now.grounded) now.x = 0;
  else if (here.ready && flight !== null && placed) {
    now.x = overGround(here.facts.radius, flight.origin.lat, flight.origin.lon, now.lat, now.lon);
  }
  if (flight !== null) return flight.origin.alt;
  return now.grounded ? now.alt : (fromPlugin ?? hereSpot).alt;
}

/**
 * Where the vessel is against the reference path, the pitch to fly, and the turn rates: now, best, and by gravity alone.
 * @param {object|null} ref  the reference path, null for a body without a rule
 * @returns {object} at, pitchBest, turnNow, turnBest, natural, hold: each undefined when it cannot be said
 */
function guideFor(now, here, ref, rule, following) {
  const guide = {
    at: undefined, pitchBest: undefined, turnNow: undefined, turnBest: undefined, natural: undefined, ratio: undefined,
    hold: undefined,
  };
  if (ref !== null && following && now.x !== undefined) {
    guide.at = G.project(ref, now.x, now.alt);
    guide.pitchBest = G.bestPitch(guide.at, rule);
  }
  // Turn rate: how fast the path angle changes. And what gravity alone would do to it.
  const moving = now.fpa !== undefined && now.speed > 2 * MOVING_MS;
  if (moving && following) guide.turnNow = slope("fpa");
  if (moving && here.ready && now.orbital !== undefined) {
    const around = speedAround(now);
    guide.natural = G.naturalTurn(here.gravity, here.radiusM, now.speed, around, now.fpa);
    // For the white line ahead: the nose held where it points, m/s2 of engine push, and what the spin of the body adds sideways.
    // Pitch only: a nose swung sideways is not seen.
    if (following && nose.length > 0 && now.thrust !== undefined && now.mass > 0 && now.sideways !== undefined) {
      const off = nose.reduce((sum, row) => sum + row.off, 0) / nose.length;
      guide.hold = { nose: now.fpa + off, push: now.thrust / now.mass, spin: around - now.sideways, gravity: here.gravity, radiusM: here.radiusM };
    }
  }
  if (guide.at !== undefined && moving) {
    const follow = guide.at.rising ? 0 : G.turnPerKm(ref, guide.at) * now.speed / 1000 + (guide.pitchBest - now.fpa) / SETTLE_S;
    guide.turnBest = clamp(follow, -5, 5);
  }
  return guide;
}

/** The cue: which rows the box shows and which word. pad, rise, climb, off, coast, orbit or idle. */
function cueFor(now, here, guide, following) {
  if (now.grounded) return "pad";
  if (here.inOrbit) return "orbit";
  if (!following) return "idle";
  if (now.running) return guide.at?.rising ? "rise" : "climb";
  const apThere = here.target !== null && now.ap !== undefined && now.ap >= here.target.km - AP_SLACK_KM;
  return apThere ? "coast" : "off";
}

/**
 * CUT ENGINE: none, soon or now. Near the end of the burn the Ap runs away, 2 to 3 km a second,
 * so the warning goes by time, not by km.
 */
function cutWord(now, target, burning) {
  if (!burning || flight === null || flight.coasted || target === null || now.ap === undefined) return "none";
  const left = target.km - now.ap;
  const rise = slope("ap");
  const away = rise > 0 ? left / rise : Infinity;
  if (left <= 0 || away <= CUT_NOW_S) return "now";
  return away <= (flight.cutOn ? CUT_KEEP_S : CUT_SOON_S) ? "soon" : "none";
}

/** Where the pointer of the tape stands while the engine burns: 1 is where it should be. undefined = no pointer. */
function speedRatio(now, here, burning) {
  if (!burning) return undefined;
  if (here.air === true) {
    // V / V opt = sqrt(drag / pull of gravity along the path). At V opt the two are the same size,
    // faster than that and the air eats more than gravity does. kN over kN: mass in t times m/s2.
    const pull = now.mass !== undefined && now.fpa > 0 ? now.mass * here.gravity * Math.sin(now.fpa * DEG) : undefined;
    return pull > 0 && now.drag !== undefined ? Math.min(9.99, Math.sqrt(Math.max(now.drag, 0) / pull)) : undefined;
  }
  if (here.air === false && now.orbital !== undefined && now.vertical !== undefined) {
    // Against the stars, so the pointer lands on 1 exactly when the orbit is round.
    // v.surfaceSpeed is against the ground: on the Mun that is 9 m/s less.
    return speedAround(now) / here.vCirc;
  }
  return undefined;
}

/**
 * The air tape: the word beside it, and where the flame mark sits on it.
 * @returns {{speedState: string, flame: number|undefined}} none, low, band, fast or flames. flame undefined = no mark
 */
function airTape(now, ratio, air) {
  if (ratio === undefined || air !== true) return { speedState: "none", flame: undefined };
  // V / V opt against the band of the tape: 0.8 to 1.0 is where it should sit.
  const speedState = ratio > 1 ? "fast" : ratio >= 0.8 ? "band" : "low";
  if (!(now.mach > 0.3 && now.speed > 0 && now.rho > 0)) return { speedState, flame: undefined };

  // The flame ceiling: the speed at which the game starts to draw flames here, as a place on the same tape.
  // Speed of sound = speed / Mach: Telemachus has no key for it.
  const ceiling = Math.max(FLAME_MACH * now.speed / now.mach, FLAME_MS * (now.rho / FLAME_RHO) ** (-1 / FLAME_POWER));
  // The mark, where the pointer would stand at that speed. Off the end of the tape: no mark.
  const at = ratio * ceiling / now.speed;
  return {
    // Over it: the word says so, whatever else the tape would have said. Flames beat TOO FAST: both mean ease off.
    speedState: now.speed > ceiling ? "flames" : speedState,
    flame: at <= TAPE_TOP ? at : undefined,
  };
}

/**
 * Height over the ground under the vessel as text: m up to 9999 and km from there, six digits do not fit.
 * @param {number} altM  altitude over sea level, m
 */
function clearance(now, air, altM) {
  if (now.terrain === undefined) return { text: undefined, unit: "m" };
  // With air the sea counts as ground: the terrain key reads the sea floor there.
  const clear = altM - Math.max(now.terrain, air === false ? -Infinity : 0);
  if (clear < 9999.5) return { text: String(Math.round(clear)), unit: "m" };
  return { text: (clear / 1000).toFixed(clear < 999950 ? 1 : 0), unit: "km" };
}

/**
 * Works out everything the ASCENT window shows from the newest update.
 * @param {object} inputs  from computed.js: atmo m, soi m, bodyIndex, orbit (its own orbit object), circ m/s,
 *                         stage { number, dv, thrust, isp, twr }
 * @returns {object|null} one field per kfd.ascent. value. null without a vessel or without data
 */
export function update(inputs) {
  const body = telemetry.read("v.body");
  const situation = telemetry.read("v.situation");
  const altM = telemetry.number("v.altitude");
  const ut = telemetry.number("t.universalTime");
  if (typeof body !== "string" || typeof situation !== "string" || altM === undefined || ut === undefined) {
    askOnce([]);
    askStages(false);
    latest = null;
    return null;
  }

  const facts = bodyFacts(body, inputs.bodyIndex);
  const now = readVessel(inputs, body, situation, altM, ut);
  forgetOnChange(now);
  const fresh = keepRecent(now);
  const dt = fresh && last.ut !== undefined ? ut - last.ut : 0;
  const here = bodyNumbers(now, facts, inputs);
  const site = followFlight(now, here);

  // The reference path and where the vessel is against it.
  followLine(now, inputs, here.gravity);
  const rule = here.ready ? ruleFor(body, here.air, here.target.km) : undefined;
  const ref = here.ready ? referenceFor(body, facts, here.air, site ?? 0, here.target.km, rule) : null;
  const following = isFollowing();
  const guide = guideFor(now, here, ref, rule, following);

  const cue = cueFor(now, here, guide, following);
  now.cue = cue;
  const burning = cue === "rise" || cue === "climb";
  const cut = cutWord(now, here.target, burning);
  if (flight !== null) {
    flight.cutOn = cut !== "none";
    // Done with CUT ENGINE once the first coast began. The burn at Ap must not bring it back.
    if (cue === "coast") flight.coasted = true;
  }
  guide.ratio = speedRatio(now, here, burning);

  // Burn at Ap: how long, and when to light it.
  let burn;
  let burnIn;
  if (cue === "coast") {
    burn = burnTime(inputs.circ, now, inputs.stage);
    if (burn !== undefined && now.tAp !== undefined) burnIn = Math.max(0, now.tAp - burn / 2);
  } else {
    askStages(false);
  }

  if (following && fresh) record(now, guide, here, rule, dt);
  if (following && here.inOrbit) closeFlight("orbit", now);

  const { speedState, flame } = airTape(now, guide.ratio, here.air);
  const clear = clearance(now, here.air, altM);
  latest = {
    track: buildTrack(now, guide, here, { ref, rule, cue, burn, orbit: inputs.orbit }),
    // undefined, not null: to the binder only undefined is "no data".
    target: here.target ?? undefined,
    log: logCount(),
    cue,
    tape: burning ? "live" : cue === "pad" ? "pad" : cue === "off" || cue === "coast" ? "off" : cue,
    speedState,
    flame,
    cut,
    ratio: guide.ratio,
    burnIn,
    burnTime: burn,
    clearText: clear.text,
    clearUnit: clear.unit,
  };
  return latest;
}

/** The sums since liftoff: what the engines gave and where it went, and the time outside the corridor. */
function addSums(f, now, guide, gravity, dt) {
  // A step longer than 5 s is a hole (window closed, time warp): nothing sensible to add.
  if (!(dt > 0 && dt < 5 && now.mass > 0)) return;
  f.flying += dt;
  if (now.running && now.thrust !== undefined) {
    const push = now.thrust / now.mass;
    f.spent += push * dt;
    if (now.fpa !== undefined && gravity !== undefined) f.lostGravity += gravity * Math.sin(now.fpa * DEG) * dt;
    if (now.aoa !== undefined) f.lostSteer += push * (1 - Math.cos(now.aoa * DEG)) * dt;
  }
  if (now.drag !== undefined) f.lostDrag += now.drag / now.mass * dt;
  if (guide.at !== undefined && now.running) {
    if (Math.abs(guide.at.bands) > 3) f.outside += dt;
    f.offsetSum += Math.abs(guide.at.bands);
    f.offsetCount += 1;
  }
}

function keepHighest(f, now, air) {
  f.maxAlt = Math.max(f.maxAlt ?? -Infinity, now.alt * 1000);
  // No air, no Q worth a mark.
  if (air === true && now.q !== undefined && (f.maxQ === null || now.q > f.maxQ.q)) {
    f.maxQ = { q: now.q, t: now.t, alt: now.alt };
  }
  if (now.gee !== undefined) f.maxG = Math.max(f.maxG, now.gee);
  if (now.heatSkin !== undefined) f.maxSkin = Math.max(f.maxSkin ?? 0, now.heatSkin);
  if (now.heatCore !== undefined) f.maxCore = Math.max(f.maxCore ?? 0, now.heatCore);
  if (now.fx !== undefined) f.maxFx = Math.max(f.maxFx ?? 0, now.fx);
}

/** What happened in this update that is worth a word in the log. */
function eventsOf(f, now, here) {
  const events = [];
  if (f.rows.length === 0) events.push(f.complete ? "liftoff" : "page loaded");
  if (f.stage !== undefined && now.stage !== undefined && now.stage < f.stage) events.push("staging");
  if (now.stage !== undefined) f.stage = now.stage;
  if (f.wasRunning === true && !now.running) events.push("engine off");
  if (f.wasRunning === false && now.running) events.push("engine on");
  f.wasRunning = now.running;
  if (!f.sawAp && now.ap !== undefined && here.target !== null && now.ap >= here.target.km) {
    f.sawAp = true;
    events.push("ap at target");
  }
  if (!f.sawSpace && here.air === true && now.alt >= here.top) {
    f.sawSpace = true;
    events.push("out of the air");
  }
  return events;
}

/** One more point of the flown line, of the ground under it and of the pitch graph. */
function addPoint(f, now, second, air) {
  // Counted from the last point, not from the last row: the first rows after a hole can come without a downrange.
  if (f.lastPoint >= 0 && second - f.lastPoint > GAP_S) {
    f.path.push(null);
    // An empty sample breaks the line of the pitch graph at the same place.
    f.series.t.push(now.t);
    f.series.pitch.push(undefined);
  }
  f.lastPoint = second;
  f.path.push({ x: now.x, h: now.alt, t: now.t });
  if (air === false && now.terrain !== undefined) f.terrain.push({ x: now.x, h: now.terrain / 1000 });
  f.series.t.push(now.t);
  f.series.pitch.push(now.fpa !== undefined && now.pitch !== undefined ? now.pitch - now.fpa : undefined);
}

/** Adds the newest update to the flight: sums, the flown line, the log. */
function record(now, guide, here, rule, dt) {
  const f = flight;
  f.rule = rule ?? f.rule;
  f.target = here.target?.km ?? f.target;
  f.lastSample = now;
  addSums(f, now, guide, here.gravity, dt);
  keepHighest(f, now, here.air);
  const events = eventsOf(f, now, here);
  f.events.push(...events);

  // One point and one log row per s of flight. More would only make the file fat.
  const second = Math.floor(now.t);
  // A hole in the samples: the window was closed, or the link was gone. The sums skipped it, so the log says so.
  if (f.lastSecond >= 0 && second - f.lastSecond > GAP_S) {
    f.gaps += 1;
    events.push("gap");
  }
  if (second === f.lastSecond && events.length === 0) return;
  if (second !== f.lastSecond && now.x !== undefined) addPoint(f, now, second, here.air);
  f.rows.push(logRow(now, guide, events.join(" ") || undefined));
  f.lastSecond = second;
}

/**
 * The line ahead of the vessel, for a graph of one width: where the nose held as it is leads.
 * @param {number} length  km of path to draw
 * @returns {object[]|null} null = no line
 */
function lineAhead(now, guide, radius, length) {
  const hold = guide.hold;
  if (hold === undefined) return null;
  const start = { x: now.x, h: now.alt, angle: now.fpa, speed: now.speed, accel: slope("speed") ?? 0 };
  // Gravity bends the path, the engine pulls it toward the nose.
  // The measured turn rate is not held: it is a slope of a slope, and every twitch would swing the line.
  return G.lineAhead(start, (s) => {
    const speed = Math.max(s.speed, 1);
    const around = speed * Math.cos(s.angle * DEG) + hold.spin;
    return G.naturalTurn(hold.gravity, hold.radiusM, speed, around, s.angle) +
      hold.push * Math.sin((hold.nose - s.angle) * DEG) / speed / DEG;
  }, length, radius);
}

/** True when a line ends inside a frame. An arrowhead at the edge steps the frame out, before the vessel itself gets near it. */
function tipInside(line, frame) {
  if (line === null || line.length < 2) return true;
  const tip = line[line.length - 1];
  return tip.x < frame.width && tip.h < frame.top;
}

/**
 * The frame of the main graph: the smallest that holds the vessel, its coast and the line ahead, and never smaller
 * than the flight already had.
 * @param {object|null} arc  the coast to Ap, from coastToAp
 * @param {(frame: object) => object[]|null} lineIn  the line ahead as drawn in a frame: its length goes with the width
 * @returns {{frame: object, ahead: object[]|null}}
 */
function fitFrame(now, here, ref, arc, following, lineIn) {
  const { air, top, target, facts } = here;
  const table = framesFor(now.body, air, top, facts.radius);
  const holder = flight ?? { frame: 0, reach: 0, wide: 0 };
  // How high the graph reaches before anything has flown: a quarter over the target. Without air the burn ends low whatever
  // the target is, so there the graph fits the burn, and the coast gets its room when it starts.
  const aim = air || ref === null ? target.km : Math.min(target.km, REACH_OVER_CUT * ref.joinAlt);
  const seen = following || flight === null ? now.alt / STEP_AT : 0;
  holder.reach = Math.max(holder.reach, 1.25 * aim, seen, arc === null ? 0 : arc.ap.h / STEP_AT_AP);
  // Downrange the fitted frame has to show: the vessel, and in the coast the Ap with the burn round it. Nothing past that:
  // from there on the ORBIT window is the one to watch.
  const shipX = flight === null ? 0 : (now.x ?? 0);
  // A flight that is over stops asking: the vessel flies on round the planet, the graph does not.
  if (following) holder.wide = Math.max(holder.wide, shipX / STEP_AT, arc === null ? 0 : (arc.ap.x + arc.half) / STEP_AT_AP);

  if (now.grounded) {
    holder.frame = 0;
    holder.wide = 0;
    return { frame: G.frameAt(table, 0, 1.25 * aim), ahead: null };
  }

  // Without a flight there is no downrange. Then only the height has to fit.
  const alt = following || flight === null ? now.alt : 0;
  // Only a top out of the table can be too low for the Ap. Any other is worked out from it, and a wider frame is no higher.
  const holdsAp = (frame) => arc === null || (arc.ap.x <= STEP_AT_AP * frame.width &&
    (table.tops[frame.index] === undefined || arc.ap.h <= STEP_AT_AP_UP * frame.top));
  const fits = (frame, line) => shipX <= STEP_AT * frame.width && alt <= STEP_AT * frame.top &&
    holdsAp(frame) && tipInside(line, frame);
  let frame = G.frameAt(table, holder.frame, holder.reach, holder.wide);
  let ahead = lineIn(frame);
  while (!fits(frame, ahead) && !frame.last) {
    holder.frame += 1;
    frame = G.frameAt(table, holder.frame, holder.reach, holder.wide);
    ahead = lineIn(frame);
  }
  return { frame, ahead };
}

/**
 * The numbers the three pictures of the window draw from. A new object every time: they move every time.
 * @param {object} more  ref, rule, cue, burn (s, the burn at Ap) and orbit (computed.js's orbit object, or null)
 */
function buildTrack(now, guide, here, more) {
  const { air, top, target, facts } = here;
  const { ref, cue } = more;
  if (air === undefined || target === null || facts.radius === undefined) return undefined;
  const following = isFollowing();
  const coasting = cue === "coast" && more.orbit !== null && typeof more.orbit === "object";
  const arc = coasting && following && now.x !== undefined ? coastToAp(now, facts, more.orbit, more.burn) : null;

  // The line ahead: only while the engine pushes and the vessel is past the straight-up part.
  const steering = cue === "climb" && now.x !== undefined && now.fpa !== undefined && now.speed > 2 * MOVING_MS;
  const lineIn = (frame) => (steering ? lineAhead(now, guide, facts.radius, AHEAD_SHARE * frame.width) : null);
  const { frame, ahead } = fitFrame(now, here, ref, arc, following, lineIn);

  const bands = ref === null ? null : bandsFor(frame.width);
  const track = {
    air, body: now.body, frame,
    // refKey changes when the corridor has to be drawn again. It moves with the target, the body, the site and the frame.
    refKey: ref === null ? "" : reference.bandsFor,
    ref, bands,
    target: target.km,
    atmo: air ? top : null,
    peak: air ? null : here.peakKm,
    path: flight === null ? [] : flight.path,
    terrain: flight === null || air ? [] : flight.terrain,
    ship: null, alt: now.alt, rho: now.rho, ground: now.terrain === undefined ? undefined : now.terrain / 1000,
    curve: facts.curve, curveTop: facts.top, curveStep: facts.step,
    ahead, coast: arc,
    graphs: null,
  };

  // The vessel's mark. A flight that is over keeps it where it was last followed.
  if (now.grounded) track.ship = { x: 0, h: now.alt };
  else if (following && now.x !== undefined) track.ship = { x: now.x, h: now.alt };
  else if (flight !== null && flight.frozen !== null) track.ship = flight.frozen;
  if (following && track.ship !== null) flight.frozen = track.ship;

  track.graphs = buildPitchGraph(now, air, more.rule, following);
  return track;
}

/** The pitch graph: degrees the nose is above prograde over the flight, and where now is. */
function buildPitchGraph(now, air, rule, following) {
  // No flight yet: an empty graph with its scale, as on the pad.
  const f = flight ?? { series: { t: [], pitch: [] }, span: SPAN_S };
  const s = f.series;
  const tNow = following ? now.t : (s.t[s.t.length - 1] ?? 0);
  while (tNow > 0.9 * f.span) f.span *= 2;
  const pitchOff = now.fpa !== undefined && now.pitch !== undefined ? now.pitch - now.fpa : undefined;
  // Without air the cue itself asks for more, up to the steering limit, and the scale of the air would sit pinned at its end.
  const end = air ? PITCH_END_AIR : Math.max(10, rule?.limit ?? 10);
  return {
    span: f.span, now: tNow, air,
    pitch: {
      points: s.t.map((t, i) => [t, s.pitch[i]]),
      // Ahead: the zero line. On prograde is where the nose belongs, give or take the bar.
      ahead: following ? [[tNow, 0], [f.span, 0]] : [],
      value: following ? pitchOff : s.pitch[s.pitch.length - 1],
      min: -end, max: end,
    },
  };
}

/** The coast from the vessel to its Ap, over the ground, and how much of it the burn takes up. */
function coastToAp(now, facts, orbit, burn) {
  const { ecc, nu, peR, n } = orbit;
  // Only on the way up, on an ellipse the game has a period for.
  if (!(ecc > 0 && ecc < 1) || nu === undefined || n === undefined || !(nu < Math.PI)) return null;
  const semiLatus = peR * (1 + ecc);
  // Over the ground the vessel is slower than against the stars: the ground runs along under it.
  // The share between the two speeds right now turns angle round the body into km of ground.
  const around = speedAround(now);
  const share = around > 0 && now.sideways !== undefined ? now.sideways / around : 1;
  const points = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const at = nu + (Math.PI - nu) * i / steps;
    points.push({ x: now.x + facts.radius * (at - nu) * share, h: semiLatus / (1 + ecc * Math.cos(at)) / 1000 - facts.radius });
  }
  const ap = points[points.length - 1];
  // Half the burn before Ap, half after. At Ap the vessel covers h / r2 rad per s: Kepler's second law.
  let half = 0;
  if (burn !== undefined) {
    const apR = semiLatus / (1 - ecc);
    const rate = Math.sqrt((n * n * (peR / (1 - ecc)) ** 3) * semiLatus) / (apR * apR);
    half = facts.radius * rate * (burn / 2) * share;
  }
  return { points, ap, half };
}

/** What the click handlers need: is there a target to set, and what are its presets. */
export function current() {
  return latest;
}
