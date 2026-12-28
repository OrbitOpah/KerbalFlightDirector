// The model of the ENTRY window: reads the plugin's pack kfdp.entry and its table, flies the entry ahead with fall.js, and
// works out the line through the air, the entry angles the vessel holds between, the burn to them, the numbers beside the
// picture and what each control can do now. No drawing: slice.js draws from what update() hands out.

import * as telemetry from "./telemetry.js";
import { BODY_KEY, DV_READY_KEY, GROUNDED, IDLE, SAS_HOLD_MS, UT_KEY } from "./constants.js";
import { DEG, clamp, cross, dot, size } from "./maths.js";
import { entryChutes, entryHeats, entryTable } from "./packs.js";
import { burnFor, entryOf, fall, lapAfter, seekBand, startAt, turnedBy } from "./fall.js";

// The numbers of the pack kfdp.entry (packs.js) that the window reads. What each one means: the comment at ReadEntry in
// plugin/KfdFlight.Entry.cs.
const FIELDS = [
  "tableId", "radius", "climb", "along", "spinUp", "spinAlong", "spinAcross", "mass", "drogue", "drogueSafe", "main",
  "mainSafe", "since", "entrySpeed", "entryAngle", "siteUp", "siteAlong", "siteAcross", "seps", "judged", "judgedMass",
  "leadEngine",
];
const PARTS_KEY = "kfdp.entry.parts";
const SITE_KEY = "kfdp.entry.site";
const LEAD_KEY = "kfdp.entry.lead";
const CHUTES_KEY = "kfdp.entry.chuteLimits";
// The plugin's table: what a fall through the air does to the vessel. A key of its own, asked for once per number at its
// head and dropped again: it is several thousand characters, and it changes only when the vessel or the body does.
const TABLE_KEY = "kfdp.entry.table";
const SITUATION_KEY = "v.situation";
// The delta-v of the whole vessel, m/s. It reads 0 until dv.ready is true.
const TOTAL_KEY = "dv.totalDVActual";
// The plugin's action: kfdp.entry.chutes[arm], [disarm] or [deploy].
const CHUTES_ACTION = "kfdp.entry.chutes";
// And kfdp.entry.judge[0], [1] or [2]: the next table is made for the vessel as it is, or as after that many of the
// separations still to come.
const JUDGE_ACTION = "kfdp.entry.judge";

/**
 * Every key the window reads at every update. computed.js subscribes to them while the window is shown. The game's clock
 * is new in every update, so the window is worked out at every one and the search for the band goes on.
 */
export const KEYS = [
  ...FIELDS.map((field) => `kfdp.entry.${field}`), PARTS_KEY, SITE_KEY, LEAD_KEY, CHUTES_KEY, BODY_KEY, SITUATION_KEY,
  DV_READY_KEY, TOTAL_KEY, UT_KEY,
];

// How a kind of chute stands, as the pack numbers it: none left to open, stowed, armed, open.
const CHUTE = { none: 0, stowed: 1, armed: 2, open: 3 };
// The game's verdict on a chute that is stowed or armed, by its number in the pack.
const VERDICTS = ["safe", "risky", "unsafe"];
// The kinds of chute in the order the pack gives their limits in, each with the name of its mark on the path.
const CHUTE_KINDS = ["drogue", "main"];
// The keys of "Vessel judged" by their data-reentry mark, each at the number the plugin's action takes for it.
const JUDGE_KEYS = ["now", "sep1", "sep2"];
// A key that was clicked stays lit this long, ms, while the plugin measures the table for it: 1.2 s when seen in the game.
const JUDGE_HOLD_MS = 5000;
// The name of the part that leads the fall ends after this many characters: under 100 t the line is then no wider than
// the burn box under it. A part with an engine in it is named by this word.
const LEAD_CHARS = 15;
const LEAD_ENGINE = "Engine";
// The plugin puts a space where a name has a quote or a mark the pack splits on, so an engine's name has two in a row.
const SPACES = / +/g;

// A vessel that falls straight down has no speed round the body. It gets this much, m/s, so that its path has a plane.
const ALONG_LEAST_MS = 1;
// In the air and never seen coming in: the vessel counts as falling from this sink, m/s. Under it, it is on the way up.
const FALL_FROM_MS = 1;
// While the vessel coasts above the air, its entry is flown again when its line changed, and at the least after this
// many updates: the parts cool and warm meanwhile.
const REFLY_UPDATES = 20;
// The search for the band flies this many entries per update. A whole search is about 40.
const BAND_FALLS = 3;
// A band made for the same table still stands while its entry speed and mass are within these shares of the present ones.
const BAND_SPEED_SHARE = 0.005;
const BAND_MASS_SHARE = 0.02;
// The steepest angle there is, degrees.
const STRAIGHT_DOWN = 90;
// The steep end of the band asks for room on the rim only up to this angle, degrees. A band that reaches further fills
// the rim to its end: a rim that held all of it would crowd the shallow angles, where the vessel comes in.
const RIM_HOLDS_STEEP_TO = 18;
// A band that reaches this steep, degrees, runs to straight down: fall.js tries nothing steeper.
const DOWN_FROM = 88.9;
// The shallowest angle that lands is marked on the rim when it lies this far inside the band, degrees.
const LANDS_INSIDE = 0.1;
// The part named as the worst stays until another one is hotter against its limit by this share.
const WORST_KEEPS = 0.03;
// The target on the ground is "off to the side" from this far across the path, m. Its name is cut to this many characters.
const ASIDE_FROM_M = 10000;
const SITE_NAME_CHARS = 24;
// The trail of the flown path takes a point when the vessel has come this far, m along the ground or down.
const TRAIL_STEP_M = 500;
const TRAIL_MOST = 2000;
// An update that takes the vessel further round the body than this, rad, starts the trail anew: a time warp, another flight.
const TRAIL_JUMP = 0.5;
// And so does a height that is off what the climb makes of it by more than this many m and this share of the way flown.
const TRAIL_OFF_M = 1000;
const TRAIL_OFF_SHARE = 0.25;
// The line before the entry and the line after a pass are drawn over this much of the way round the body, rad, in
// steps of the second number, and no higher than this many times the height of the air.
const CONIC_SPAN = 1.6;
const CONIC_STEP = 0.01;
const CONIC_HIGH = 4;
// The speed at the entry is written to this many m/s.
const SPEED_STEP_MS = 10;
// From this delta-v up, m/s, the number is written in thousands with a k: five characters hold "12.3k".
const DV_SHORT_FROM = 10000;

// The table as last read: null = none. And whether its key is asked for.
let craft = null;
let asking = false;
// The parts as last read with a table: { id: the table's number, heats }. null = none.
let partsKept = null;
// The vessel the table as last read is for: { id: the table's number, sep, mass, lead, engine }. null = none read.
let judgedKept = null;
// The key of "Vessel judged" the last click asked for, lit until the plugin's table for it stands: { sep, until }.
// null = none.
let picked = null;
// The switch AEROBRAKE.
let brake = false;
// The search for the band that runs or ran last: what it is made for (as band has it), the falls of seekBand() and
// whether they are done. null = none started.
let seek = null;
// What the last finished search found: { speed, mass, table, body, parts, sep, brake, lands, holds }. null = none.
let band = null;
// The last entry flown from above the air: { key, at, flown }. key: the line it was flown for. at: the update it was flown at.
let coasted = null;
// The hottest each part's skin was seen since the vessel was last above the air, K, by the part's id.
const seen = new Map();
// The id of the part named as the worst, or null.
let worstId = null;
// Where the vessel was seen: [rad round the body, height in m]. The angle is counted on from update to update.
let trail = [];
// Where it is by that count, and where it was at the update before: null = not seen. The body, the game time and the
// vessel's rate round the body in rad/s and its climb in m/s that the count stands at.
let seenAt = null;
let seenBefore = null;
let trailBody;
let trailUt;
let trailRate = 0;
let trailClimb = 0;
// Where the line met the air at the update before, rad in the count of the trail. null = it met none.
let metAt = null;
// The chutes as the last click wants them, shown until the game had time to answer: { armed, until }. null = none.
let held = null;
let updates = 0;
// What the last update handed out, and what the clicks need to know of it.
let last = null;
let latest = { air: false, canOpen: false, armed: false, seps: 0, lit: 0 };

function ask(on) {
  if (on === asking) return;
  asking = on;
  if (on) telemetry.want([TABLE_KEY]);
  else telemetry.drop([TABLE_KEY]);
}

/**
 * The table with the number the pack names. Asks the plugin for it when it is not the one read last.
 * @param {number|undefined} sep  the vessel the pack says that table is for: over 0 = as after a separation
 * @returns {object|null} null while there is none to go by
 */
function tableFor(id, sep) {
  // The plugin has none: the one read before is another vessel's or another body's, and its number may come again.
  if (id === undefined) craft = null;
  else if (craft?.id !== id) {
    const text = telemetry.read(TABLE_KEY);
    const read = typeof text === "string" ? entryTable(text) : undefined;
    if (read?.id === id) {
      craft = read;
      // What is kept per part belongs to the parts the vessel has now. A table for the vessel as after a separation
      // leaves out parts it still has, so nothing is sorted out by it.
      const aboard = new Set(craft.parts.map((part) => part.id));
      for (const part of sep > 0 ? [] : [...seen.keys()]) {
        if (!aboard.has(part)) seen.delete(part);
      }
    }
  }
  ask(id !== undefined && craft?.id !== id);
  // While a new table is on its way, the one before is handed out: heatsFor() knows what to do with it.
  return id === undefined ? null : craft;
}

/** The parts of the table as they are now. null when the pack's list is not the table's: one of the two is on its way. */
function heatsNow(table) {
  const text = telemetry.read(PARTS_KEY);
  const heats = typeof text === "string" ? entryHeats(text) : [];
  if (heats.length !== table.parts.length) return null;
  // A part that is gone stays in the table until the next one. It falls along as cold as space, and is never the worst.
  return heats.map((heat) => heat ?? { skin: table.physics.space, core: table.physics.space, ablator: 0, gone: true });
}

/**
 * The parts as they are now. A new table takes an update or two to come: the one before serves meanwhile, with the parts
 * as they were last read, so the picture does not stand still.
 * @returns {object[]|null} null: nothing to go by
 */
function heatsFor(pack, table) {
  if (table === null) return null;
  const heats = table.id === pack.tableId ? heatsNow(table) : null;
  if (heats !== null) partsKept = { id: table.id, heats };
  return heats ?? (partsKept?.id === table.id ? partsKept.heats : null);
}

/**
 * The vessel the table is for: as it is, or as after a separation still to come. The pack names the vessel of a new
 * table an update or two before the table is read: what was read with the table in hand serves meanwhile.
 * @returns {{sep: number, mass: number, lead: string, engine: boolean}|null} sep: 0 = as it is, 1 or 2 = as after
 *   that many separations. mass in t. lead: the name of the part that leads its fall. engine: that part has an engine
 *   in it. null: nothing to go by
 */
function judgedFor(pack, table) {
  if (table === null) return null;
  if (table.id === pack.tableId) {
    const lead = telemetry.read(LEAD_KEY);
    judgedKept = {
      id: table.id, sep: pack.judged ?? 0, mass: pack.judgedMass, lead: typeof lead === "string" ? lead : "",
      engine: pack.leadEngine === 1,
    };
  }
  if (judgedKept?.id !== table.id) return null;
  const { sep, lead, engine } = judgedKept;
  // The mass of the vessel as it is changes with every burn: the pack has it at every update.
  const mass = sep > 0 ? judgedKept.mass : pack.mass;
  return mass === undefined ? null : { sep, mass, lead, engine };
}

/**
 * Where the vessel is, how it moves and what it is doing.
 * @param {number} mass  t, of the vessel that is judged
 * @returns {object} at, vel, spin, mass, heats as fall() takes them. height in m. state: ground, up, entry, coast or
 *   orbit. entry: where it meets the top of the air, or the ground of a body without air, from entryOf(), undefined
 *   when it does not or is in the air already
 */
function vesselOf(pack, table, heats, mass) {
  const at = [pack.radius, 0, 0];
  const vel = [pack.climb, Math.max(pack.along, ALONG_LEAST_MS), 0];
  const vessel = {
    at, vel, heats, mass, spin: [pack.spinUp, pack.spinAlong, pack.spinAcross], height: pack.radius - table.radius,
    entry: undefined,
  };
  if (GROUNDED.includes(telemetry.read(SITUATION_KEY))) vessel.state = "ground";
  else if (table.top > 0 && vessel.height < table.top) {
    vessel.state = pack.since !== undefined || pack.climb < -FALL_FROM_MS ? "entry" : "up";
  } else {
    vessel.entry = entryOf(table.gm, table.radius + table.top, at, vel);
    vessel.state = vessel.entry === undefined ? "orbit" : "coast";
  }
  return vessel;
}

/**
 * The fall ahead of the vessel: from where it is in the air, or from where its line meets the air.
 * @returns {{flown: object, turn: number, wait: number}|null} flown: from fall(), with safeFrom in the order of
 *   CHUTE_KINDS. turn: rad round the body from the vessel to where the fall starts. wait: s until then. null: no air ahead
 */
function flyAhead(table, vessel) {
  if (table.top <= 0) return null;
  // What each kind of chute takes, while one of it is stowed or armed: the fall says where the flow turns safe for it.
  const limits = telemetry.read(CHUTES_KEY);
  const chutes = typeof limits === "string" ? entryChutes(limits) : [];
  if (vessel.state === "entry") {
    const { at, vel, spin, mass, heats } = vessel;
    return { flown: fall(table, { at, vel, spin, mass, heats, chutes }), turn: 0, wait: 0 };
  }
  if (vessel.state !== "coast") return null;

  const { speed, depth, turn, seconds } = vessel.entry;
  const key = `${table.id} ${speed.toFixed(1)} ${depth.toFixed(5)} ${vessel.mass.toFixed(3)} ${limits}`;
  if (coasted === null || coasted.key !== key || updates - coasted.at >= REFLY_UPDATES) {
    const entry = { speed, spin: turnedBy(vessel.spin, turn), mass: vessel.mass, heats: vessel.heats };
    coasted = { key, at: updates, flown: fall(table, { ...startAt(table, entry, depth), chutes }) };
  }
  return { flown: coasted.flown, turn, wait: seconds };
}

/**
 * The entry the band is looked for at: the speed at the top of the air, and the vessel as it is there.
 * @returns {object|undefined} undefined where there is no entry to judge: on the ground, on the way up, without air
 */
function bandEntry(pack, table, vessel) {
  if (table.top <= 0) return undefined;
  const { state, spin, mass, heats } = vessel;
  if (state === "coast") return { speed: vessel.entry.speed, spin: turnedBy(spin, vessel.entry.turn), mass, heats };
  if (state === "orbit") {
    // The speed it would have at the top of the air with the energy it has now: a small burn brings it there.
    const topR = table.radius + table.top;
    const squared = dot(vessel.vel, vessel.vel) + 2 * table.gm * (1 / topR - 1 / pack.radius);
    return squared > 0 ? { speed: Math.sqrt(squared), spin, mass, heats } : undefined;
  }
  if (state !== "entry" || pack.since === undefined) return undefined;
  // As it came in: the skins as cold as the parts under them still are.
  const cold = heats.map((heat) => ({ ...heat, skin: Math.min(heat.skin, heat.core) }));
  return { speed: pack.entrySpeed, spin: turnedBy(spin, -pack.since), mass, heats: cold };
}

/** The widest of the stretches of entry angles a search found, undefined when it found none. */
function widest(bands) {
  let most;
  for (const one of bands) {
    if (most === undefined || one[1] - one[0] > most[1] - most[0]) most = one;
  }
  return most;
}

/**
 * The entry angles the vessel holds at, from a search that is carried on a few falls per update.
 * @param {number} sep  the vessel that is judged: 0 = as it is, 1 or 2 = as after that many separations
 * @returns {object|null} lands in rad under the horizon, undefined when no entry lands, and holds, the widest stretch
 *   of angles seekBand() found as [low, high] in rad, undefined when it holds at none. null: nothing to show yet
 */
function bandNow(pack, table, vessel, sep) {
  const entry = bandEntry(pack, table, vessel);
  if (entry === undefined) return null;
  const fits = (made) => made !== null && made.body === table.body && made.parts === table.parts.length && made.sep === sep &&
    made.brake === brake;
  // In the air the band stays as it was found on the way in.
  if (vessel.state === "entry" && fits(band)) return band;
  // With a chute open the table is that of the open chute, and no entry is judged with it: the band stays as it is.
  if (vessel.state === "entry" && (pack.drogue === CHUTE.open || pack.main === CHUTE.open)) {
    return band !== null && band.body === table.body && band.sep === sep && band.brake === brake ? band : null;
  }

  const near = (made) => fits(made) && made.table === table.id && Math.abs(made.speed / entry.speed - 1) < BAND_SPEED_SHARE &&
    Math.abs(made.mass / entry.mass - 1) < BAND_MASS_SHARE;
  // A search for this vessel that runs is finished first: in a burn the speed moves on faster than a search takes, and
  // one that started anew at every step would never show a band.
  const runs = seek !== null && !seek.done && fits(seek) && seek.table === table.id;
  if (!near(band) && !runs && !near(seek)) {
    const made = { speed: entry.speed, mass: entry.mass, table: table.id, body: table.body, parts: table.parts.length, sep, brake };
    seek = { ...made, made, falls: seekBand(table, entry, brake), done: false };
  }
  for (let count = 0; seek !== null && !seek.done && count < BAND_FALLS; count += 1) {
    const step = seek.falls.next();
    if (!step.done) continue;
    seek.done = true;
    band = { ...seek.made, lands: step.value.lands, holds: widest(step.value.bands) };
  }
  // A band for a speed a little off still shows while the new one is looked for.
  return fits(band) ? band : null;
}

/**
 * Where a burn is called for to take the line, as an entry angle in rad: out of a zone the vessel burns in to the near
 * end of the band, and from a line that misses the air down to the shallowest landing that holds.
 * @returns {number|undefined} undefined where no burn is called for
 */
function burnTo(vessel, range) {
  const depth = vessel.entry?.depth ?? 0;
  const { lands, holds } = range;
  if (vessel.state === "coast") {
    if (holds === undefined || (depth >= holds[0] && depth <= holds[1])) return undefined;
    return depth > holds[1] ? holds[1] : holds[0];
  }
  if (lands === undefined) return undefined;
  // With no band at all the burn is the one that brings the vessel down. With one, a landing in a zone it burns in is
  // not called for.
  if (holds !== undefined && holds[1] < lands) return undefined;
  return Math.max(lands, holds?.[0] ?? 0);
}

/**
 * The burn that is called for, now and along the velocity.
 * @returns {{dv: number, word: string}|undefined} dv in m/s. undefined: the line is in the band, no burn does it, or
 *   the vessel has not the delta-v for it
 */
function burnNow(pack, table, vessel, range, dvLeft) {
  if (brake || range === null || (vessel.state !== "orbit" && vessel.state !== "coast")) return undefined;
  const to = burnTo(vessel, range);
  if (to === undefined) return undefined;
  const dv = burnFor(table.gm, table.radius + table.top, pack.radius, vessel.vel[0], vessel.vel[1], to);
  if (dv === undefined || !(Math.abs(dv) <= dvLeft)) return undefined;
  return { dv: Math.max(1, Math.round(Math.abs(dv))), word: dv < 0 ? "BURN RETROGRADE" : "BURN PROGRADE" };
}

/** A part's name as the window writes it: up to its first bracket, and one space where the plugin left two. */
function nameOf(title) {
  return title.split("(")[0].replace(SPACES, " ").trimEnd();
}

/**
 * The part nearest its limit, and the numbers of it and of the ablator.
 * @param {number[]|undefined} peaks  the hottest each skin gets in the fall ahead, K
 * @param {boolean} above  the vessel is above the air: what its skins were before counts no longer
 * @returns {object} part: its name. index: its place in the table. skin, limit, come, soFar in K. hot: come is over
 *   the limit. over: some part goes over its limit. ablator: percent left in the shield that has the least, undefined
 *   without a shield
 */
function heatOf(table, heats, peaks, above) {
  let worst = -1;
  let most = 0;
  let kept = -1;
  let ablator;
  if (above) seen.clear();
  table.parts.forEach((part, index) => {
    const heat = heats[index];
    if (heat.gone) return;
    seen.set(part.id, Math.max(seen.get(part.id) ?? 0, heat.skin));
    const share = Math.max(heat.skin, peaks?.[index] ?? 0) / part.skinMax;
    if (share > most) {
      most = share;
      worst = index;
    }
    if (part.id === worstId) kept = index;
    if (part.lossMost > 0) ablator = Math.min(ablator ?? 100, 100 * heat.ablator / part.lossMost);
  });
  if (worst < 0) return { ablator, over: false };
  const over = most > 1;
  // The part named last stays while it is nearly as hot against its limit: two parts that take turns would flicker.
  if (kept >= 0) {
    const share = Math.max(heats[kept].skin, peaks?.[kept] ?? 0) / table.parts[kept].skinMax;
    if (share >= most * (1 - WORST_KEEPS)) worst = kept;
  }
  const part = table.parts[worst];
  worstId = part.id;
  const come = peaks === undefined ? undefined : Math.max(peaks[worst], heats[worst].skin);
  return {
    part: nameOf(part.title), index: worst, skin: heats[worst].skin, limit: part.skinMax, come, hot: come > part.skinMax, over,
    soFar: seen.get(part.id), ablator,
  };
}

/** A path of fall() as the picture takes it: [km along the ground from 0 km, km up]. zero: rad from its start back to 0 km. */
function inKm(points, table, zero) {
  return points.map(([angle, height]) => [(angle + zero) * table.radius / 1000, height / 1000]);
}

/**
 * The path a vessel coasts on from a place, or came to it on, as points of [rad round the body from the place, height in m].
 * @param {number} way  1 = ahead of the place, -1 = behind it
 */
function conicFrom(table, r, climb, along, way) {
  const swing = r * along;
  const wide = swing * swing / table.gm;
  const cos = wide / r - 1;
  const sin = climb * swing / table.gm;
  const ecc = Math.hypot(cos, sin);
  const nu = Math.atan2(sin, cos);
  const points = [];
  for (let turn = 0; turn <= CONIC_SPAN; turn += CONIC_STEP) {
    const height = wide / (1 + ecc * Math.cos(nu + way * turn)) - table.radius;
    // Past the far end of a path that does not close, and out of the picture.
    if (!(height > -1) || height > CONIC_HIGH * Math.max(table.top, r - table.radius)) break;
    points.push([way * turn, height]);
  }
  return points;
}

/** Forgets the way the vessel came. */
function forgetTrail() {
  trail = [];
  seenAt = null;
  seenBefore = null;
  metAt = null;
}

/**
 * How far the place where the line meets the air moved over the ground since the update before, km. A burn moves it,
 * coasting does not. 0 where the line met no air before, or the count of the trail started anew.
 */
function entryMoved(table, vessel) {
  const before = metAt;
  metAt = vessel.state === "coast" && seenAt !== null ? seenAt[0] + vessel.entry.turn : null;
  if (before === null || metAt === null || seenBefore === null) return 0;
  return (metAt - before) * table.radius / 1000;
}

/**
 * The way the vessel came, for a trail that has nothing yet: the line it is on, back from where it is, or in the air
 * the line it came in on, back from the entry.
 * @param {number} now  the vessel's angle in the trail's count, rad
 */
function trailSeed(pack, table, vessel, now) {
  if (vessel.state === "entry") {
    if (pack.since === undefined) return [];
    const down = pack.entryAngle * DEG;
    const top = table.radius + table.top;
    const came = conicFrom(table, top, pack.entrySpeed * Math.sin(down), pack.entrySpeed * Math.cos(down), -1);
    return came.reverse().map(([turn, height]) => [now - pack.since + turn, height]);
  }
  const came = conicFrom(table, pack.radius, vessel.vel[0], vessel.vel[1], -1);
  // Only back to where that line comes up out of the air: before that the vessel flew another one.
  const inAir = came.findIndex(([, height]) => height < table.top);
  return (inAir < 0 ? came : came.slice(0, inAir)).reverse().map(([turn, height]) => [now + turn, height]);
}

/**
 * Keeps the way the vessel came: where it was seen at every update, above the air and in it.
 * @param {number|undefined} ut  the game's clock, s
 */
function follow(pack, table, vessel, ut) {
  const flying = vessel.state === "orbit" || vessel.state === "coast" || vessel.state === "entry";
  if (!flying || ut === undefined) {
    forgetTrail();
    return;
  }
  const rate = vessel.vel[1] / pack.radius;
  const fresh = seenAt === null || trailBody !== table.body;
  const seconds = fresh ? NaN : ut - trailUt;
  const step = (rate + trailRate) / 2 * seconds;
  // How far the height is off what the climb since the last update makes of it.
  const off = fresh ? NaN : Math.abs(vessel.height - seenAt[1] - (pack.climb + trailClimb) / 2 * seconds);
  let now = 0;
  if (step >= 0 && step <= TRAIL_JUMP && off <= TRAIL_OFF_M + TRAIL_OFF_SHARE * size(vessel.vel) * seconds) {
    now = seenAt[0] + step;
    seenBefore = seenAt;
    const last = trail[trail.length - 1];
    const far = last === undefined ||
      Math.hypot((seenBefore[0] - last[0]) * table.radius, seenBefore[1] - last[1]) >= TRAIL_STEP_M;
    if (far) trail.push(seenBefore);
    // Every second point goes when the trail is full: its shape stays.
    if (trail.length > TRAIL_MOST) trail = trail.filter((point, index) => index % 2 === 0);
  } else {
    trail = trailSeed(pack, table, vessel, now);
    seenBefore = null;
  }
  seenAt = [now, vessel.height];
  trailBody = table.body;
  trailUt = ut;
  trailRate = rate;
  trailClimb = pack.climb;
}

/**
 * The target that stands on the ground, where it is when the vessel gets there.
 * @param {number} seconds  until the vessel is down, or undefined: then the time it takes to fly round to the target
 * @returns {{turn: number, aside: boolean, name: string}|undefined} turn: rad round the body from the vessel
 */
function siteOf(pack, vessel, table, seconds) {
  if (pack.siteUp === undefined || pack.siteAlong === undefined || pack.siteAcross === undefined) return undefined;
  const site = [pack.siteUp, pack.siteAlong, pack.siteAcross];
  const rate = size(vessel.spin);
  const axis = rate > 0 ? vessel.spin.map((part) => part / rate) : [0, 0, 1];
  // The ground carries the target round the body's axis while the vessel is on its way.
  const carried = (time) => {
    const cos = Math.cos(rate * time);
    const sin = Math.sin(rate * time);
    const swept = cross(axis, site);
    const along = dot(axis, site) * (1 - cos);
    return [0, 1, 2].map((at) => site[at] * cos + swept[at] * sin + axis[at] * along);
  };
  let there = carried(seconds ?? 0);
  if (seconds === undefined) {
    const turn = Math.atan2(there[1], there[0]);
    there = carried(Math.max(0, turn) * pack.radius / vessel.vel[1]);
  }
  const name = telemetry.read(SITE_KEY);
  return {
    turn: Math.atan2(there[1], there[0]),
    aside: Math.abs(Math.asin(clamp(there[2], -1, 1))) * table.radius > ASIDE_FROM_M,
    name: typeof name === "string" ? name.slice(0, SITE_NAME_CHARS) : "",
  };
}

/**
 * The rim of angles at the entry, in degrees.
 * @returns {object|undefined} band: the stretch the vessel holds at as [low, high], low 0 = from the top of the air,
 *   undefined when it holds at none. need: the steepest angle the rim has to show. now: the needle. hot: the needle is
 *   not in the band. lands: the shallowest angle that lands in this pass, undefined with AEROBRAKE and outside the band
 */
function rimOf(range, depth) {
  if (range === null || depth === undefined) return undefined;
  const now = depth / DEG;
  // A band that reaches straight down runs to the end of any rim.
  const band = range.holds === undefined ? undefined :
    [range.holds[0] / DEG, range.holds[1] / DEG >= DOWN_FROM ? STRAIGHT_DOWN : range.holds[1] / DEG];
  const landsAt = range.lands === undefined ? undefined : range.lands / DEG;
  const inside = !brake && band !== undefined && landsAt >= band[0] + LANDS_INSIDE && landsAt < band[1];
  const lands = inside ? landsAt : undefined;
  // The rim has to show the needle, the shallow end of the band and the angle that lands, and the band's steep end
  // while that is not far off.
  const steep = band !== undefined && band[1] <= RIM_HOLDS_STEEP_TO ? band[1] : 0;
  return {
    band,
    need: Math.max(now, band?.[0] ?? 0, lands ?? 0, steep),
    now,
    hot: band === undefined || now < band[0] || now > band[1],
    lands,
  };
}

/**
 * The marks on the path ahead: where the worst part's skin is hottest, and where the flow turns safe for each kind of
 * chute that is stowed or armed. None for what lies at the start of the fall: that is now, and not ahead.
 * @param {number|undefined} worst  the worst part's place in the table
 * @returns {{kind: string, at: number[]}[]} kind: heat, drogue or main. at: [km along the ground from 0 km, km up]
 */
function marksOf(table, ahead, zero, worst) {
  if (ahead === null) return [];
  const { points, peakAt, safeFrom } = ahead.flown;
  const marks = [];
  const mark = (kind, point) => {
    if (point > 0 && point < points.length) marks.push({ kind, at: inKm([points[point]], table, zero)[0] });
  };
  if (worst !== undefined) mark("heat", peakAt[worst]);
  CHUTE_KINDS.forEach((kind, at) => mark(kind, safeFrom[at] ?? 0));
  return marks;
}

/** A whole number as the page writes one: a comma for thousands from five digits up. */
function whole(number) {
  const rounded = Math.round(number);
  return Math.abs(rounded) >= 10000 ? rounded.toLocaleString("en-US") : String(rounded);
}

/** What a pass through the air and out leaves the vessel on, for AEROBRAKE: its lowest point and where it comes out. */
function passOf(table, ahead, zero) {
  const { flown } = ahead;
  const lap = lapAfter(table, flown);
  return {
    low: inKm([flown.low], table, zero)[0],
    lowText: `Pe ${whole(flown.low[1] / 1000)} km`,
    out: inKm([flown.points[flown.points.length - 1]], table, zero)[0],
    outText: lap.caught ? `Ap after ${whole(lap.apoapsis / 1000)} km` : "not caught",
    caught: lap.caught,
  };
}

/** The numbers at the point where the line meets the air: m/s in whole steps, degrees above the horizon, s until then. */
function labelOf(entry) {
  return { speed: Math.round(entry.speed / SPEED_STEP_MS) * SPEED_STEP_MS, angle: -entry.depth / DEG, seconds: entry.seconds };
}

/**
 * The line above the air as the numbers of a conic: the picture draws it, and glides from one to the next.
 * @returns {{wide: number, ecc: number, at: number, to: number | undefined}} wide: its semi-latus rectum, km. at: where
 *   the vessel is on it, rad from its lowest point. to: where it meets the air, while it does
 */
function conicOf(pack, table, vessel) {
  const swing = pack.radius * vessel.vel[1];
  const wide = swing * swing / table.gm;
  const cos = wide / pack.radius - 1;
  const sin = vessel.vel[0] * swing / table.gm;
  const at = Math.atan2(sin, cos);
  return { wide: wide / 1000, ecc: Math.hypot(cos, sin), at, to: vessel.state === "coast" ? at + vessel.entry.turn : undefined };
}

/**
 * Everything the picture draws, in km: along the ground from 0 km, and up.
 * @param {object} [about.judged]  the words under the keys of "Vessel judged", while those show
 * @param {number} [about.worst]  the worst part's place in the table
 * @returns {object} see the fields. zero is where 0 km lies: "entry" = where the line meets the air, "vessel" = under
 *   the vessel
 */
function sliceOf({ pack, table, vessel, ahead, range, burn, judged, worst }) {
  const { state } = vessel;
  const cameIn = state === "entry" && pack.since !== undefined;
  // rad round the body from the vessel back to 0 km: behind it in the air, ahead of it above the air.
  let zero = 0;
  if (state === "coast") zero = -vessel.entry.turn;
  else if (cameIn) zero = pack.since;
  const km = (turn) => (turn + zero) * table.radius / 1000;

  const orbit = state === "orbit" || state === "coast" ? conicOf(pack, table, vessel) : undefined;
  // The way it came, up to where it was an update ago: km along the ground from the vessel, so below 0, and km up.
  const came = seenBefore === null ? trail : [...trail, seenBefore];
  const flown = seenAt === null ? [] : came.map(([turn, height]) => [(turn - seenAt[0]) * table.radius / 1000, height / 1000]);

  const out = ahead !== null && ahead.flown.end === "out";
  const path = ahead === null ? [] : inKm(ahead.flown.points, table, ahead.turn + zero);
  let after = [];
  if (out) {
    const { at, vel } = ahead.flown;
    const r = size(at);
    const climb = dot(at, vel) / r;
    const last = ahead.flown.points[ahead.flown.points.length - 1][0];
    after = conicFrom(table, r, climb, Math.sqrt(Math.max(0, dot(vel, vel) - climb * climb)), 1)
      .map(([turn, height]) => [km(ahead.turn + last + turn), height / 1000]);
  }

  const down = ahead !== null && ahead.flown.end === "ground" ? ahead.wait + ahead.flown.seconds : undefined;
  const site = state === "ground" || state === "up" ? undefined : siteOf(pack, vessel, table, down);
  const depth = state === "coast" ? vessel.entry.depth : cameIn ? -pack.entryAngle * DEG : undefined;
  const air = table.top > 0;
  return {
    live: true,
    body: table.body,
    radius: table.radius / 1000,
    top: table.top / 1000,
    zero: state === "coast" || cameIn ? "entry" : "vessel",
    // How far ahead of 0 km the lines reach, km: the picture picks its scale by it. undefined: nothing ahead.
    reach: path.length > 0 ? path[path.length - 1][0] : undefined,
    vessel: [km(0), vessel.height / 1000],
    // How far 0 km moved over the ground since the update before, km.
    moved: entryMoved(table, vessel),
    // The vessel is not where its flight had it an update ago: the count of the way it came started anew.
    leapt: seenAt !== null && seenBefore === null,
    orbit,
    flown,
    path,
    // The path ahead starts at the vessel, and not at the entry.
    falls: state === "entry",
    after,
    // The entry: its mark on the top of the air, and its numbers while the vessel is still above the air.
    mark: air && (state === "coast" || cameIn),
    label: air && state === "coast" ? labelOf(vessel.entry) : undefined,
    rim: air ? rimOf(range, depth) : undefined,
    marks: marksOf(table, ahead, (ahead?.turn ?? 0) + zero, worst),
    burn,
    judged,
    site: site === undefined ? undefined : { at: km(site.turn), name: site.name, aside: site.aside },
    pass: brake && out ? passOf(table, ahead, ahead.turn + zero) : undefined,
  };
}

/** The word of a kind of chute: unsafe, risky, safe, open, or none when the vessel has none left to open. */
function chuteWord(state, verdict) {
  if (state === CHUTE.open) return "open";
  if (state !== CHUTE.stowed && state !== CHUTE.armed) return "none";
  return VERDICTS[verdict] ?? "unsafe";
}

/**
 * The key of "Vessel judged" that is lit: the one the last click asked for while the plugin measures its table, and
 * else the vessel the table that stands is for.
 */
function litKey(sep) {
  if (picked !== null && (picked.sep === sep || performance.now() >= picked.until)) picked = null;
  return picked === null ? sep : picked.sep;
}

/**
 * Asks the plugin for the vessel as it is where the vessel judged has no key any more: nothing there could pick
 * another one. Once, and again when the plugin's table has not come in the time a key stays lit.
 * @param {number} sep  the vessel the table that stands is for
 * @param {number} seps  the separations there is a key for
 */
function backToNow(sep, seps) {
  if (sep <= seps || (picked !== null && picked.sep === 0 && performance.now() < picked.until)) return;
  telemetry.run([`${JUDGE_ACTION}[0]`]);
  picked = { sep: 0, until: performance.now() + JUDGE_HOLD_MS };
}

/** The words under the keys of "Vessel judged": the mass of that vessel, and the part that leads its fall. */
function judgedWords(judged) {
  const lead = judged.engine ? LEAD_ENGINE : nameOf(judged.lead).slice(0, LEAD_CHARS).trimEnd();
  return { mass: `${judged.mass.toFixed(2)} t`, lead: lead === "" ? "" : `${lead} leads` };
}

/**
 * The controls: on, off, or gone for one that can do nothing now. A key of "Vessel judged" is hidden when the vessel
 * has no such separation to come.
 * @param {number} seps  the separations there is a key for: 0 while "Vessel judged" does not show
 * @param {number} lit  the key of "Vessel judged" that is lit, by its place in JUDGE_KEYS
 */
function keysOf(pack, air, seps, lit) {
  const closed = [pack.drogue, pack.main].some((state) => state === CHUTE.stowed || state === CHUTE.armed);
  let armed = pack.drogue === CHUTE.armed || pack.main === CHUTE.armed;
  // The game takes an update or two to answer a click: the button holds what was asked of it meanwhile.
  if (held !== null && performance.now() < held.until) armed = held.armed;
  else held = null;
  latest = { air, canOpen: air && closed, armed, seps, lit };
  const button = (on, can) => ({ state: !can ? "gone" : on ? "on" : "off" });
  const keys = { arm: button(armed, air && closed), deploy: button(false, air && closed), brake: button(brake, air) };
  JUDGE_KEYS.forEach((name, sep) => {
    keys[name] = { state: sep > seps ? "hidden" : sep === lit ? "on" : "off" };
  });
  return keys;
}

/** The delta-v in the five characters its box holds: whole m/s, and from 10,000 up in thousands with a k. */
function dvText(dv) {
  if (dv === undefined) return undefined;
  return dv < DV_SHORT_FROM - 0.5 ? String(Math.round(dv)) : `${(dv / 1000).toFixed(1)}k`;
}

/**
 * The warning in the header. BURNS UP: the fall ahead takes a part past its limit, and no burn is offered against it.
 * @returns {string} burns, shield when no part of the table loses ablator, or none
 */
function warnOf(table, ahead, heat, burn) {
  if (ahead !== null && heat.over && burn === undefined) return "burns";
  return table.parts.some((part) => part.lossMost > 0) ? "none" : "shield";
}

/** What the window shows without the pack or the table: no data in every piece. */
function blank(body) {
  latest = { air: false, canOpen: false, armed: false, seps: 0, lit: 0 };
  forgetTrail();
  const name = typeof body === "string" && body !== "" ? body : undefined;
  return { title: name?.toUpperCase(), body: name, slice: IDLE, keys: undefined };
}

/**
 * Everything the window shows, worked out from the newest update.
 * @returns {object} one field per name behind kfd.entry. in computed.js
 */
export function update() {
  updates += 1;
  const body = telemetry.read(BODY_KEY);
  const pack = {};
  for (const field of FIELDS) pack[field] = telemetry.number(`kfdp.entry.${field}`);
  const live = pack.radius !== undefined && pack.climb !== undefined && pack.along !== undefined && pack.mass !== undefined;
  const table = tableFor(live ? pack.tableId : undefined, pack.judged);
  const heats = heatsFor(pack, table);
  const judged = judgedFor(pack, table);
  if (heats === null || judged === null) {
    // The first table is on its way: what was shown stays for the update or two that takes.
    if (live && pack.tableId !== undefined && last !== null) return last;
    last = null;
    return blank(body);
  }

  const vessel = vesselOf(pack, table, heats, judged.mass);
  const air = table.top > 0;
  const flying = vessel.state === "orbit" || vessel.state === "coast" || vessel.state === "entry";
  follow(pack, table, vessel, telemetry.number(UT_KEY));
  const ahead = flyAhead(table, vessel);
  const range = bandNow(pack, table, vessel, judged.sep);
  const dv = telemetry.read(DV_READY_KEY) === true ? telemetry.number(TOTAL_KEY) : undefined;
  const burn = burnNow(pack, table, vessel, range, dv);
  const heat = heatOf(table, heats, ahead?.flown.peaks, vessel.state === "orbit" || vessel.state === "coast");

  // "Vessel judged" shows where an entry is judged and the vessel has a separation to come.
  const seps = air && flying ? pack.seps ?? 0 : 0;
  backToNow(judged.sep, seps);
  const word = flying ? vessel.state.toUpperCase() : "";
  const after = judged.sep > 0 && judged.sep <= seps ? `   AFTER SEP ${judged.sep}` : "";
  last = {
    title: `${table.body.toUpperCase()}   ${word}`.trimEnd() + after,
    // Without an antenna Telemachus sends no body. The plugin's table has it.
    body: table.body,
    tag: flying ? vessel.state : "none",
    air: air ? "yes" : "no",
    drogue: chuteWord(pack.drogue, pack.drogueSafe),
    main: chuteWord(pack.main, pack.mainSafe),
    warn: air && flying ? warnOf(table, ahead, heat, burn) : "none",
    alt: vessel.height,
    dv: dvText(dv),
    part: heat.part,
    skin: heat.skin,
    limit: heat.limit,
    come: heat.come,
    comeState: heat.come === undefined ? undefined : heat.hot ? "warning" : "normal",
    soFar: heat.soFar,
    shield: heat.ablator === undefined ? "no" : "yes",
    ablator: heat.ablator,
    // "Aerobraking? Press": the line goes through the air and out, and the switch is off.
    hint: !brake && ahead !== null && ahead.flown.end === "out" ? "yes" : "no",
    // A new object at every refresh, so the picture repaints at every update: it skips the work itself when nothing moved.
    slice: sliceOf({
      pack, table, vessel, ahead, range, burn, judged: seps > 0 ? judgedWords(judged) : undefined, worst: heat.index,
    }),
    keys: keysOf(pack, air, seps, litKey(judged.sep)),
  };
  return last;
}

/** The window left the screen: the table and its key go back, and what was followed from update to update is forgotten. */
export function sleep() {
  ask(false);
  craft = null;
  partsKept = null;
  judgedKept = null;
  picked = null;
  seek = null;
  coasted = null;
  forgetTrail();
  held = null;
  last = null;
}

/**
 * A click on a control of the window.
 * @param {string} name  the control's data-reentry mark: arm, deploy, brake, or one of JUDGE_KEYS
 * @returns {boolean} true when the page itself has something new to show at once. false: the game answers, or nothing changed
 */
export function press(name) {
  const sep = JUDGE_KEYS.indexOf(name);
  if (sep >= 0) {
    if (sep > latest.seps || sep === latest.lit) return false;
    telemetry.run([`${JUDGE_ACTION}[${sep}]`]);
    picked = { sep, until: performance.now() + JUDGE_HOLD_MS };
    return true;
  }
  if (name === "brake") {
    if (!latest.air) return false;
    brake = !brake;
    // The band of a landing is not the band of a pass.
    band = null;
    seek = null;
    return true;
  }
  if (!latest.canOpen) return false;
  if (name === "deploy") {
    telemetry.run([`${CHUTES_ACTION}[deploy]`]);
    return false;
  }
  if (name !== "arm") return false;
  telemetry.run([`${CHUTES_ACTION}[${latest.armed ? "disarm" : "arm"}]`]);
  held = { armed: !latest.armed, until: performance.now() + SAS_HOLD_MS };
  return true;
}
