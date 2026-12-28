// The model of the TRACK window: reads the plugin's pack kfdp.track, the vessel's place and orbit and the flight plan, and
// the plugin's long texts (kfdp.track.ground, .sky and .places), and says what the two rows, the map and the keys show.
// No drawing. Needs those keys of the plugin, kfdp.plan, and its actions kfdp.track.grid, .biome, .target and .waypoint.

import * as telemetry from "./telemetry.js";
import { ARRIVED_UNDER, BODY_KEY, GROUNDED, IDLE, INTERCEPT_WITHIN, UT_KEY } from "./constants.js";
import {
  fold, isLit, lapStart, lapsOf, lightAt, lightChanges, meetsGround, nextPasses, nightRows, northCrossing, overGround,
  passesOf, ringRound, sunDirection, toward, trackOf, under,
} from "./groundtrack.js";
import { meanAnomaly } from "./kepler.js";
import { longText } from "./longtext.js";
import { WHOLE_VIEW, ZOOMS, covers, gridFor, holds, sameGrid, viewOf } from "./mapview.js";
import { DEG, TURN, angleBetween, clamp, cross, dot, size, sub } from "./maths.js";
import { planNodes, planPatches, trackGround, trackPlaces, trackSky } from "./packs.js";
import { pathOf, stateAt, timeAt } from "./path.js";
import { comesRound, costToMeet, groundTimes, meetingPasses, orbitOfPath, planeAngle } from "./relative.js";
import { bearingTo, courseAt, planeOver, steerFor } from "./standpoint.js";
import { heightAt, heightLines, heightsUnder, highest, isWhole, isWholeBody, outlinesAbove } from "./terrain.js";

// The pack kfdp.track by its fields (packs.js). What each one means: the comment at ReadTrack in
// plugin/KfdFlight.Track.cs.
const PACK_UT_KEY = "kfdp.track.ut";
const SUN_LAT_KEY = "kfdp.track.sunLat";
const SUN_LON_KEY = "kfdp.track.sunLon";
const TURN_KEY = "kfdp.track.turn";
const HAS_GROUND_KEY = "kfdp.track.hasGround";
// The number the grid of the ground has now. The grid itself is the text of GROUND_KEY, with its number at its head.
const GROUND_ID_KEY = "kfdp.track.groundId";
const GROUND_KEY = "kfdp.track.ground";
// The place the plugin was last asked the biome of, as it was named, and the game's name of the biome there.
const BIOME_LAT_KEY = "kfdp.track.biomeLat";
const BIOME_LON_KEY = "kfdp.track.biomeLon";
const BIOME_KEY = "kfdp.track.biome";
// The numbers the two lists have now: every vessel in flight at this body but this one, and what stands on the body.
// Each list is the text of its key, with its number at its head.
const SKY_ID_KEY = "kfdp.track.skyId";
const SKY_KEY = "kfdp.track.sky";
const PLACES_ID_KEY = "kfdp.track.placesId";
const PLACES_KEY = "kfdp.track.places";
// The id of the vessel that is the target, as the lists have it. "" = no target, or one that is no vessel.
const TARGET_KEY = "kfdp.track.target";
// The plugin's action: kfdp.track.grid[south,west,rows,cols,step,pace] reads that grid of the ground, pace heights in a
// physics step. Asked again for the same grid it changes nothing.
const GRID_ACTION = "kfdp.track.grid";
// The plugin's action: kfdp.track.biome[lat,lon] names the place whose biome the pack carries from then on.
const BIOME_ACTION = "kfdp.track.biome";
// The plugin's actions for what is picked: kfdp.track.target[id] makes a vessel of the two lists the target,
// kfdp.track.waypoint.add[lat,lon] makes a waypoint of the player's own, kfdp.track.waypoint.remove[id] takes one away.
const TARGET_ACTION = "kfdp.track.target";
const ADD_ACTION = "kfdp.track.waypoint.add";
const REMOVE_ACTION = "kfdp.track.waypoint.remove";
// The flight plan of kfdp.plan as two lists (packs.js). Without a node its patches are those of the vessel's own path.
const NODES_KEY = "kfdp.plan.nodes";
const PATCHES_KEY = "kfdp.plan.patches";
// Degrees, north and east above 0. Telemachus folds the longitude into -180 to 180.
const LAT_KEY = "v.lat";
const LON_KEY = "v.long";
// One of the game's words: PRELAUNCH, LANDED, SPLASHED, FLYING, SUB_ORBITAL, ORBITING, ESCAPING, DOCKED.
const SITUATION_KEY = "v.situation";
// The game's word for the kind of vessel: Ship, Probe, Lander.
const TYPE_KEY = "v.vesselType";
// The orbit: m, then four angles in degrees. On the ground the game still reports one, under the surface.
const ORBIT_KEYS = ["o.sma", "o.eccentricity", "o.inclination", "o.lan", "o.argumentOfPeriapsis", "o.trueAnomaly"];

/** Every key the window reads all the time. computed.js subscribes to them while the window is shown. */
export const KEYS = [
  PACK_UT_KEY, SUN_LAT_KEY, SUN_LON_KEY, TURN_KEY, HAS_GROUND_KEY, GROUND_ID_KEY, BIOME_LAT_KEY, BIOME_LON_KEY, BIOME_KEY,
  SKY_ID_KEY, PLACES_ID_KEY, TARGET_KEY,
  NODES_KEY, PATCHES_KEY, LAT_KEY, LON_KEY, SITUATION_KEY, TYPE_KEY, ...ORBIT_KEYS, UT_KEY, BODY_KEY,
];

// The grid the plugin is asked for is the whole body at so many degrees a cell: 2 degrees are 4.6 px of the map. And it
// reads so many heights in a physics step: at 14 the 16,200 heights of a body take 23 s (seen in the game).
const GRID_STEP_DEG = 2;
const GRID_PACE = 14;
// While the pack names no grid, the ask goes out again after this many updates: the plugin forgets one when it falls asleep.
const GRID_ASK_EVERY = 50;
// The orbits that are drawn, the one the vessel is on counted in: what the Orbits keys set, and what they start at.
const ORBITS_MOST = 6;
const ORBITS_AT_START = 3;
// The share of the ground that lies under each line of one height, on a body without a sea.
const LEVEL_SHARES = [0.2, 0.4, 0.6, 0.8];
// Ap and Pe are marked from this eccentricity on: on a rounder orbit they are no places to speak of.
const MARKED_FROM_ECC = 0.02;
// A ring stands where the vessel is at every whole so many s of the game's clock: the first up to a line of an hour,
// the second on a longer one.
const RING_SHORT_S = 300;
const RING_LONG_S = 600;
const LONG_FROM_S = 3600;
// Rings stand no further ahead than this, s, and there are no more of them than the drawing has: 36.
const RINGS_AHEAD_S = 6 * 3600;
const RINGS_MOST = 36;
// No ring stands closer than this, s, to a node, to the ground or to the end of the lines: there a mark or a number stands.
const RING_CLEAR_S = 45;
// The plugin is asked for the biome of a place again when the place moved by this many degrees, and not more often than
// every so many updates: during a burn the place moves at every update.
const BIOME_MOVED_DEG = 0.5;
const BIOME_ASK_EVERY = 10;
// The game's numbers for how a patch of the flight plan ends (plugin/KfdFlight.Plan.cs): at another body, or out of this one's sphere.
const PATCH_LEAVES = [2, 3];
// The game's numbers for the type of a vessel (VesselType, read in the game's Assembly-CSharp.dll): debris, a probe or a
// relay, and a flag. Left out of the map: a kerbal outside a ship, deployed science, a dropped part, a deployed ground part.
const DEBRIS_TYPE = 0;
const PROBE_TYPES = [3, 4];
const FLAG_TYPE = 12;
const TYPES_LEFT_OUT = [11, 13, 14, 15, 16];
// The kind of a waypoint in the list of places (plugin/KfdFlight.Track.cs), and the game's name of the space centre among
// them in English: the list does not say which waypoint is a launch site.
const WAYPOINT_KIND = "w";
const KSC_NAME = "KSC";
// What the Show keys switch, in the order of the keys.
const KINDS = ["ships", "probes", "debris", "landed", "flags", "waypoints"];
// From this many vessels in flight on the map it shows marks only, and names the nearest along its upper edge.
const FULL_SKY_FROM = 13;
// The nearest vessels that are named in white with their range, and the ones named along the edge of a full sky.
const NEAREST = 3;
const EDGE_NAMES = 5;
// A name on the map is cut to this many letters.
const NAME_LETTERS = 20;
// The pass of a place is looked for on this many laps ahead: past them it reads "no pass".
const PASS_LAPS = 3;
// The names the drawing has for places with their pass under them: past that the places furthest from the vessel have none.
const PASSES_MOST = 36;
// The ranges the drawing has a number for: under the names of the nearest and of the target, and along the edge.
const RANGE_NAMES = ["near1", "near2", "near3", "near4"];
const EDGE_RANGE_NAMES = ["edge1", "edge2", "edge3", "edge4", "edge5"];
// The passes of a picked place or of the point that are marked on the path and listed over its ring, and the names the
// drawing has for the numbers of each: the s until it, and the m the path runs past the place.
const PICK_PASSES = 3;
const SEEN_NAMES = [["seen1In", "seen1Off"], ["seen2In", "seen2Off"], ["seen3In", "seen3Off"]];
// The kinds SET TGT can make the target: the game's targets are vessels, and a flag is one. A waypoint is none.
const AIMED_KINDS = ["ships", "probes", "debris", "landed", "flags"];
// What the key under SET TGT reads: it makes a waypoint at the point, or takes a picked one of the player's own away.
const SET_WORD = "SET WPT";
const DELETE_WORD = "DEL WPT";
// The point is set to this many decimals of a degree: the place the lower row shows is the one the waypoint is made at.
const POINT_DECIMALS = 2;
// A press of SET TGT, SET WPT or DEL WPT waits this many updates for the game to do it, 3 s: the plugin makes its lists
// once a second. After that the keys can be pressed again.
const PRESS_WAITS = 30;
// The game's word for a vessel that has not left its pad or runway yet.
const PAD_SITUATION = "PRELAUNCH";
// The map is this many times as high as it is wide, the part "room" of the drawing: a close view shows that share of its
// step from north to south.
const MAP_SHAPE = 426 / 821;
// Zoom on AUTO without a target in orbit, degrees across.
const AUTO_STEP = 22;
// A place AUTO has to show may be these shares of half the view from its middle, sideways and up or down, where the two
// rows take room: past that the view is a step wider.
const AUTO_ROOM = { across: 0.88, down: 0.7 };
// The view is a step closer again only when the place is within this share of that room.
const AUTO_BACK = 0.9;
// The grid of a close view: this many cells across the view, 4.6 px each, and this share of the view past it on every side.
const CLOSE_CELLS = 180;
const CLOSE_MARGIN = 0.25;
// The plugin reads it at this many heights in a physics step: 38,000 take 14 s, and a step pays 0.3 ms for them at the
// 5.5 us a height seen at Kerbin.
const CLOSE_PACE = 56;
// The ground of a close view is read anew round the vessel when it has gone this share of the view from where it was
// read for: less than the margin, so the new ground is in before the old one ends.
const CLOSE_ANEW = 0.2;
// A close ground has no more lines of one height than this: about 15 of them cross the view.
const CLOSE_LINES = 20;
// The night of a close view is drawn from rows this share of the view apart.
const NIGHT_ROWS_APART = 1 / 40;
// The way driven gets a new place when the vessel has gone this far over the ground, rad: a fifth of a px at the closest
// step. A step longer than the second is another vessel, not a drive. Over the third count every second place goes.
const WAY_APART = 2e-5;
const WAY_JUMP = 2e-3;
const WAY_MOST = 4000;

// The ground the map shows without a grid, by its kind: no data, a body without ground, a grid that is not read yet.
const NO_GROUND = { kind: "none" };
const SKY = { kind: "sky" };
const WAITING = { kind: "wait" };

// Each body the page has been at, by its name. period (s a turn), sea, gm (m3/s2), radius and soi (m): undefined until
// their answers are in, soi also for a body without one. ground and surface (surfaceFrom()): until its grid is read.
const bodies = new Map();
// The keys of a body that are asked for now: its answers never change, so they are dropped once they are in.
let asking = [];
// The grid that was read last, null = none. And how many times update() ran, and at which of them the grid was asked for.
let grid = null;
let updates = 0;
let askedAt = -GRID_ASK_EVERY;
// The rows of the night as last worked out, the latitude of the Sun they are for, and the close view they are finer in.
let night = { for: undefined, close: null, rows: null };
// How many orbits are drawn, and whether the path has orbits to count now.
let orbits = ORBITS_AT_START;
let counting = false;
// The place the plugin was last asked the biome of, null = none, and at which update.
let named = null;
let namedAt = -BIOME_ASK_EVERY;
// The lists of the flight plan as last read, with the texts they were split from.
let plan = { nodesText: "", nodes: [], patchesText: "", patches: [] };

// What the Show keys switch, by kind: true = shown. Kept while the page is open.
const show = { ships: true, probes: true, debris: false, landed: true, flags: true, waypoints: true };
// The two lists as last read, each with how many of each kind it holds: null = the plugin has none. And the body they
// are for, and whether the window has a vessel to show them for.
let flying = null;
let standing = null;
let listsBody;
let live = false;
// Whether each list was read since it was last emptied: an empty list says nothing of a thing until then.
const listRead = { sky: false, places: false };

// What is picked on the map, one at a time: a thing of the two lists by its id, or the point, { lat, lon }. null = none.
// And the body it was picked at. Kept while the page is open.
let pickedId = null;
let point = null;
let pickedAt;
// A press of SET TGT, SET WPT or DEL WPT the game has not done yet, null = none. what: "target", "add" or "remove". id:
// what it is about. since: the update it was made at. For "add" also the place, and had: the ids the places had then.
let pressed = null;
// As the last update had them: the ids the step keys go through, the nearest first, and the thing that is picked with
// flies (it is a vessel in flight), null = none on the map.
let steps = [];
let pickNow = null;

// Zoom: on AUTO the map picks its step, else it shows the one the keys set. Kept while the page is open. And as the last
// update had them: whether the vessel stands, the step the map shows, and the step AUTO picked.
const zoom = { auto: true, step: AUTO_STEP };
let stood = false;
let stepShown = WHOLE_VIEW.step;
let autoStep = AUTO_STEP;
// Where the close view is anchored: the body and the step it is for, and the place its ground is read round and it is
// true to shape at. null = the map shows the whole body.
let closeAt = null;
// The grid the plugin was last asked for a close view, with the update it was asked at, and the close ground that was
// read last: { body, grid, kind, land, strong, thin }. null = none.
let closeAsked = null;
let closeGround = null;
// The way driven on the body the vessel is at: stretches of [longitude, latitude], the last one grows while open. count:
// the places of all of them. apart: how far the vessel goes before the next place, rad.
let way = { body: undefined, lines: [], count: 0, apart: WAY_APART, open: false };

const groundText = longText(GROUND_KEY, trackGround, (read) => {
  grid = read !== null && isWhole(read) ? read : null;
});
const skyText = longText(SKY_KEY, trackSky, (read) => {
  flying = read === null ? null : flyingOf(read.vessels);
  listRead.sky = read !== null;
});
const placesText = longText(PLACES_KEY, trackPlaces, (read) => {
  standing = read === null ? null : standingOf(read.places);
  listRead.places = read !== null;
});

/** The kind of a vessel in flight as the Show keys count it: "ships", "probes" or "debris". null = it is left out. */
function kindInFlight(type) {
  if (TYPES_LEFT_OUT.includes(type)) return null;
  if (type === DEBRIS_TYPE) return "debris";
  return PROBE_TYPES.includes(type) ? "probes" : "ships";
}

/** The kind of what stands on the body: "landed", "flags" or "waypoints". null = it is left out. */
function kindOfPlace(kind) {
  if (kind === WAYPOINT_KIND) return "waypoints";
  if (TYPES_LEFT_OUT.includes(kind)) return null;
  return kind === FLAG_TYPE ? "flags" : "landed";
}

/**
 * The list of the vessels in flight with the kind of each, and how many of each kind it holds. A vessel that is left out
 * stays in the list with the kind null: it can be the target.
 */
function flyingOf(vessels) {
  const counts = { ships: 0, probes: 0, debris: 0 };
  const things = vessels.map((vessel) => ({ ...vessel, kind: kindInFlight(vessel.type) }));
  for (const thing of things) {
    if (thing.kind !== null) counts[thing.kind] += 1;
  }
  return { things, counts };
}

/** The list of what stands on the body with the kind of each, and how many of each kind it holds. ksc: the space centre. */
function standingOf(places) {
  const counts = { landed: 0, flags: 0, waypoints: 0 };
  const things = [];
  for (const place of places) {
    const kind = kindOfPlace(place.kind);
    if (kind === null) continue;
    counts[kind] += 1;
    things.push({ ...place, kind, ksc: kind === "waypoints" && !place.own && place.name === KSC_NAME });
  }
  return { things, counts };
}

/**
 * Follows the two lists. At another body than the one they were read at they start empty: the plugin makes them again
 * within a second, and until then nothing of the last body stands on the map.
 */
function followLists(body) {
  if (body !== listsBody) {
    listsBody = body;
    flying = flyingOf([]);
    standing = standingOf([]);
    listRead.sky = false;
    listRead.places = false;
  }
  skyText.follow(telemetry.number(SKY_ID_KEY));
  placesText.follow(telemetry.number(PLACES_ID_KEY));
}

/** Swaps the keys of a body that are asked for. The new ones first, so a key in both lists never drops to nobody. */
function askOnce(keys) {
  telemetry.want(keys);
  telemetry.drop(asking);
  asking = keys;
}

/**
 * Called when the window leaves the screen: nothing stays subscribed. What is known of the bodies, the count of orbits,
 * what the Show keys switch, what Zoom is set to, what is picked and the way driven are kept.
 */
export function sleep() {
  askOnce([]);
  groundText.sleep();
  skyText.sleep();
  placesText.sleep();
  flying = null;
  standing = null;
  listsBody = undefined;
  listRead.sky = false;
  listRead.places = false;
  pressed = null;
  live = false;
  stood = false;
  grid = null;
  askedAt = -GRID_ASK_EVERY;
  closeAt = null;
  closeAsked = null;
  // Where the vessel goes while the window is off the screen is not known: the way driven goes on as a new stretch.
  way.open = false;
  named = null;
  namedAt = -BIOME_ASK_EVERY;
}

/**
 * What is known of the body the vessel is at. Asks for what is missing.
 * @param {string|undefined} name  v.body
 * @param {number|undefined} index  the body's number, for the b. keys. undefined until computed.js has found it
 */
function bodyFacts(name, index) {
  if (typeof name !== "string") {
    askOnce([]);
    return {};
  }
  let facts = bodies.get(name);
  if (facts === undefined) {
    facts = {
      period: undefined, sea: undefined, gm: undefined, radius: undefined, soi: undefined, ground: undefined, surface: undefined,
    };
    bodies.set(name, facts);
  }
  const keys = [];
  if (index !== undefined && facts.gm === undefined) {
    const periodKey = `b.rotationPeriod[${index}]`;
    const seaKey = `b.ocean[${index}]`;
    const gmKey = `b.o.gravParameter[${index}]`;
    const radiusKey = `b.radius[${index}]`;
    const soiKey = `b.soi[${index}]`;
    const period = telemetry.number(periodKey);
    const sea = telemetry.read(seaKey);
    const gm = telemetry.number(gmKey);
    const radius = telemetry.number(radiusKey);
    // The sphere of influence is asked for with the others and taken as it stands when they are in.
    const soi = telemetry.number(soiKey);
    if (period > 0 && gm > 0 && radius > 0 && typeof sea === "boolean") Object.assign(facts, { period, sea, gm, radius, soi });
    else keys.push(periodKey, seaKey, gmKey, radiusKey, soiKey);
  }
  askOnce(keys);
  return facts;
}

/** The whole body as the action kfdp.track.grid takes it. Sent again only after GRID_ASK_EVERY updates. */
function askForGrid() {
  if (updates - askedAt < GRID_ASK_EVERY) return;
  askedAt = updates;
  telemetry.run([`${GRID_ACTION}[-90,-180,${180 / GRID_STEP_DEG},${360 / GRID_STEP_DEG},${GRID_STEP_DEG},${GRID_PACE}]`]);
}

/**
 * The ground of a body for a path to meet: at() is the distance from the body's centre to the ground at a place, m, and
 * top the largest that gets. The sea counts as ground. Without a grid the ground is sea level everywhere.
 */
function surfaceFrom(facts, heights) {
  const floor = facts.sea ? 0 : -Infinity;
  if (heights === null) return { at: () => facts.radius, top: facts.radius };
  return {
    at: (lon, lat) => facts.radius + Math.max(heightAt(heights, lon, lat), floor),
    top: facts.radius + Math.max(highest(heights), floor),
  };
}

/**
 * What the map shows as the ground of the body. A grid is read once per body and kept while the page is open: the ground
 * of a body does not change. closeNow() gives the text back once the grid is read.
 * @returns {object} kind "none", "sky", "wait", "sea" with land, the outlines of the land, or "dry" with levels, the
 *   outlines of each line of one height from the lowest up. The same object for as long as nothing changed
 */
function groundOf(body, facts) {
  if (facts.ground !== undefined) return facts.ground;
  // No pack: the plugin has nothing yet, or is not there.
  if (telemetry.number(PACK_UT_KEY) === undefined) return NO_GROUND;
  if (telemetry.read(HAS_GROUND_KEY) !== true) return SKY;

  const id = telemetry.number(GROUND_ID_KEY);
  groundText.follow(id);
  // The plugin holds one grid at a time: right after a change of body still that of the last one, and after a close
  // view that of a part of this one.
  const whole = grid !== null && grid.body === body && isWholeBody(grid);
  if (id === undefined || (grid !== null && !whole)) askForGrid();
  if (!whole || facts.sea === undefined) return WAITING;
  facts.ground = facts.sea
    ? { kind: "sea", land: outlinesAbove(grid, 0) }
    : { kind: "dry", levels: heightsUnder(grid, LEVEL_SHARES).map((level) => outlinesAbove(grid, level)) };
  facts.surface = surfaceFrom(facts, grid);
  return facts.ground;
}

/** The ground a path can meet: null on a body without ground, and sea level until the grid of the body is read. */
function surfaceOf(facts) {
  if (telemetry.read(HAS_GROUND_KEY) !== true || facts.radius === undefined) return null;
  return facts.surface ?? surfaceFrom(facts, null);
}

/**
 * Where the Sun stands overhead, with the rows the night is drawn from. null without data, and at the Sun itself.
 * @param {object} view  viewNow(): a close view has more rows where it is, until it is anchored anew
 */
function sunNow(view) {
  const lat = telemetry.number(SUN_LAT_KEY);
  const lon = telemetry.number(SUN_LON_KEY);
  if (lat === undefined || lon === undefined) return null;
  const close = view.whole ? null : closeAt;
  if (night.for !== lat || night.close !== close) {
    const held = close === null ? null : viewOf(close.step, close, close.lat, MAP_SHAPE);
    // As far past the anchored view as the vessel goes before it is anchored anew, and a little more.
    const finer = held === null ? undefined
      : [held.north - held.latSpan * (1 + CLOSE_MARGIN), held.north + held.latSpan * CLOSE_MARGIN, held.latSpan * NIGHT_ROWS_APART];
    night = { for: lat, close, rows: nightRows(lat, finer) };
  }
  return { lat, lon: fold(lon), rows: night.rows };
}

/**
 * The step of Zoom while the vessel stands. On AUTO: the whole body with a target in orbit, else AUTO_STEP, or the first
 * wider step that has every wanted place on it.
 * @param {boolean} aimed  the target flies round this body
 * @param {{lon: number, lat: number}[]} wanted  wantedPlaces()
 */
function stepNow(place, aimed, wanted) {
  if (!zoom.auto) return zoom.step;
  if (aimed) return WHOLE_VIEW.step;
  const steps = ZOOMS.map(([across]) => across).filter((across) => across >= AUTO_STEP && across < WHOLE_VIEW.step).reverse();
  autoStep = steps.find((across) => {
    const view = viewOf(across, place, place.lat, MAP_SHAPE);
    const back = across < autoStep ? AUTO_BACK : 1;
    return wanted.every((one) => holds(view, one, { across: AUTO_ROOM.across * back, down: AUTO_ROOM.down * back }));
  }) ?? WHOLE_VIEW.step;
  return autoStep;
}

/** The places AUTO keeps on the map while the vessel stands: the point or the picked place, and the target on the ground. */
function wantedPlaces(picked) {
  const wanted = [];
  if (point !== null) wanted.push(point);
  else if (picked !== null && !picked.flies) wanted.push(picked.thing);
  const targetId = telemetry.read(TARGET_KEY);
  const aimedAt = standing?.things.find((thing) => thing.id === targetId);
  if (aimedAt !== undefined) wanted.push(aimedAt);
  return wanted;
}

/**
 * The view of the map (mapview.js): the whole body in flight, standing the step of Zoom round the vessel. A close view is
 * true to shape at the latitude of its anchor, which follows the vessel once that has gone CLOSE_ANEW of the view from it.
 */
function viewNow(body, stands, place, step) {
  if (!stands || step >= WHOLE_VIEW.step) {
    closeAt = null;
    return WHOLE_VIEW;
  }
  const held = closeAt !== null && closeAt.body === body && closeAt.step === step ? viewOf(step, closeAt, closeAt.lat, MAP_SHAPE) : null;
  const gone = held === null ? Infinity
    : Math.max(Math.abs(fold(place.lon - closeAt.lon)) / held.lonSpan, Math.abs(place.lat - closeAt.lat) / held.latSpan);
  if (gone > CLOSE_ANEW) closeAt = { body, step, lon: place.lon, lat: place.lat };
  return viewOf(step, place, closeAt.lat, MAP_SHAPE);
}

/** The ground of a close view from its grid: the land on a body with a sea, and the lines of one height at a round step. */
function closeOf(body, facts, read) {
  const { south, west, rows, cols, step } = read;
  const lines = heightLines(read, CLOSE_LINES, facts.sea ? 0 : undefined);
  const land = facts.sea ? outlinesAbove(read, 0) : [];
  return { body, grid: { south, west, rows, cols, step }, kind: facts.sea ? "sea" : "dry", land, ...lines };
}

/** Asks the plugin for the grid of a close view. Sent again for the same grid only after GRID_ASK_EVERY updates. */
function askForClose(wanted) {
  if (closeAsked !== null && sameGrid(closeAsked.grid, wanted) && updates - closeAsked.at < GRID_ASK_EVERY) return;
  closeAsked = { grid: wanted, at: updates };
  telemetry.run([`${GRID_ACTION}[${wanted.south},${wanted.west},${wanted.rows},${wanted.cols},${wanted.step},${CLOSE_PACE}]`]);
}

/**
 * The ground of a close view, read round the place the view is anchored at. Asks the plugin for its grid until it is
 * there. The plugin holds one grid at a time: the whole body's is read first, and no text is followed in flight.
 * @returns {object|null} closeOf() of the grid read last, while it reaches all round the view. null = none does, and the
 *   map shows the ground of the whole body, enlarged
 */
function closeNow(body, facts, view) {
  if (facts.ground === undefined) return null;
  if (view.whole) {
    groundText.sleep();
    return null;
  }
  const wanted = gridFor(viewOf(closeAt.step, closeAt, closeAt.lat, MAP_SHAPE), CLOSE_CELLS, CLOSE_MARGIN);
  if (closeGround === null || closeGround.body !== body || !sameGrid(closeGround.grid, wanted)) {
    groundText.follow(telemetry.number(GROUND_ID_KEY));
    if (grid !== null && grid.body === body && sameGrid(grid, wanted)) closeGround = closeOf(body, facts, grid);
    else askForClose(wanted);
  }
  return closeGround !== null && closeGround.body === body && covers(closeGround.grid, view) ? closeGround : null;
}

/** How the body turns under the orbit numbers, as groundtrack.js takes it. null without data. */
function spinNow(facts) {
  const turn = telemetry.number(TURN_KEY);
  const at = telemetry.number(PACK_UT_KEY);
  if (turn === undefined || at === undefined || facts.period === undefined) return null;
  return { turn, at, period: facts.period };
}

/** The path the vessel is on, as path.js makes one: an ellipse or a hyperbola. null without data. */
function ownPath(facts, ut) {
  const [sma, ecc, inc, lan, argPe, nu] = ORBIT_KEYS.map((key) => telemetry.number(key));
  if ([ut, inc, lan, argPe, nu].includes(undefined) || facts.gm === undefined) return null;
  const closed = sma > 0 && ecc >= 0 && ecc < 1;
  const open = sma < 0 && ecc > 1;
  if (!closed && !open) return null;
  return pathOf({ gm: facts.gm, sma, ecc, inc, lan, argPe, mean: meanAnomaly(ecc, nu * DEG), epoch: ut });
}

/** When a stretch of a path meets the ground, searched backwards with from after to. undefined = it does not. */
function groundMeet(path, spin, from, to, surface) {
  // Pe over the highest ground: nothing to look for.
  if (surface === null || path.sma * (1 - path.ecc) > surface.top) return undefined;
  return meetsGround(path, spin, from, to, surface.at);
}

/** A place on the ground under a path at a time, the longitude folded: { ut, lon, lat }. */
function placeAt(path, spin, ut) {
  const [lon, lat] = overGround(path, spin, ut);
  return { ut, lon: fold(lon), lat };
}

/**
 * The lines of a path that closes: the laps from one crossing of the equator going north to the next, as many as are
 * drawn, cut where the path comes out of the ground and where it meets it.
 * @returns {object|null} lines: the places of each. hit: when it meets the ground, undefined = not on these laps.
 *   start and lap: when the first lap began and the s one takes. counts: the Orbits keys have laps to count
 */
function closedCourse(own, spin, ut, surface) {
  const start = lapStart(own, ut);
  const lap = TURN / own.n;
  const hit = groundMeet(own, spin, ut, start + orbits * lap, surface);
  const out = groundMeet(own, spin, ut, start, surface);
  const { laps } = lapsOf(own, spin, ut, orbits, out, hit);
  if (laps.length === 0) return null;
  return { lines: laps, hit, start, lap, counts: hit === undefined || hit > start + lap };
}

/**
 * The line of a path that leaves the body: one turn of the body ahead, and back to the last crossing of the equator going
 * north, one turn of the body at most. Cut at the ground as a path that closes.
 */
function openCourse(own, spin, ut, surface) {
  const turn = Math.abs(spin.period);
  const north = own.ecc < 1 ? lapStart(own, ut) : northCrossing(own);
  const back = north !== undefined && north <= ut ? Math.max(north, ut - turn) : ut;
  const hit = groundMeet(own, spin, ut, ut + turn, surface);
  const from = groundMeet(own, spin, ut, back, surface) ?? back;
  const to = hit ?? ut + turn;
  if (!(to > from)) return null;
  return { lines: [trackOf(own, spin, from, to)], hit, start: undefined, lap: undefined, counts: false };
}

/** The two lists of the flight plan. Split anew only when their texts changed: they come ten times a second. */
function planNow() {
  const nodesText = telemetry.read(NODES_KEY);
  const patchesText = telemetry.read(PATCHES_KEY);
  if (typeof nodesText !== "string" || typeof patchesText !== "string") return null;
  if (nodesText !== plan.nodesText) plan = { ...plan, nodesText, nodes: planNodes(nodesText) };
  if (patchesText !== plan.patchesText) plan = { ...plan, patchesText, patches: planPatches(patchesText) };
  return plan;
}

/**
 * The first node of the flight plan, when the patch it sits on and the one after it are at this body.
 * @returns {object|null} ut. path: the path its burn leaves the vessel on. stays: that path does not leave the body.
 *   end: the game time that path ends at, undefined = it does not
 */
function plannedNode(body) {
  const read = planNow();
  const node = read?.nodes[0];
  if (node === undefined) return null;
  const [first, after] = read.patches;
  if (after?.node !== 0 || first.body !== body || after.body !== body) return null;
  return { ut: node.ut, path: pathOf(after), stays: !PATCH_LEAVES.includes(after.ends), end: after.end };
}

/**
 * A node on the path the vessel is on and the track its burn gives, when the node comes before that path meets the ground.
 * @param {object|null} planned  plannedNode(), or the same between two updates
 * @param {number} until  the game time the lines of the own path end at: a node after it is not drawn
 * @returns {object|null} ut. drawn: it is on a line that is drawn. place, track (its places), hit (when the track
 *   meets the ground, undefined = it does not), lasts (the s its rings go by), path (the one its burn leaves the vessel
 *   on) and closes (that path is an orbit) only when drawn
 */
function nodeOn(planned, own, spin, ut, course, until, surface) {
  if (planned === null || !(planned.ut > ut) || (course.hit !== undefined && planned.ut >= course.hit)) return null;
  if (planned.ut >= until) return { ut: planned.ut, drawn: false };

  const { path } = planned;
  const closes = planned.stays && path.ecc < 1;
  const turn = Math.abs(spin.period);
  const end = closes ? planned.ut + TURN / path.n : Math.min(planned.end ?? Infinity, planned.ut + turn);
  const hit = groundMeet(path, spin, planned.ut, end, surface);
  const to = hit ?? end;
  return {
    ut: planned.ut,
    drawn: true,
    place: placeAt(own, spin, planned.ut),
    track: trackOf(path, spin, planned.ut, to),
    hit: hit === undefined ? undefined : placeAt(path, spin, hit),
    lasts: hit !== undefined ? hit - ut : closes ? TURN / path.n : to - ut,
    path,
    closes,
  };
}

/**
 * The rings on a stretch of a flight: where the vessel is at each whole step of the game's clock. Such a place stands
 * still on the map while the vessel flies to it.
 * @param {number} from  rings stand after this game time, before until, and no later than ahead
 * @param {number} lasts  the s the step goes by: a lap, or the time to the end of a line that ends on the ground
 * @param {boolean} ends  the line ends on the ground: every ring has its minutes
 * @returns {{at: number, minutes: boolean}[]} at: the game time of the ring. minutes: it says how long until then
 */
function ringsOn(from, until, ahead, lasts, ends) {
  const long = lasts > LONG_FROM_S;
  const step = long ? RING_LONG_S : RING_SHORT_S;
  // On a long line the minutes stand at every whole hour. On a short one at every second ring, or at every ring.
  const worded = long ? LONG_FROM_S : ends ? step : 2 * step;
  const rings = [];
  for (let at = (Math.floor(from / step) + 1) * step; at <= ahead && at < until; at += step) {
    rings.push({ at, minutes: at % worded === 0 });
  }
  return rings;
}

/**
 * The rings of a flight. On the own path they stand for one lap ahead of the vessel, and no further than a node that
 * is drawn, the ground or the end of the lines. Then on the track of the node.
 * @param {number} to  the game time the first line ends at
 * @param {number} until  the game time the last line ends at
 * @param {boolean} falls  the first line ends on the ground
 * @returns {{at: number, minutes: boolean, line: string}[]} line: "first", "next" (the lap after it) or "track"
 */
function ringsOf(ut, course, node, to, until, falls) {
  const drawn = node?.drawn === true;
  const ahead = ut + RINGS_AHEAD_S;
  const stop = Math.min(drawn ? node.ut : Infinity, course.hit ?? Infinity, until) - RING_CLEAR_S;
  const end = course.lap === undefined ? stop : Math.min(ut + course.lap, stop);
  const lasts = falls ? course.hit - ut : course.lap ?? to - ut;
  const rings = ringsOn(ut, end, ahead, lasts, falls).map((ring) => ({ ...ring, line: ring.at <= to ? "first" : "next" }));
  if (drawn) {
    const trackEnd = node.track[node.track.length - 1][2];
    const onTrack = ringsOn(node.ut, trackEnd - RING_CLEAR_S, ahead, node.lasts, node.hit !== undefined);
    rings.push(...onTrack.map((ring) => ({ ...ring, line: "track" })));
  }
  return rings.slice(0, RINGS_MOST);
}

/**
 * Ap and Pe as places on the map, each null when it is not marked: on a round orbit, on a path that comes down, and
 * where the vessel is not there before until, the end of the lines that are drawn or the node on them.
 */
function apsesOf(own, spin, ut, course, until) {
  if (own.ecc < MARKED_FROM_ECC || course.hit !== undefined) return { ap: null, pe: null };
  const mark = (nu) => {
    const at = timeAt(own, nu, ut);
    return at !== undefined && at < until ? placeAt(own, spin, at) : null;
  };
  // A path that leaves the body has no Ap, and its Pe only while the vessel is on its way down to it.
  if (course.lap === undefined) return { ap: null, pe: nextPe(own, ut) === undefined ? null : mark(0) };
  return { ap: mark(Math.PI), pe: mark(0) };
}

/** The game time of the next Pe of a path. undefined = the vessel leaves the body before it gets there. */
function nextPe(own, ut) {
  const at = timeAt(own, 0, ut);
  if (own.ecc >= 1) return at;
  return at - ut < Math.PI / own.n ? at : undefined;
}

/** The path of the target while it is a vessel in flight at this body, as the list of the plugin has it. null = none. */
function targetPath(facts) {
  if (flying === null || facts.gm === undefined) return null;
  const id = telemetry.read(TARGET_KEY);
  const thing = flying.things.find((one) => one.id === id);
  if (thing === undefined) return null;
  thing.path ??= pathOf({ gm: facts.gm, ...thing.orbit });
  return thing.path;
}

/**
 * The closest approach to the target, by the rule of RNDZ (ui/approach.js), so both windows read the same one: for two
 * orbits that come round, before either meets the ground, and none once the vessel has arrived at the target.
 * @returns {{ut: number, sep: number}|null} its game time, and the m between the two then. null = none
 */
function meetNow(own, target, facts, ut) {
  if (!comesRound(own.sma, own.ecc, facts.soi) || !comesRound(target.sma, target.ecc, facts.soi)) return null;
  const vessel = orbitOfPath(own, ut);
  const other = orbitOfPath(target, ut);
  const grounds = [groundTimes(vessel, facts.radius), groundTimes(other, facts.radius)];
  if (grounds.includes(undefined)) return null;
  const here = stateAt(own, ut);
  const there = stateAt(target, ut);
  const arrived = size(sub(there.at, here.at)) <= INTERCEPT_WITHIN && size(sub(there.vel, here.vel)) < ARRIVED_UNDER;
  const { passes, lit } = meetingPasses(vessel, other, Math.min(grounds[0][1], grounds[1][1]), arrived);
  return lit < 0 ? null : { ut: ut + passes[lit].at, sep: passes[lit].sep };
}

/**
 * What a flight is worked out from, as it is read now. null = no data.
 * @param {object|null} spin  spinNow()
 * @param {object|null} pick  pickOf()
 * @returns {object|null} spin, surface (null = a body without ground), sunWay (null = no Sun), escaping, own (the path
 *   the vessel is on), node (plannedNode()), target (targetPath()), soi and radius (of the body), meet (meetNow(), null
 *   also without a target), pick, and muted: a place or the point is picked
 */
function sourceNow(body, facts, spin, situation, ut, sun, pick) {
  const own = ownPath(facts, ut);
  if (own === null) return null;
  const target = targetPath(facts);
  return {
    spin,
    own,
    surface: surfaceOf(facts),
    sunWay: sun === null ? null : sunDirection(spin, sun.lon, sun.lat),
    escaping: situation === "ESCAPING",
    node: plannedNode(body),
    target,
    soi: facts.soi,
    radius: facts.radius,
    meet: target === null ? null : meetNow(own, target, facts, ut),
    pick,
    muted: pick !== null && pick.path === undefined,
  };
}

/**
 * The track of the target and the ring of the closest approach on the own path.
 * @param {number|undefined} meetUt  the game time of the closest approach, undefined = none
 * @param {number} ends  the game time up to which the own path is drawn as it is flown: a ring stands no later
 * @returns {{ca: object|null, targetTrack: number[][]|null}} ca: the place of the ring. Without a ring the track runs
 *   one lap of the target ahead, and a target that does not come round has no track
 */
function targetOn(source, own, ut, meetUt, ends) {
  const { target, spin } = source;
  if (target === null) return { ca: null, targetTrack: null };
  const ringed = meetUt !== undefined && meetUt > ut && meetUt <= ends;
  if (!ringed && !comesRound(target.sma, target.ecc, source.soi)) return { ca: null, targetTrack: null };
  const to = ringed ? meetUt : ut + TURN / target.n;
  const hit = groundMeet(target, spin, ut, to, source.surface);
  return { ca: ringed ? placeAt(own, spin, meetUt) : null, targetTrack: trackOf(target, spin, ut, hit ?? to) };
}

/**
 * What the map shows along a flight of what is picked. A vessel: its track one lap ahead, none for the target and for one
 * that does not come round. A place or the point: the ring in which it has the vessel over its horizon, and its passes.
 * @param {object[]|null} legs  legsOf(). null = no passes are looked for, and there is no ring
 * @returns {object} pickTrack and ring: the places of the track and of the ring. passes: as passesOf() of groundtrack.js
 *   has them, [] = none on this flight. spot: the place the ring and the passes are of. Each null without it
 */
function pickOn(source, legs, ut) {
  const { pick, spin, radius } = source;
  const none = { pickTrack: null, ring: null, passes: null, spot: null };
  if (pick === null) return none;
  if (pick.path !== undefined) {
    const { path } = pick;
    // The target has a track of its own.
    if (path === source.target || !comesRound(path.sma, path.ecc, source.soi)) return none;
    const lap = ut + TURN / path.n;
    return { ...none, pickTrack: trackOf(path, spin, ut, groundMeet(path, spin, ut, lap, source.surface) ?? lap) };
  }
  if (legs === null || radius === undefined) return none;
  const { passes, far } = passesOf(legs, spin, pick, radius, PICK_PASSES);
  // The ring is as large as the horizon of the place at the height the vessel has at its first pass.
  return far === undefined ? none : { ...none, ring: ringRound(pick, Math.acos(Math.min(radius / far, 1))), passes, spot: pick };
}

/**
 * Everything of the path the map shows, and what the rows need of it, for a vessel on a path at a game time.
 * @param {object} source  sourceNow()
 * @param {object} own  the path the vessel is on: the one of the source, or one between two updates
 * @param {object|null} planned  the node, the same way
 * @param {number|undefined} meetUt  the game time of the closest approach to the target, the same way
 * @returns {object|null} null = no line to draw. path: for the picture (track.js). The rest is for the rows and the
 *   names: hit is where the own path meets the ground, end the same when that is on its first line, legs is legsOf()
 */
function flightOf(source, own, planned, ut, meetUt) {
  const { spin, surface, sunWay } = source;
  const leaves = source.escaping || own.ecc >= 1;
  const course = leaves ? openCourse(own, spin, ut, surface) : closedCourse(own, spin, ut, surface);
  if (course === null) return null;

  const [first] = course.lines;
  const last = course.lines[course.lines.length - 1];
  const to = first[first.length - 1][2];
  const until = last[last.length - 1][2];
  const node = nodeOn(planned, own, spin, ut, course, until, surface);
  const drawn = node?.drawn === true;
  const cut = drawn && node.ut < to ? node.ut : undefined;
  // The white line ahead of the vessel ends at the node, or where the first line does.
  const white = cut ?? to;
  const falls = course.hit !== undefined && course.hit <= to;
  const hit = course.hit === undefined ? null : placeAt(own, spin, course.hit);
  const rings = ringsOf(ut, course, node, to, until, falls);
  const legs = legsOf(own, course, node, ut);
  const path = {
    ut,
    first,
    more: course.lines.slice(1),
    numbered: course.lines.length > 1,
    cut,
    node: drawn ? node.place : null,
    track: drawn ? node.track : null,
    // One mark: where the flight ends with the burn of a node that is drawn, and else where the own path does.
    impact: drawn ? node.hit ?? null : hit,
    // With a place or the point picked the rings stand without their minutes: the times on the map are those of its passes.
    rings: source.muted ? rings.map((ring) => ({ ...ring, minutes: false })) : rings,
    brackets: sunWay === null ? [] : lightChanges(own, sunWay, ut, white),
    // Where orbit 1 starts, and how far east of it orbit 2 does: west is below 0.
    shift: course.lines.length > 1 ? { from: placeAt(own, spin, course.start).lon, by: fold(-360 * course.lap / spin.period) } : null,
    ...apsesOf(own, spin, ut, course, drawn ? node.ut : until),
    ...targetOn(source, own, ut, meetUt, drawn ? node.ut : until),
    ...pickOn(source, legs, ut),
  };
  return { path, own, spin, course, node, sunWay, hit, end: falls ? hit : null, legs };
}

/** The words and the time of the upper row's light: { light, lightIn }. light: "night" = it is day and night comes. */
function lightNow(flight, stands, sun, facts, place, ut) {
  if (sun === null || facts.period === undefined) return {};
  const word = (lit) => (lit ? "night" : "day");
  if (flight === null) {
    if (!stands) return {};
    const { lit, wait } = lightAt(place.lon, place.lat, sun.lon, sun.lat, facts.period);
    return { light: word(lit), lightIn: wait };
  }
  const { own, spin, course, end } = flight;
  const lit = isLit(own, flight.sunWay, ut);
  // On a path that closes the ground goes dark and light once a lap. On any other the search ends with its line.
  const until = end !== null ? end.ut : course.lap === undefined ? ut + Math.abs(spin.period) : ut + course.lap;
  const [next] = lightChanges(own, flight.sunWay, ut, until);
  if (next !== undefined) return { light: word(lit), lightIn: next.ut - ut };
  if (end === null) return { light: word(lit) };
  // No change on the way down: the vessel then stands where the path ends, under a Sun that has moved on.
  const sunThen = sun.lon - 360 * (end.ut - spin.at) / spin.period;
  const there = lightAt(end.lon, end.lat, sunThen, sun.lat, facts.period);
  return { light: word(lit), lightIn: there.wait === undefined ? undefined : end.ut - ut + there.wait };
}

/** A latitude or a longitude as the rows write it: the number without its sign, and the unit that says which side. */
function sided(degrees, plus, minus) {
  return [Math.abs(degrees), degrees >= 0 ? plus : minus];
}

/**
 * The biome at a place, as the plugin names it. Asks the plugin when the place is another one than it was asked for.
 * @param {number} [within]  the biome of a place the plugin was asked for holds for one this many degrees from it
 * @returns {string|undefined} undefined until the plugin has answered for this place
 */
function biomeAt(lat, lon, within = BIOME_MOVED_DEG) {
  const answered = named !== null && telemetry.number(BIOME_LAT_KEY) === named.lat && telemetry.number(BIOME_LON_KEY) === named.lon;
  const moved = named === null || Math.abs(lat - named.lat) > within || Math.abs(fold(lon - named.lon)) > within;
  // The point is asked for as soon as it is set: it moves with a click, not at every update.
  const due = updates - namedAt >= BIOME_ASK_EVERY || (moved && within === 0);
  if ((moved || !answered) && due) {
    // Four decimals: the plugin sends the place back as it was named, and the two are held against each other.
    named = { lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)) };
    namedAt = updates;
    telemetry.run([`${BIOME_ACTION}[${named.lat},${named.lon}]`]);
    return undefined;
  }
  return answered && !moved ? telemetry.read(BIOME_KEY) : undefined;
}

/**
 * The lower row: which of its looks shows, and the numbers of that look.
 * @param {object|null} aim  the row of the target (aimRow()), null without one: it comes after the node and the impact
 * @param {boolean} named  the biome at Pe is asked for. false = the plugin is asked for that of another place
 */
function rowNow(flight, ut, aim, named) {
  if (flight === null) return { row: "none" };
  const { own, spin, course, node, hit } = flight;
  const impactOf = (at) => {
    const [impactLat, impactLatUnit] = sided(at.lat, "°N", "°S");
    const [impactLon, impactLonUnit] = sided(at.lon, "°E", "°W");
    return { impactIn: at.ut - ut, impactLat, impactLatUnit, impactLon, impactLonUnit };
  };
  if (node !== null) {
    const falls = node.drawn && node.hit !== undefined;
    return { row: falls ? "nodeimpact" : "node", nodeIn: node.ut - ut, ...(falls ? impactOf(node.hit) : {}) };
  }
  if (hit !== null) return { row: "impact", ...impactOf(hit) };
  if (aim !== null) return aim;

  if (course.lap !== undefined && own.ecc < MARKED_FROM_ECC) return { row: "shift" };
  const peAt = course.lap === undefined ? nextPe(own, ut) : timeAt(own, 0, ut);
  if (peAt === undefined) return { row: "none" };
  const pe = placeAt(own, spin, peAt);
  const [peLat, peLatUnit] = sided(pe.lat, "°N", "°S");
  const [peLon, peLonUnit] = sided(pe.lon, "°E", "°W");
  return { row: "pe", peLat, peLatUnit, peLon, peLonUnit, peBiome: named ? biomeAt(pe.lat, pe.lon) : undefined, peIn: peAt - ut };
}

/** The words at the ring of the closest approach, while the ring stands on the map: { caIn, caSep }, s and m. */
function caNow(flight, source, ut) {
  if (flight === null || flight.path.ca === null) return {};
  return { caIn: source.meet.ut - ut, caSep: source.meet.sep };
}

/** How far the next orbit starts from this one, for the lower row and the line on the map: { shift, shiftWay }. */
function shiftNow(flight) {
  if (flight === null || flight.course.lap === undefined) return {};
  const shift = fold(-360 * flight.course.lap / flight.spin.period);
  return { shift: Math.abs(shift), shiftWay: shift <= 0 ? "W" : "E" };
}

/**
 * The flight the passes of the places are looked for on, as it is drawn: the orbit the vessel is on, or that orbit up to
 * a node that is drawn and the orbit its burn gives after it.
 * @param {object|null} node  nodeOn() of that course
 * @returns {object[]|null} as nextPasses() of groundtrack.js takes it. null = no passes: the flight ends on the ground or
 *   leaves the body
 */
function legsOf(own, course, node, ut) {
  if (course.lap === undefined) return null;
  if (node?.drawn === true) {
    if (node.hit !== undefined || !node.closes) return null;
    return [{ path: own, from: ut, to: node.ut }, { path: node.path, from: node.ut, to: node.ut + PASS_LAPS * TURN / node.path.n }];
  }
  return course.hit === undefined ? [{ path: own, from: ut, to: ut + PASS_LAPS * course.lap }] : null;
}

/**
 * How far the target is ahead of the vessel round its orbit, degrees: the angle from the vessel to the place the target
 * stands over on the plane of the orbit, counted the way the vessel flies. Below 0 = behind.
 */
function aheadOf(own, ownAt, targetAt) {
  return Math.atan2(dot(cross(ownAt, targetAt), own.normal), dot(ownAt, targetAt)) / DEG;
}

/**
 * The vessels in flight that are on the map: those of a kind that is shown, and the target whatever its kind.
 * @param {number[]|null} ownAt  where the vessel is, m from the body's centre in the frame of the orbit numbers
 * @param {number[]} here  toward() the ground under the vessel
 * @returns {object[]} per vessel id, kind, name, lon, lat, target (it is the target), its path, and far: how far it is,
 *   m from the vessel, or without ownAt rad over the ground
 */
function flyingNow(facts, spin, ut, ownAt, here) {
  if (flying === null || spin === null || facts.gm === undefined || ut === undefined) return [];
  const targetId = telemetry.read(TARGET_KEY);
  const seen = [];
  for (const thing of flying.things) {
    const target = thing.id === targetId;
    if (!target && (thing.kind === null || !show[thing.kind])) continue;
    // Made once per vessel of a list: a list that is read anew comes with vessels that have none yet.
    thing.path ??= pathOf({ gm: facts.gm, ...thing.orbit });
    const { at } = stateAt(thing.path, ut);
    const [lon, lat] = under(at, spin, ut);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    const place = { lon: fold(lon), lat };
    const far = ownAt === null ? angleBetween(here, toward(place)) : size(sub(at, ownAt));
    seen.push({ id: thing.id, kind: thing.kind, name: thing.name, ...place, target, far, path: thing.path });
  }
  return seen;
}

/**
 * What stands on the body and is of a kind that is shown, and the target whatever its kind: each with far, rad over the
 * ground from the vessel, target (it is the target), its biome, and own: a waypoint of the player's own.
 */
function standingNow(here) {
  if (standing === null) return [];
  const targetId = telemetry.read(TARGET_KEY);
  return standing.things.filter((thing) => show[thing.kind] || thing.id === targetId).map((thing) => ({
    id: thing.id,
    kind: thing.ksc ? "ksc" : thing.kind,
    name: thing.name,
    lon: thing.lon,
    lat: thing.lat,
    far: angleBetween(here, toward(thing)),
    target: thing.id === targetId,
    biome: thing.biome,
    own: thing.own,
  }));
}

/**
 * One name on the map.
 * @param {string} tone  "white", "grey" or "pink"
 * @param {boolean} ranged  the m to it stand under the name
 * @param {boolean} over  the name stands over the middle of its mark, where no other place is tried
 * @returns {object} pass: the s until the next pass of a place, null = it has none, undefined = no line under the name.
 *   way: wayTo() the place from a vessel that stands, undefined = that is not under the name
 */
function nameOf(thing, tone, ranged = false, over = false) {
  return {
    id: thing.id,
    kind: thing.target ? "target" : thing.kind,
    lon: thing.lon,
    lat: thing.lat,
    name: thing.name.slice(0, NAME_LETTERS),
    tone,
    ranged,
    range: ranged ? thing.far : undefined,
    over,
    pass: thing.pass === undefined ? undefined : thing.pass?.in ?? null,
    way: thing.way,
  };
}

/**
 * The way over the ground from the vessel to a place: its bearing as the rows write it, three digits, and the m to it.
 * @param {number} radius  of the body, m
 */
function wayTo(place, to, radius) {
  const bearing = String(Math.round(bearingTo(place, to)) % 360).padStart(3, "0");
  return { bearing, far: angleBetween(toward(place), toward(to)) * radius };
}

/**
 * Gives each place its next pass: pass is { in, off }, the s until it and the m over the ground the path runs past the
 * place then, or null without one. In a full sky only the target has a pass: no other place is named there.
 * @param {object[]|null} legs  legsOf(). null = no place gets a pass
 */
function givePasses(onGround, legs, spin, radius, ut, full) {
  if (legs === null) return;
  const asked = onGround.filter((thing) => thing.target || !full).slice(0, PASSES_MOST);
  nextPasses(legs, spin, asked, radius).forEach((pass, i) => {
    asked[i].pass = pass === null ? null : { in: pass.ut - ut, off: pass.off * radius };
  });
}

/**
 * What is picked as the lists have it now, when it is on the map: a thing of a kind that is shown, or the target. Lets the
 * pick go when it is not, once both lists are read: until then it may only not be listed yet.
 * @returns {{thing: object, flies: boolean}|null} the entry of its list, and whether it is a vessel in flight
 */
function pickedNow() {
  if (pickedId === null) return null;
  const targetId = telemetry.read(TARGET_KEY);
  const onMap = (thing) => thing !== undefined && (thing.id === targetId || (thing.kind !== null && show[thing.kind]));
  const vessel = flying?.things.find((one) => one.id === pickedId);
  if (onMap(vessel)) return { thing: vessel, flies: true };
  const place = standing?.things.find((one) => one.id === pickedId);
  if (onMap(place)) return { thing: place, flies: false };
  if (listRead.sky && listRead.places) pickedId = null;
  return null;
}

/** What is picked now, with what the game has done to it since: pickedNow(). A pick stays with the body it was made at. */
function followPick(body) {
  if (body !== pickedAt) pick(null);
  followPress();
  return pickedNow();
}

/**
 * What a flight is held against for what is picked: a vessel in flight by its path, a place or the point by where it is.
 * @param {object|null} picked  pickedNow()
 * @returns {{path: object}|{lon: number, lat: number}|null} null = nothing is picked
 */
function pickOf(picked, facts) {
  if (point !== null) return { lon: point.lon, lat: point.lat };
  if (picked === null) return null;
  if (!picked.flies) return { lon: picked.thing.lon, lat: picked.thing.lat };
  if (facts.gm === undefined) return null;
  picked.thing.path ??= pathOf({ gm: facts.gm, ...picked.thing.orbit });
  return { path: picked.thing.path };
}

/**
 * The ids of everything on the map in the order the step keys go through it: the nearest first, in a straight line from
 * the vessel. Without ownAt by the way over the ground, for a vessel in flight to the place it stands over.
 */
function stepsThrough(inFlight, onGround, ownAt, radius) {
  const up = ownAt === null ? 0 : size(ownAt);
  // From the vessel to a place on the ground: the third side of the triangle the two make with the body's centre.
  const toGround = (thing) => (ownAt === null ? thing.far : Math.sqrt(up * up + radius * radius - 2 * up * radius * Math.cos(thing.far)));
  const far = [...inFlight.map((thing) => [thing.id, thing.far]), ...onGround.map((thing) => [thing.id, toGround(thing)])];
  return far.sort((a, b) => a[1] - b[1]).map(([id]) => id);
}

/**
 * What is on the map beside the path: the vessels in flight and what stands on the body, with their names.
 * @param {number[]|null} ownAt  where the vessel is, as flyingNow() takes it. null = it stands, or its path is not
 *   known: no ranges, no nearest, and every name but the target's is grey
 * @param {{lat: number, lon: number}} place  the ground under the vessel
 * @param {object[]|null} legs  legsOf(): the flight the places get their passes from
 * @param {object|null} picked  pickedNow()
 * @param {boolean} near  the vessel stands without a target in orbit: the places are named in white with the way to
 *   each under its name, in a full sky too
 * @returns {object} marks: [lon, lat] of each mark, by kind and "ksc". target: the place of the target's ring, or null.
 *   targetPlace: the target while it stands on the body, its kind and its place, or null. names: nameOf() of what is
 *   named at its mark, the first to find a place first. edge: what is named along the upper edge of a full sky, from
 *   west to east, each with its range in m. aim: what the row of the target needs, null without a target on the map:
 *   its name, and range (m, in flight) or stands with pass (on the ground, as givePasses() leaves it). hits: id, lon and
 *   lat of everything a click can pick. pick: what is picked, null = none: id, lon, lat, name and range (m, undefined =
 *   none under its name). And for the model alone: steps (stepsThrough()) and chosen, the picked thing with flies
 */
function thingsNow(facts, spin, ut, ownAt, place, legs, picked, near) {
  const here = toward(place);
  const inFlight = flyingNow(facts, spin, ut, ownAt, here);
  const onGround = standingNow(here).sort((a, b) => a.far - b.far);
  if (near && facts.radius !== undefined) {
    for (const thing of onGround) thing.way = wayTo(place, thing, facts.radius);
  }
  const all = [...inFlight, ...onGround];
  const chosen = picked === null ? null : all.find((thing) => thing.id === picked.thing.id) ?? null;
  // With a place or the point picked every other name is grey and has no number under it.
  const muted = point !== null || (chosen !== null && !picked.flies);
  const full = inFlight.length >= FULL_SKY_FROM;
  givePasses(onGround, muted ? null : legs, spin, facts.radius, ut, full);
  const marks = Object.fromEntries([...KINDS, "ksc"].map((kind) => [kind, []]));
  for (const thing of all) {
    if (!thing.target) marks[thing.kind].push([thing.lon, thing.lat]);
  }

  const ranged = ownAt !== null && !muted;
  const target = inFlight.find((thing) => thing.target) ?? null;
  const aimed = onGround.find((thing) => thing.target) ?? null;
  const others = onGround.filter((thing) => !thing.target && thing !== chosen);
  // Debris is never one of the nearest.
  const nearest = ranged ? inFlight.filter((thing) => thing.kind !== "debris").sort((a, b) => a.far - b.far) : [];
  const bright = ranged || near ? "white" : "grey";
  // What is picked has its name on green, in a piece of its own.
  const names = [target, aimed].filter((thing) => thing !== null && thing !== chosen)
    .map((thing) => nameOf(thing, "pink", ranged && thing === target));
  let edge = [];
  if (full) {
    const centre = others.filter((thing) => thing.kind === "ksc");
    names.push(...centre.map((thing) => nameOf(thing, bright, false, true)));
    if (near) names.push(...others.filter((thing) => thing.kind !== "ksc").map((thing) => nameOf(thing, bright)));
    edge = nearest.filter((thing) => !thing.target && thing !== chosen).slice(0, EDGE_NAMES).sort((a, b) => a.lon - b.lon);
  } else {
    // The target is named already, also when it is one of the nearest.
    const loud = nearest.slice(0, NEAREST);
    const quiet = inFlight.filter((thing) => !thing.target && !loud.includes(thing) && thing !== chosen).sort((a, b) => a.far - b.far);
    names.push(...loud.filter((thing) => !thing.target && thing !== chosen).map((thing) => nameOf(thing, "white", true)));
    names.push(...quiet.map((thing) => nameOf(thing, "grey")));
    names.push(...others.map((thing) => nameOf(thing, bright)));
  }
  const name = (thing) => thing.name.slice(0, NAME_LETTERS);
  return {
    marks,
    target: target === null ? null : { lon: target.lon, lat: target.lat },
    targetPlace: aimed === null ? null : { kind: aimed.kind, lon: aimed.lon, lat: aimed.lat },
    names,
    edge: edge.map((thing) => ({ id: thing.id, lon: thing.lon, lat: thing.lat, name: name(thing), range: thing.far })),
    aim: target !== null ? { name: name(target), range: ranged ? target.far : undefined }
      : aimed !== null ? { name: name(aimed), stands: true, pass: aimed.pass } : null,
    hits: all.map((thing) => ({ id: thing.id, lon: thing.lon, lat: thing.lat })),
    pick: chosen === null ? null : {
      id: chosen.id, lon: chosen.lon, lat: chosen.lat, name: name(chosen), range: picked.flies && ownAt !== null ? chosen.far : undefined,
    },
    steps: stepsThrough(inFlight, onGround, ownAt, facts.radius),
    chosen: chosen === null ? null : { ...chosen, flies: picked.flies },
  };
}

/**
 * The row of the target. In flight: how far it is, the angle between the two planes and how far ahead it is. Standing
 * on the body: its next pass. null = no target on the map, or none to hold the vessel's path against.
 * @param {object|null} aim  aim of thingsNow()
 */
function aimRow(aim, source, ut) {
  if (aim === null) return null;
  if (aim.stands) return { row: "targetplace", targetName: aim.name, passIn: aim.pass?.in, passOff: aim.pass?.off };
  if (source === null || source.target === null) return null;
  return {
    row: "target",
    targetName: aim.name,
    targetRange: aim.range,
    relInc: planeAngle(source.own, source.target) / DEG,
    ahead: aheadOf(source.own, stateAt(source.own, ut).at, stateAt(source.target, ut).at),
  };
}

/** The row of the point: where it is, and the biome there. */
function pointRow() {
  const [pointLat, pointLatUnit] = sided(point.lat, "°N", "°S");
  const [pointLon, pointLonUnit] = sided(point.lon, "°E", "°W");
  // The biome of the point itself, not of a place near it.
  return { row: "point", pointLat, pointLatUnit, pointLon, pointLonUnit, pointBiome: biomeAt(point.lat, point.lon, 0) };
}

/**
 * The row of what is picked in flight, which comes before every other: the point, a vessel in flight, or a place.
 * @param {object|null} source  sourceNow(), null = the path of the vessel is not known
 * @returns {object} {} = nothing is picked
 */
function pickRow(source) {
  if (point !== null) return pointRow();
  if (pickNow === null) return {};
  const pickName = pickNow.name.slice(0, NAME_LETTERS);
  if (!pickNow.flies) return { row: "pickedplace", pickName, pickBiome: pickNow.biome };
  const other = pickNow.path;
  const angle = source === null ? undefined : planeAngle(source.own, other);
  // The cost by rule of thumb is one between two orbits that close.
  const closes = angle !== undefined && source.own.ecc < 1 && other.ecc < 1;
  return {
    row: "picked",
    pickName,
    pickInc: angle === undefined ? undefined : angle / DEG,
    pickDv: closes ? costToMeet(other.gm, source.own.sma, other.sma, angle) : undefined,
  };
}

/** The numbers of the passes of a picked place or of the point, by their names: the s until each and the m it runs past. */
function seenNow(flight, ut, radius) {
  const passes = flight?.path.passes ?? [];
  const numbers = {};
  SEEN_NAMES.forEach(([wait, off], i) => {
    numbers[wait] = passes[i] === undefined ? undefined : passes[i].ut - ut;
    numbers[off] = passes[i] === undefined ? undefined : passes[i].off * radius;
  });
  return numbers;
}

/** The path of the target while it flies round this body on an orbit that comes round. null = no such target. */
function orbitingTarget(facts) {
  const target = targetPath(facts);
  return target !== null && comesRound(target.sma, target.ecc, facts.soi) ? target : null;
}

/**
 * The track of a target in orbit for a vessel that stands: as many laps from now on as the Orbits keys say, cut where it
 * meets the ground, and the rings on the first.
 * @param {boolean} worded  the rings have their minutes
 * @returns {{lines: number[][][], rings: object[], whole: boolean}} lines: the places of each lap, one line through all
 *   of them. rings: as ringsOf() has them, on the line "target". whole: the first lap is flown to its end
 */
function targetAhead(target, facts, spin, ut, worded) {
  const lap = TURN / target.n;
  const hit = groundMeet(target, spin, ut, ut + orbits * lap, surfaceOf(facts));
  const lines = [];
  let near;
  for (let i = 0; i < orbits; i += 1) {
    const from = ut + i * lap;
    const to = Math.min(from + lap, hit ?? Infinity);
    if (!(to > from)) break;
    const places = trackOf(target, spin, from, to, near);
    near = places[places.length - 1][0];
    lines.push(places);
  }
  const end = Math.min(ut + lap, hit ?? Infinity) - RING_CLEAR_S;
  const rings = ringsOn(ut, end, ut + RINGS_AHEAD_S, lap, false).slice(0, RINGS_MOST)
    .map((ring) => ({ at: ring.at, minutes: worded && ring.minutes, line: "target" }));
  return { lines, rings, whole: hit === undefined || hit >= ut + lap };
}

/**
 * The launch from a pad into the plane of the target (standpoint.js): when the pad is next under that plane, and the
 * heading to steer then.
 * @returns {{pad: object, numbers: object}} pad: heading, and cross, the place on the latitude of the pad where the
 *   plane crosses now, with east, how far east of the pad that is, degrees. numbers: planeIn (s), planeTurn (the degrees
 *   the body turns until then) and heading
 */
function launchInto(target, facts, spin, place, ut) {
  const plane = planeOver(target.normal, spin, place, ut);
  // The speed of a round orbit at the ground stands for that of a low orbit: 0.2 degrees of heading apart at Kerbin.
  const heading = facts.radius === undefined ? plane.heading
    : steerFor(plane.heading, place.lat, Math.sqrt(facts.gm / facts.radius), facts.radius, spin.period);
  const east = spin.period < 0 ? -plane.turn : plane.turn;
  return {
    pad: { heading, cross: { lon: fold(place.lon + east), lat: place.lat, east } },
    numbers: { planeIn: plane.wait, planeTurn: plane.turn, heading },
  };
}

/**
 * The next pass of the target over a vessel that stands: the ring in which the vessel has it over its horizon, the
 * stretch of its track inside that ring, and its course where it is closest.
 * @returns {{ring: number[][]|null, pass: object|null, numbers: object}} pass: ut, seen (the places of the stretch) and
 *   course, null = none on the next laps. numbers: overIn (s), overOff (m over the ground) and heading
 */
function passOverhead(target, facts, spin, place, ut) {
  if (facts.radius === undefined) return { ring: null, pass: null, numbers: {} };
  const legs = [{ path: target, from: ut, to: ut + PASS_LAPS * TURN / target.n }];
  const { passes, far } = passesOf(legs, spin, place, facts.radius, 1);
  const ring = far === undefined ? null : ringRound(place, Math.acos(Math.min(facts.radius / far, 1)));
  const [pass] = passes;
  if (pass === undefined) return { ring, pass: null, numbers: {} };
  const course = courseAt(target, spin, pass.ut);
  return {
    ring,
    pass: { ut: pass.ut, seen: trackOf(target, spin, pass.from, pass.to), course },
    numbers: { overIn: pass.ut - ut, overOff: pass.off * facts.radius, heading: course },
  };
}

/** The track of a picked vessel for one lap, as in flight: none for the target and for one that does not come round. */
function pickedAhead(facts, spin, ut, target) {
  const { path } = pickNow;
  if (spin === null || path === target || !comesRound(path.sma, path.ecc, facts.soi)) return null;
  const lap = ut + TURN / path.n;
  return trackOf(path, spin, ut, groundMeet(path, spin, ut, lap, surfaceOf(facts)) ?? lap);
}

/**
 * What the map shows while the vessel stands, beside the things on it, and the lower row. One row, the first that
 * applies: the point, what is picked, the target in orbit, the target on the ground.
 * @param {boolean} onPad  the vessel has not left its pad or runway
 * @param {object|null} target  orbitingTarget()
 * @param {object} things  thingsNow()
 * @returns {{map: object, row: object}} map: look ("pad", "overhead" or "near"), targetTrack, more and rings (the laps of
 *   the target and their rings), head (orbit 1 has its arrow head), pad (launchInto()), ring and pass (passOverhead()),
 *   way (wayTo() what is picked, with its place), pickTrack, and trail: the stretches of the way driven with their count
 */
function standNow(facts, spin, place, ut, onPad, target, things) {
  const ahead = target === null ? null : targetAhead(target, facts, spin, ut, onPad);
  // The stretch of the way that grows ends where the vessel is.
  const driven = way.open ? [...way.lines.slice(0, -1), [...way.lines[way.lines.length - 1], [place.lon, place.lat]]] : way.lines;
  const map = {
    ut,
    look: target === null ? "near" : onPad ? "pad" : "overhead",
    targetTrack: ahead?.lines[0] ?? null,
    more: ahead?.lines.slice(1) ?? [],
    rings: ahead?.rings ?? [],
    head: ahead?.whole === true,
    target: things.target,
    pad: null,
    ring: null,
    pass: null,
    way: null,
    pickTrack: null,
    trail: { lines: driven, count: way.count },
  };
  let row = { row: "none" };
  const targetName = things.aim?.name;
  if (target !== null && onPad) {
    const launch = launchInto(target, facts, spin, place, ut);
    map.pad = launch.pad;
    row = { row: "pad", targetName, ...launch.numbers };
  } else if (target !== null) {
    const over = passOverhead(target, facts, spin, place, ut);
    map.ring = over.ring;
    map.pass = over.pass;
    row = { row: "overhead", targetName, ...over.numbers };
  } else if (things.targetPlace !== null && facts.radius !== undefined) {
    const to = wayTo(place, things.targetPlace, facts.radius);
    row = { row: "targetstand", targetName, wayBearing: to.bearing, wayDist: to.far };
  }

  const pickName = pickNow?.name.slice(0, NAME_LETTERS);
  const to = point ?? (pickNow !== null && !pickNow.flies ? pickNow : null);
  if (to !== null && facts.radius !== undefined) map.way = { lon: to.lon, lat: to.lat, ...wayTo(place, to, facts.radius) };
  if (point !== null) row = pointRow();
  else if (pickNow !== null && !pickNow.flies) row = { row: "standplace", pickName, wayBearing: map.way?.bearing, wayDist: map.way?.far };
  else if (pickNow !== null) {
    map.pickTrack = pickedAhead(facts, spin, ut, target);
    row = { row: "pickedalone", pickName };
  }
  return { map, row };
}

/**
 * Follows the way driven: a new place when the vessel has gone far enough over the ground, and a new stretch after a
 * flight, at another vessel, and after the window was off the screen. At another body it starts empty.
 */
function followWay(body, stands, place) {
  if (body !== way.body) way = { body, lines: [], count: 0, apart: WAY_APART, open: false };
  if (!stands) {
    way.open = false;
    return;
  }
  const line = way.open ? way.lines[way.lines.length - 1] : null;
  const [lon, lat] = line === null ? [0, 0] : line[line.length - 1];
  const gone = line === null ? Infinity : angleBetween(toward(place), toward({ lon, lat }));
  if (gone < way.apart) return;
  if (gone > WAY_JUMP) way.lines.push([[place.lon, place.lat]]);
  else line.push([place.lon, place.lat]);
  way.open = true;
  way.count += 1;
  if (way.count <= WAY_MOST) return;
  // Too many places: every second one goes, the ends of each stretch stay, and from now on they come half as often.
  way.lines = way.lines.map((places) => places.filter((_, i) => i % 2 === 0 || i === places.length - 1));
  way.count = way.lines.reduce((sum, places) => sum + places.length, 0);
  way.apart *= 2;
}

/** The m the drawing has numbers for, by their names: to the names that carry a range, and along the edge of a full sky. */
function rangesOf(things) {
  const ranged = things.names.filter((name) => name.ranged);
  return Object.fromEntries([
    ...RANGE_NAMES.map((field, i) => [field, ranged[i]?.range]),
    ...EDGE_RANGE_NAMES.map((field, i) => [field, things.edge[i]?.range]),
  ]);
}

/**
 * The keys of the bar, each "off" (it can be pressed), "on" or "gone", with the number of orbits and whether it counts.
 * Show: "gone" = the body has none of the kind, and counts: how many it has. Pick: waypointWord is what its last key reads.
 * @returns {object} a state per key. Those of Zoom are "gone" in flight: standing, minus goes up to the whole body and
 *   plus down to the closest step
 */
function keysNow() {
  const counts = live ? { ...flying?.counts, ...standing?.counts } : {};
  // A waypoint of the player's own is picked: the key under SET TGT takes it away.
  const ownPicked = pickNow?.kind === "waypoints" && pickNow.own;
  const free = live && pressed === null;
  const keys = {
    orbits,
    counting,
    "orbits-minus": counting && orbits > 1 ? "off" : "gone",
    "orbits-plus": counting && orbits < ORBITS_MOST ? "off" : "gone",
    counts,
    "step-back": live && steps.length > 0 ? "off" : "gone",
    "step-next": live && steps.length > 0 ? "off" : "gone",
    // The target cannot be made the target once more.
    "set-target": free && pickNow !== null && !pickNow.target && AIMED_KINDS.includes(pickNow.kind) ? "off" : "gone",
    // Without the plugin's list of places there is nobody to make a waypoint or to take one away.
    "set-waypoint": free && standing !== null && (point !== null || ownPicked) ? "off" : "gone",
    waypointWord: ownPicked ? DELETE_WORD : SET_WORD,
    "zoom-minus": stood && stepShown < ZOOMS[0][0] ? "off" : "gone",
    "zoom-plus": stood && stepShown > ZOOMS[ZOOMS.length - 1][0] ? "off" : "gone",
    "zoom-auto": !stood ? "gone" : zoom.auto ? "on" : "off",
  };
  for (const kind of KINDS) keys[`show-${kind}`] = !(counts[kind] > 0) ? "gone" : show[kind] ? "on" : "off";
  return keys;
}

/** Picks a thing of the lists by its id, null = lets go of what is picked. The point goes either way. */
function pick(id) {
  pickedId = id;
  point = null;
  pickedAt = listsBody;
}

/** Picks the thing after the picked one in the order of the step keys, or the one before it: past the last comes the first. */
function step(way) {
  const at = steps.indexOf(pickedId);
  const first = way > 0 ? 0 : steps.length - 1;
  pick(steps[at < 0 ? first : (at + way + steps.length) % steps.length]);
}

/** Asks the plugin to make the picked thing the target. The pick is let go once the pack names it as the target. */
function pressTarget() {
  telemetry.run([`${TARGET_ACTION}[${pickNow.id}]`]);
  pressed = { what: "target", id: pickNow.id, since: updates };
}

/**
 * Asks the plugin for a waypoint at the point, or to take the picked one away. A new waypoint is picked in place of the
 * point once the list of places has it, and waypoints are shown from now on, so it is seen.
 */
function pressWaypoint() {
  if (point === null) {
    telemetry.run([`${REMOVE_ACTION}[${pickNow.id}]`]);
    pressed = { what: "remove", id: pickNow.id, since: updates };
    return;
  }
  telemetry.run([`${ADD_ACTION}[${point.lat},${point.lon}]`]);
  pressed = { what: "add", since: updates, lat: point.lat, lon: point.lon, had: (standing?.things ?? []).map((thing) => thing.id) };
  show.waypoints = true;
}

/** Follows a press the game has not done yet: what it does to the pick once the plugin shows it done, and when it ends. */
function followPress() {
  if (pressed === null) return;
  const { what, id } = pressed;
  const places = listRead.places ? standing.things : null;
  if (what === "target" && telemetry.read(TARGET_KEY) === id) {
    if (pickedId === id) pick(null);
    pressed = null;
  } else if (what === "add" && places !== null) {
    const made = places.find((thing) => thing.kind === "waypoints" && thing.own && !pressed.had.includes(thing.id));
    if (made === undefined) return;
    // The point is still where the waypoint was made: the waypoint takes its place.
    if (point !== null && point.lat === pressed.lat && point.lon === pressed.lon) pick(made.id);
    pressed = null;
  } else if (what === "remove" && places !== null && !places.some((thing) => thing.id === id)) {
    pressed = null;
  }
  if (pressed !== null && updates - pressed.since > PRESS_WAITS) pressed = null;
}

/**
 * A click on a key of the window.
 * @param {string} name  "orbits-minus", "orbits-plus", "show-" and a kind, "step-back", "step-next", "set-target",
 *   "set-waypoint", "zoom-minus", "zoom-plus" or "zoom-auto"
 * @returns {boolean} true when the window shows something else now
 */
export function press(name) {
  const state = keysNow()[name];
  const kind = KINDS.find((one) => name === `show-${one}`);
  if (kind !== undefined) {
    if (state === "gone") return false;
    show[kind] = !show[kind];
    return true;
  }
  if (state !== "off") return false;
  if (name === "step-back" || name === "step-next") step(name === "step-next" ? 1 : -1);
  else if (name === "set-target") pressTarget();
  else if (name === "set-waypoint") pressWaypoint();
  else if (name === "zoom-auto") zoom.auto = true;
  else if (name === "zoom-minus" || name === "zoom-plus") pressZoom(name === "zoom-plus" ? 1 : -1);
  else orbits += name === "orbits-plus" ? 1 : -1;
  return true;
}

/** Sets Zoom a step closer or wider than the map shows now, and puts AUTO out. */
function pressZoom(closer) {
  const steps = ZOOMS.map(([across]) => across);
  zoom.step = steps[steps.indexOf(stepShown) + closer];
  zoom.auto = false;
}

/**
 * A click on the map.
 * @param {{id: string}|{point: true}|{lat: number, lon: number}|null} hit  what was hit: a thing by its id, the point, or
 *   a place on the ground, degrees. null = nothing that takes a click
 * @returns {boolean} true when the window shows something else now
 */
export function pickAt(hit) {
  if (hit === null || !live) return false;
  // A click on what is picked lets it go. One at a time: a thing takes the point away, and the point the thing.
  if (hit.id !== undefined) pick(hit.id === pickedId ? null : hit.id);
  else if (hit.point === true) point = null;
  else {
    pick(null);
    point = { lat: Number(clamp(hit.lat, -90, 90).toFixed(POINT_DECIMALS)), lon: Number(fold(hit.lon).toFixed(POINT_DECIMALS)) };
  }
  return true;
}

/**
 * What the picture needs to draw the paths between two updates: what the path is worked out from, and pathOf(), the path
 * of a flight between this update and the one before it.
 */
function blendOf(source, meetUt) {
  return {
    own: source.own,
    node: source.node,
    meetUt,
    pathOf: (own, node, at, meet) => flightOf(source, own, node, at, meet)?.path ?? null,
  };
}

/**
 * The view of the map for a vessel at a place, at the step of Zoom that holds what is wanted on it, and the ground of a
 * close one: viewNow() and closeNow().
 * @param {boolean} aimed  the vessel stands and has a target in orbit
 */
function viewAt(body, facts, stands, place, aimed, picked) {
  stepShown = stands ? stepNow(place, aimed, wantedPlaces(picked)) : WHOLE_VIEW.step;
  const view = viewNow(body, stands, place, stepShown);
  return { view, close: closeNow(body, facts, view) };
}

/** Where the vessel is as the upper row writes it, with the map idle and no row: what the window shows before the rest. */
function placeShown(lat, lon) {
  return {
    lat: lat === undefined ? undefined : Math.abs(lat),
    latUnit: lat === undefined ? "°" : lat >= 0 ? "°N" : "°S",
    lon: lon === undefined ? undefined : Math.abs(fold(lon)),
    lonUnit: lon === undefined ? "°" : fold(lon) >= 0 ? "°E" : "°W",
    map: IDLE,
    row: "none",
    keys: keysNow(),
  };
}

/**
 * Works out everything the TRACK window shows. computed.js calls it once per refresh.
 * @param {number|undefined} bodyIndex  the number of the body the vessel is at, undefined until it is found
 * @returns {object} one field per kfd.track. value. map and keys are for the pictures: map is IDLE without a vessel.
 *   In map: view is viewNow() with metres, the m a degree of latitude is long. close is closeNow(). stand is the map of
 *   standNow(), null in flight. point is the point, { lat, lon }, or null
 */
export function update(bodyIndex) {
  updates += 1;
  counting = false;
  live = false;
  stood = false;
  steps = [];
  pickNow = null;
  const [lat, lon] = [telemetry.number(LAT_KEY), telemetry.number(LON_KEY)];
  const body = telemetry.read(BODY_KEY);
  const facts = bodyFacts(body, bodyIndex);
  const shown = placeShown(lat, lon);
  if (lat === undefined || lon === undefined) return shown;

  live = true;
  followLists(body);
  const picked = followPick(body);
  const situation = telemetry.read(SITUATION_KEY);
  const type = telemetry.read(TYPE_KEY);
  const ut = telemetry.number(UT_KEY);
  // In flight the box is where the vessel is now. Standing it carries the game's word for what stands there.
  const stands = GROUNDED.includes(situation);
  const place = { lat, lon: fold(lon) };
  const ground = groundOf(body, facts);
  const spin = spinNow(facts);
  const aimed = stands && spin !== null && ut !== undefined ? orbitingTarget(facts) : null;
  stood = stands;
  const { view, close } = viewAt(body, facts, stands, place, aimed !== null, picked);
  const sun = sunNow(view);
  followWay(body, stands, place);
  const source = stands || spin === null ? null : sourceNow(body, facts, spin, situation, ut, sun, pickOf(picked, facts));
  const meetUt = source?.meet?.ut;
  const flight = source === null ? null : flightOf(source, source.own, source.node, ut, meetUt);
  // Standing, the Orbits keys count the laps of a target in orbit.
  counting = flight?.course.counts === true || aimed !== null;
  const ownAt = source === null ? null : stateAt(source.own, ut).at;
  const near = stands && aimed === null;
  const { steps: order, chosen, ...things } = thingsNow(facts, spin, ut, ownAt, place, flight?.legs ?? null, picked, near);
  steps = order;
  pickNow = chosen;
  const stand = stands ? standNow(facts, spin, place, ut, situation === PAD_SITUATION, aimed, things) : null;
  shown.map = {
    live: true,
    view: { ...view, metres: facts.radius === undefined ? undefined : facts.radius * DEG },
    ground,
    close,
    sun,
    vessel: { ...place, word: !stands ? "now" : typeof type === "string" ? type.toLowerCase() : "" },
    path: flight?.path ?? null,
    stand: stand?.map ?? null,
    things,
    point,
    source: flight === null ? null : blendOf(source, meetUt),
  };
  // One row, the first that applies. In flight the row of what is picked comes before the flight's own, whose numbers
  // stay for the words on the map. The plugin names the biome of one place at a time: the point's before that of Pe.
  const row = stand !== null ? stand.row : { ...rowNow(flight, ut, aimRow(things.aim, source, ut), point === null), ...pickRow(source) };
  const rows = { ...lightNow(flight, stands, sun, facts, place, ut), ...row, ...shiftNow(flight), ...caNow(flight, source, ut) };
  const picks = { ...seenNow(flight, ut, facts.radius), pickRange: things.pick?.range };
  return { ...shown, ...rows, ...picks, ...rangesOf(things), keys: keysNow() };
}
