// The plugin's packed keys: one text per window with many fields, split here into the names the page uses.
// telemetry.js asks Telemachus for the pack and hands the page the single names. The texts are built in plugin/KfdFlight.<Group>.cs.
// Why packed: every plugin key costs one thrown exception inside the game per update.

import { LAND_GRID_SIDE } from "./constants.js";

// What a field of a pack becomes, by its kind. Each sets its name in the update, or leaves it out: no data.
const number = setNumber;
// "" is a real answer here: there is no such thing now. Each pack says what that is.
const text = (update, name, field) => {
  update[name] = field ?? "";
};
const flag = (update, name, field) => {
  update[name] = field === "1";
};
// A grid of another size is no grid this page can read.
const grid = (update, name, field) => {
  if (field !== undefined && field.length === LAND_GRID_SIDE ** 2) update[name] = field;
};
const each = (kind, names) => names.map((name) => [name, kind]);

const PROP_KEY = "kfdp.prop";
// kfdp.res.LiquidFuel.amount and kfdp.res.LiquidFuel.max: one resource summed over the whole vessel, in the game's units.
const TANK_NAME = /^kfdp\.res\.(.+)\.(amount|max)$/;

// One entry per pack: its key, and its fields in the order the plugin writes them, split on ";", each with its kind.
// A new pack is one more entry, and nothing else in this file.
const PACKS = [
  // All numbers.
  {
    key: "kfdp.ascent",
    fields: each(number, [
      "kfdp.aero.drag", "kfdp.aero.lift", "kfdp.aero.aoa", "kfdp.launch.lat", "kfdp.launch.lon", "kfdp.launch.alt",
      "kfdp.heat.skin", "kfdp.heat.core", "kfdp.fx.scalar", "kfdp.fx.state",
    ]),
  },
  // The target's situation word, then canPlan (1 or 0). "" = no target, or the target is a body.
  {
    key: "kfdp.rndz",
    fields: [["kfdp.rndz.targetSituation", text], ["kfdp.rndz.canPlan", number]],
  },
  // All numbers but the last, the name of the target port's vessel: "" = no port is measured and none is locked.
  // What each one means: the comment at ReadDock in plugin/KfdFlight.Dock.cs.
  {
    key: "kfdp.dock",
    fields: [
      ...each(number, [
        "kfdp.dock.state", "kfdp.dock.x", "kfdp.dock.y", "kfdp.dock.z", "kfdp.dock.range",
        "kfdp.dock.pitch", "kfdp.dock.yaw", "kfdp.dock.roll", "kfdp.dock.closing",
      ]),
      ["kfdp.dock.name", text],
    ],
  },
  // canPlan (1 or 0), the counter of the last kfdp.plan.set the plugin took, then the nodes and the patches, each a list that
  // planNodes and planPatches below split. "" = no node, and no orbit to plan on.
  {
    key: "kfdp.plan",
    fields: [["kfdp.plan.canPlan", number], ["kfdp.plan.done", number], ["kfdp.plan.nodes", text], ["kfdp.plan.patches", text]],
  },
  // Three numbers, then five lists as texts, which powerKinds, powerParts, powerSwitches and powerStrip below split, then the
  // vessel's id as a text. "" = nothing aboard gives charge, takes it or can be switched. What each one means: the comment at
  // ReadPower in plugin/KfdFlight.Power.cs.
  {
    key: "kfdp.power",
    fields: [
      ...each(number, ["kfdp.power.ut", "kfdp.power.amount", "kfdp.power.capacity"]),
      ...each(text, [
        "kfdp.power.sources", "kfdp.power.loads", "kfdp.power.parts", "kfdp.power.switches", "kfdp.power.strip", "kfdp.power.vessel",
      ]),
    ],
  },
  // 22 numbers, then the cells of the slope grid as one text.
  // What each one means: the comment at ReadLand in plugin/KfdFlight.Land.cs.
  {
    key: "kfdp.land",
    fields: [
      ...each(number, [
        "kfdp.land.height", "kfdp.land.g", "kfdp.land.ahead", "kfdp.land.vRight", "kfdp.land.vAhead", "kfdp.land.aRight",
        "kfdp.land.aAhead", "kfdp.land.upX", "kfdp.land.upZ", "kfdp.land.gndX", "kfdp.land.gndZ", "kfdp.land.slope",
        "kfdp.land.downhill", "kfdp.land.legs", "kfdp.land.legsDown", "kfdp.land.limit", "kfdp.land.tip", "kfdp.land.siteRight",
        "kfdp.land.siteAhead", "kfdp.land.gridRange", "kfdp.land.gridEast", "kfdp.land.gridNorth",
      ]),
      ["kfdp.land.cells", grid],
    ],
  },
  // One text: the ground and the air of every body, which xferBodies below splits.
  // What it means: the comment at ReadXfer in plugin/KfdFlight.Xfer.cs.
  {
    key: "kfdp.xfer",
    fields: [["kfdp.xfer.bodies", text]],
  },
  // 18 numbers, the parts as one text (entryHeats below), the name of the target on the ground, the vessel the table is
  // for and what the chutes take (entryChutes below). What each means: at ReadEntry in plugin/KfdFlight.Entry.cs.
  {
    key: "kfdp.entry",
    fields: [
      ...each(number, [
        "kfdp.entry.tableId", "kfdp.entry.radius", "kfdp.entry.climb", "kfdp.entry.along", "kfdp.entry.spinUp",
        "kfdp.entry.spinAlong", "kfdp.entry.spinAcross", "kfdp.entry.mass", "kfdp.entry.drogue", "kfdp.entry.drogueSafe",
        "kfdp.entry.main", "kfdp.entry.mainSafe", "kfdp.entry.since", "kfdp.entry.entrySpeed", "kfdp.entry.entryAngle",
        "kfdp.entry.siteUp", "kfdp.entry.siteAlong", "kfdp.entry.siteAcross",
      ]),
      ["kfdp.entry.parts", text],
      ["kfdp.entry.site", text],
      ...each(number, ["kfdp.entry.seps", "kfdp.entry.judged", "kfdp.entry.judgedMass"]),
      ["kfdp.entry.lead", text],
      ["kfdp.entry.chuteLimits", text],
      ["kfdp.entry.leadEngine", number],
    ],
  },
  // The stage counter and the staging lock (1 or 0), then five lists as texts, which stageStages, stagePresses, stageEngines
  // and stageFalls below split. "" = none, and for stages, after and falls also: the game has no delta-v numbers.
  // What each one means: the comment at ReadStage in plugin/KfdFlight.Stage.cs.
  {
    key: "kfdp.stage",
    fields: [
      ...each(number, ["kfdp.stage.counter", "kfdp.stage.locked"]),
      ...each(text, ["kfdp.stage.stages", "kfdp.stage.presses", "kfdp.stage.lit", "kfdp.stage.after", "kfdp.stage.falls"]),
    ],
  },
  // The part count, the game time of the newest save in the event log in s, the numbers of the log and of the lists, how
  // many vessels are nearby, and the nearest as a text for statusNearest below. The log and the lists are the texts of
  // kfdp.status.log and kfdp.status.lists, for statusLog and statusLists. What each field means: plugin/KfdFlight.Status.cs.
  {
    key: "kfdp.status",
    fields: [
      ...each(number, ["kfdp.status.parts", "kfdp.status.saved", "kfdp.status.logId", "kfdp.status.listsId", "kfdp.status.near"]),
      ["kfdp.status.nearest", text],
    ],
  },
  // The game time of the reading in s, where the Sun stands overhead, the turn of the body, whether the body has ground,
  // the target's id, the numbers of the three long texts, and the place kfdp.track.biome named with its biome. The long
  // texts are split by trackGround, trackSky and trackPlaces below. What each field means: plugin/KfdFlight.Track.cs.
  {
    key: "kfdp.track",
    fields: [
      ...each(number, ["kfdp.track.ut", "kfdp.track.sunLat", "kfdp.track.sunLon", "kfdp.track.turn"]),
      ["kfdp.track.hasGround", flag],
      ["kfdp.track.target", text],
      ...each(number, [
        "kfdp.track.skyId", "kfdp.track.placesId", "kfdp.track.groundId", "kfdp.track.biomeLat", "kfdp.track.biomeLon",
      ]),
      ["kfdp.track.biome", text],
    ],
  },
  // Whether the game runs CommNet, then the five stops of the time warp that are on, in the order of Stop in
  // plugin/KfdKeys.cs, then the minutes before a burn its stop comes at. The text is built at ReadSetup in
  // plugin/KfdFlight.Setup.cs.
  {
    key: "kfdp.setup",
    fields: [
      ...each(flag, [
        "kfdp.setup.commNet", "kfdp.setup.stop.battery", "kfdp.setup.stop.soi", "kfdp.setup.stop.burn", "kfdp.setup.stop.target",
        "kfdp.setup.stop.alarm",
      ]),
      ["kfdp.setup.burnMinutes", number],
    ],
  },
  // Whether the save has science, the situation (0 landed to 5 space high), a digit per situation the body has, the biome,
  // the numbers of the two long texts, AUTO, AUTO SEND, whether a part stores results, the state of the sending, how far
  // it is, and the ids that are sent or wait. The long texts: sciKinds and sciResults below. plugin/KfdFlight.Sci.cs, ReadSci.
  {
    key: "kfdp.sci",
    fields: [
      ["kfdp.sci.game", flag],
      ["kfdp.sci.situation", number],
      ...each(text, ["kfdp.sci.has", "kfdp.sci.biome"]),
      ...each(number, ["kfdp.sci.kindsId", "kfdp.sci.resultsId"]),
      ...each(flag, ["kfdp.sci.auto", "kfdp.sci.autoSend", "kfdp.sci.storage"]),
      ...each(number, ["kfdp.sci.sending", "kfdp.sci.share"]),
      ["kfdp.sci.queue", text],
    ],
  },
  // The engine numbers, then one more field: the tanks, which readTanks splits. An empty thrust = the plugin had no engine
  // numbers, and the fields after it mean nothing. propellants "" = no engine on the vessel.
  {
    key: PROP_KEY,
    fields: [
      ...each(number, ["kfdp.engine.thrust", "kfdp.engine.thrustMax", "kfdp.engine.ignited", "kfdp.engine.flameout"]),
      ["kfdp.rcs.firing", flag],
      ["kfdp.engine.propellants", text],
    ],
    needsFirst: true,
    rest: readTanks,
  },
];

// Field order of one node and of one patch in the lists of kfdp.plan, split on ":". All numbers but body, the name of the body.
// What each one means: the comment at ReadPlan in plugin/KfdFlight.Plan.cs.
const PLAN_NODE_FIELDS = ["ut", "radial", "normal", "prograde", "burn", "stages"];
const PLAN_PATCH_FIELDS = [
  "body", "gm", "radius", "sma", "ecc", "inc", "lan", "argPe", "mean", "epoch", "start", "end", "ends", "node",
];

const packByName = new Map();
for (const pack of PACKS) {
  for (const [name] of pack.fields) packByName.set(name, pack.key);
}

/** The key to ask Telemachus for to get a name: the pack that carries it, or the name itself when it is a key of its own. */
export function keyFor(name) {
  if (TANK_NAME.test(name)) return PROP_KEY;
  return packByName.get(name) ?? name;
}

/**
 * Replaces the packs in an update by the single names they carry. An empty field = the name is left out: no data.
 * @param {Object} update            one update from Telemachus, changed in place
 * @param {Iterable<string>} names   every name the page wants now
 */
export function unpack(update, names) {
  for (const pack of PACKS) {
    const packed = update[pack.key];
    delete update[pack.key];
    // null = the plugin has nothing yet. It sleeps until asked, so the first update after a window opens is one.
    if (typeof packed !== "string") continue;

    const fields = packed.split(";");
    if (!(pack.needsFirst && fields[0] === "")) {
      pack.fields.forEach(([name, kind], at) => kind(update, name, fields[at]));
    }
    pack.rest?.(update, fields[pack.fields.length], names);
  }
}

/**
 * The tanks of kfdp.prop, "LiquidFuel:7920:7920,Oxidizer:9680:9680": name, amount, capacity. Every name the page wants of
 * a tank gets its number from there.
 */
function readTanks(update, field, names) {
  const tanks = new Map();
  for (const entry of (field ?? "").split(",")) {
    const [tank, amount, max] = entry.split(":");
    if (tank !== "") tanks.set(tank, { amount, max });
  }
  for (const name of names) {
    const match = TANK_NAME.exec(name);
    if (match === null) continue;
    const tank = tanks.get(match[1]);
    // Not in the list = no part holds it. -1 is what Telemachus sends for that on r.resource, and the page is built on it.
    if (tank === undefined) update[name] = -1;
    else setNumber(update, name, tank[match[2]]);
  }
}

/** The nodes of kfdp.plan.nodes: one object per node, a field per name of PLAN_NODE_FIELDS. An empty field is left out. */
export function planNodes(text) {
  return splitList(text, PLAN_NODE_FIELDS);
}

/** The patches of kfdp.plan.patches: one object per patch, a field per name of PLAN_PATCH_FIELDS. An empty field is left out. */
export function planPatches(text) {
  return splitList(text, PLAN_PATCH_FIELDS);
}

/**
 * The kinds of kfdp.power.sources or kfdp.power.loads, "solar:16.9,rtg:0.75": every kind that has a part aboard.
 * @returns {Map<string, number|undefined>} the kind's name to its rate in EC/s. undefined = aboard, and no data for the rate
 */
export function powerKinds(text) {
  const kinds = new Map();
  if (text === "") return kinds;
  for (const entry of text.split(",")) {
    const [kind, rate] = entry.split(":");
    // A small rate comes as "3.56E-05", which Number reads. Number("") is 0, so an empty rate is caught first.
    const number = rate === undefined || rate === "" ? NaN : Number(rate);
    kinds.set(kind, Number.isFinite(number) ? number : undefined);
  }
  return kinds;
}

/**
 * The part types of kfdp.power.parts, "solar:4:12.1:Gigantor XL Solar Array": every type of part behind a row.
 * @returns {{kind: string, count: number, rate: number|undefined, title: string}[]} count: the parts of the type aboard.
 *   rate in EC/s, undefined = no data. title: the part's name in the game
 */
export function powerParts(text) {
  if (text === "") return [];
  return text.split(",").map((entry) => {
    const [kind, count, rate, title] = entry.split(":");
    const number = rate === undefined || rate === "" ? NaN : Number(rate);
    return { kind, count: Number(count), rate: Number.isFinite(number) ? number : undefined, title: title ?? "" };
  });
}

/**
 * The rows of kfdp.power.switches, "lights:2:6": every kind with parts that can be switched.
 * @returns {Map<string, {on: number, count: number}>} the kind's name to how many such parts are on, and how many there are
 */
export function powerSwitches(text) {
  const kinds = new Map();
  if (text === "") return kinds;
  for (const entry of text.split(",")) {
    const [kind, on, count] = entry.split(":");
    kinds.set(kind, { on: Number(on), count: Number(count) });
  }
  return kinds;
}

/**
 * The entries of kfdp.power.strip, "arrays:4:0:2:0:0,antennas:1:0:0:0:0,auto:1".
 * @returns {Map<string, number[]>} the entry's name to the numbers behind it. arrays and antennas: how many can go out,
 *   cannot for a fairing, can come in, are out for good, are on the move. auto: 1 = AUTO ATM is on
 */
export function powerStrip(text) {
  const entries = new Map();
  if (text === "") return entries;
  for (const entry of text.split(",")) {
    const [name, ...numbers] = entry.split(":");
    entries.set(name, numbers.map(Number));
  }
  return entries;
}

/**
 * The bodies of kfdp.xfer.bodies, "0:16,1:101.325,1:0": one per body, in the order of the game's body numbers.
 * @returns {{surface: boolean, pressure: number}[]} surface: the body has ground to land on. pressure: its air at sea
 *   level in kPa, 0 without air
 */
export function xferBodies(text) {
  return splitList(text, ["surface", "pressure"]).map((body) => ({ surface: body.surface === 1, pressure: body.pressure ?? 0 }));
}

// Field order of the table kfdp.entry.table, split on ";", and of one part in its last field, split on ":", where
// FLOW_FIELDS follow once per heat Mach. What each means: at EntryTableText and WritePhysics in plugin/KfdFlight.Entry.cs.
const TABLE_NUMBERS = ["id", "body", "gm", "radius", "top", "step", "soi", "index"];
const PHYSICS_FIELDS = [
  "newtonTemp", "machTemp", "machTempPower", "blendFrom", "blendTo", "blendPower", "heatScale", "newtonDensityPower",
  "newtonBase", "newtonTotal", "newtonSpeedPower", "machFactor", "machDensityPower", "machSpeedPower", "bodyConvection",
  "turbulentFrom", "turbulentTo", "turbulentTimes", "areaFloor", "areaFrom", "areaTo", "space", "radiate", "convectShare",
  "conductScale",
];
const PART_FIELDS = [
  "id", "title", "skinMax", "skinMass", "coreMass", "area", "convect", "emit", "conduct", "lossRate", "lossExp", "lossFrom",
  "lossHeat", "lossMost",
];
const FLOW_FIELDS = ["exposed", "dragCoeff", "areaShare", "tempShare", "coeffShare"];

/**
 * The table of kfdp.entry.table: the body's air, the game's thermal numbers, the vessel's drag, and every part the flow
 * heats, as ui/fall.js takes it.
 * @returns {object|undefined} undefined for a text that is not a whole table
 */
export function entryTable(text) {
  const fields = text.split(";");
  if (fields.length !== TABLE_NUMBERS.length + 7) return undefined;
  const table = {};
  TABLE_NUMBERS.forEach((name, at) => {
    table[name] = name === "body" ? fields[at] : Number(fields[at]);
  });
  const [air, physics, reynolds, dragMachs, drag, heatMachs, parts] = fields.slice(TABLE_NUMBERS.length);
  const numbers = (list) => (list === "" ? [] : list.split(",").map(Number));

  // density:temperature:sound per sample. A body without air has no sample.
  const samples = air === "" ? [] : air.split(",").map((sample) => sample.split(":").map(Number));
  table.air = { density: samples.map((s) => s[0]), temperature: samples.map((s) => s[1]), sound: samples.map((s) => s[2]) };
  table.physics = {};
  numbers(physics).forEach((value, at) => {
    table.physics[PHYSICS_FIELDS[at]] = value;
  });
  const pairs = reynolds === "" ? [] : reynolds.split(",").map((pair) => pair.split(":").map(Number));
  table.reynolds = { at: pairs.map((pair) => pair[0]), times: pairs.map((pair) => pair[1]) };
  table.dragMachs = numbers(dragMachs);
  table.drag = numbers(drag);
  table.heatMachs = numbers(heatMachs);
  table.parts = parts === "" ? [] : parts.split(",").map((entry) => {
    const cells = entry.split(":");
    const part = { flow: [] };
    PART_FIELDS.forEach((name, at) => {
      // An empty ablator field reads 0: such a part loses none.
      part[name] = name === "title" ? cells[at] : Number(cells[at]);
    });
    for (let at = PART_FIELDS.length; at + FLOW_FIELDS.length <= cells.length; at += FLOW_FIELDS.length) {
      const flow = {};
      FLOW_FIELDS.forEach((name, index) => {
        flow[name] = Number(cells[at + index]);
      });
      part.flow.push(flow);
    }
    return part;
  });
  return table;
}

/**
 * The parts of kfdp.entry.parts, "1410:298:187.5,612:301:": every part of the table as it is now, in the table's order.
 * @returns {({skin: number, core: number, ablator: number}|undefined)[]} temperatures in K, ablator in units and 0 on a
 *   part that loses none. undefined for a part that is gone
 */
export function entryHeats(text) {
  if (text === "") return [];
  return text.split(",").map((entry) => {
    if (entry === "") return undefined;
    const [skin, core, ablator] = entry.split(":").map(Number);
    return { skin, core, ablator };
  });
}

/**
 * The chute limits of kfdp.entry.chuteLimits, "1140:1:1.5:1.75:1,618:1:1.5:1.75:1": the drogues, then the mains.
 * @returns {(object|undefined)[]} per kind { safe, base, power, scale, fade }: safe in K, the temperature of the flow up
 *   to which the game calls that kind safe, and the chute's four numbers for that temperature. undefined for a kind
 *   with none stowed or armed
 */
export function entryChutes(text) {
  return text.split(",").map((entry) => {
    const numbers = entry.split(":").map(Number);
    if (entry === "" || numbers.length !== 5 || !numbers.every(Number.isFinite)) return undefined;
    const [safe, base, power, scale, fade] = numbers;
    return { safe, base, power, scale, fade };
  });
}

// Field order of one stage in the list of kfdp.stage.stages, split on ":". All numbers but fuel.
const STAGE_NUMBER_FIELDS = ["n", "dvNow", "dvVac", "twr", "burn", "m0", "m1"];

/**
 * The stages of kfdp.stage.stages, "2:1875:1935:2:71:206.09:110.09:LiquidFuel+Oxidizer,1:...": one per stage of the game's
 * delta-v list, the highest number first.
 * @returns {object[]} per stage n, dvNow and dvVac in m/s, twr, burn in s, m0 and m1 in t, and fuel: the names of the
 *   resources its engines burn. A number the plugin left empty is missing: no data
 */
export function stageStages(text) {
  if (text === "") return [];
  return text.split(",").map((entry) => {
    const fields = entry.split(":");
    const stage = { fuel: (fields[STAGE_NUMBER_FIELDS.length] ?? "").split("+").filter((name) => name !== "") };
    STAGE_NUMBER_FIELDS.forEach((name, at) => setNumber(stage, name, fields[at]));
    return stage;
  });
}

/**
 * The presses of kfdp.stage.presses, "2:il,1:s,0:c": one per press of the stage key to come, the next one first.
 * @returns {{n: number, kinds: string}[]} n: the stage the press fires. kinds: a letter for each thing it does, out of
 *   i (ignites), s (separates), f (fairing), c (chutes), l (launch clamps)
 */
export function stagePresses(text) {
  if (text === "") return [];
  return text.split(",").map((entry) => {
    const [n, kinds] = entry.split(":");
    return { n: Number(n), kinds: kinds ?? "" };
  });
}

/**
 * The engines of kfdp.stage.lit or kfdp.stage.after, "Mainsail:1,Skipper:4": by name, the strongest first.
 * @returns {{name: string, count: number}[]}
 */
export function stageEngines(text) {
  if (text === "") return [];
  return text.split(",").map((entry) => {
    const [name, count] = entry.split(":");
    return { name, count: Number(count) };
  });
}

/**
 * What falls at the next press, kfdp.stage.falls, "engine:Thumper:4,tank::2".
 * @returns {{kind: string, name: string, count: number}[]} kind: engine, or tank, which has no name
 */
export function stageFalls(text) {
  if (text === "") return [];
  return text.split(",").map((entry) => {
    const [kind, name, count] = entry.split(":");
    return { kind, name, count: Number(count) };
  });
}

/**
 * The event log of kfdp.status.log, "214;8125:liftoff:LaunchPad:1,8101:save.auto::1": its number, then a line per event,
 * the newest first.
 * @returns {{id: number, lines: {ut: number, what: string, name: string, count: number}[]}} ut: the game time in whole
 *   s. what: the code of the event. name: what it is about, "" for none. count: how many of the same in that moment
 */
export function statusLog(text) {
  const cut = text.indexOf(";");
  const list = text.slice(cut + 1);
  const lines = list === "" ? [] : list.split(",").map((entry) => {
    const [ut, what, name, count] = entry.split(":");
    return { ut: Number(ut), what: what ?? "", name: name ?? "", count: Number(count) };
  });
  // A line without a time does not read: it is left out, and the rest of the log stays.
  return { id: Number(text.slice(0, cut)), lines: lines.filter((line) => Number.isFinite(line.ut)) };
}

/**
 * The nearest vessels of kfdp.status, "Mun Base 1:240,Ore Rover 2:1210": the nearest first.
 * @returns {{name: string, m: number}[]} m: how far the vessel is, in whole m
 */
export function statusNearest(text) {
  return entriesOf(text).map(([name, m]) => ({ name, m: Number(m) })).filter((vessel) => Number.isFinite(vessel.m));
}

/**
 * The lists of kfdp.status.lists, "7;1;1;Mun Relay 2;KSC;1110000000;Bob Kerman:3:Scientist:Mk1 Lander Can;panel:OX-STAT;1:2:Toggle Panels":
 * the number, then comm;home;relays;station;sas;crew;broken;keys.
 * @returns {object} comm: false = the game runs no CommNet. home: true = the vessel has a path home, false = none,
 *   undefined = it has no connection. relays: the relays of that path by name, from the vessel on. station: the ground
 *   station it ends at, "" = none. sas: per mode of the game whether the vessel can hold it. crew: the kerbals aboard,
 *   level 0 to 5. broken: the broken parts, kind "" = none of the kinds the plugin names. keys: per name of action on a
 *   key how many actions of that name the key fires, key = "1" to "10" or "abort"
 */
export function statusLists(text) {
  const [id, comm, home, relays, station, sas, crew, broken, keys] = text.split(";");
  return {
    id: Number(id),
    comm: comm !== "0",
    home: home === "1" ? true : home === "0" ? false : undefined,
    relays: (relays ?? "") === "" ? [] : relays.split(","),
    station: station ?? "",
    sas: [...(sas ?? "")].map((digit) => digit === "1"),
    crew: entriesOf(crew).map(([name, level, job, part]) => ({ name, level: Number(level), job: job ?? "", part: part ?? "" })),
    broken: entriesOf(broken).map(([kind, part]) => ({ kind, part: part ?? "" })),
    keys: entriesOf(keys).map(([key, count, name]) => ({ key, count: Number(count), name: name ?? "" })),
  };
}

/**
 * The grid of the ground of kfdp.track.ground, "3;Kerbin;-90;-180;90;180;2;30,30,-412,...": its number, the body, the
 * south-west corner in degrees, the cells to the north and to the east, the degrees per cell, then the heights.
 * @returns {object} id, body, south, west, rows, cols, step, and heights: the ground at the middle of each cell in whole
 *   m over sea level, the rows from south to north and each from west to east. NaN = the game gave none
 */
export function trackGround(text) {
  const [id, body, south, west, rows, cols, step, heights] = text.split(";");
  return {
    id: Number(id),
    body: body ?? "",
    south: Number(south),
    west: Number(west),
    rows: Number(rows),
    cols: Number(cols),
    step: Number(step),
    heights: (heights ?? "").split(",").map((height) => (height === "" ? NaN : Number(height))),
  };
}

// The numbers of an orbit in kfdp.track.sky, in the order the plugin writes them behind the name of a vessel.
const SKY_ORBIT_FIELDS = ["sma", "ecc", "inc", "lan", "argPe", "mean", "epoch"];

/**
 * The vessels in flight of kfdp.track.sky, "4;17:7:Tug 7:700000:0.01:0.2:20:140:1.2:5000,18:0:...": the number of the
 * text, then per vessel its id, the game's number for its type, its name and its orbit as a patch of kfdp.plan has one.
 * @returns {{id: number, vessels: object[]}} per vessel id (a text), type, name and orbit: sma in m, ecc, inc, lan and
 *   argPe in degrees, mean in rad at the game time epoch. A vessel with a number missing is left out
 */
export function trackSky(text) {
  const [id, list] = text.split(";");
  const vessels = [];
  for (const [vessel, type, name, ...numbers] of entriesOf(list)) {
    const orbit = {};
    SKY_ORBIT_FIELDS.forEach((field, at) => setNumber(orbit, field, numbers[at]));
    const whole = Object.keys(orbit).length === SKY_ORBIT_FIELDS.length;
    if (whole && (type ?? "") !== "") vessels.push({ id: vessel, type: Number(type), name: name ?? "", orbit });
  }
  return { id: Number(id), vessels };
}

/**
 * What stands on the body of kfdp.track.places, "9;31:12:First Flag:28.1:20.5:Highlands:,<32 hex digits>:w:KSC:-0.05:-74.6:Shores:0":
 * the number of the text, then per place its id, its kind, its name, where it is, its biome and whose it is.
 * @returns {{id: number, places: object[]}} per place id (a text), kind (the game's number for the type of a vessel, or
 *   "w" for a waypoint), name, lat and lon in degrees, biome (the game's name of it, "" = none), and own: a waypoint of
 *   the player's own
 */
export function trackPlaces(text) {
  const [id, list] = text.split(";");
  const places = [];
  for (const [place, kind, name, lat, lon, biome, own] of entriesOf(list)) {
    const spot = {};
    setNumber(spot, "lat", lat);
    setNumber(spot, "lon", lon);
    if (spot.lat === undefined || spot.lon === undefined) continue;
    places.push({ id: place, kind: kind === "w" ? kind : Number(kind), name: name ?? "", ...spot, biome: biome ?? "", own: own === "1" });
  }
  return { id: Number(id), places };
}

// A kind of kfdp.sci.kinds has this many fields before its cells, a cell has three, and there is a cell per situation.
const KIND_FIELDS = 12;
const CELL_FIELDS = 3;
const SCI_SITUATIONS = 6;

/**
 * The experiments on board of kfdp.sci.kinds, "4;crewReport:Crew Report:1:0:0:0:1:run:1:0:1.5:1.5:1:0:1:1:0:1:...": its
 * number, then per kind id:title:count:used:once:out:switch:can:gain:board:home:send and left:held:biome per situation.
 * @returns {{id: number, kinds: object[]}} per kind what the comment at ReadSci in plugin/KfdFlight.Sci.cs names.
 *   switchOn: undefined = the kind has no switch. home, sent: science points, undefined = it does not work here. cells:
 *   left and held 0 to 1, left undefined = it does not work there. A kind without an id or a count is left out
 */
export function sciKinds(text) {
  const [id, list] = text.split(";");
  const kinds = [];
  for (const fields of entriesOf(list)) {
    const [kindId, title, count, used, once, out, switchOn, can, gain, board, home, sent] = fields;
    const kind = {
      id: kindId, title: title ?? "", once: once === "1", out: out === "1", can: can ?? "", gain: gain === "1", board: board === "1",
      switchOn: switchOn === "1" ? true : switchOn === "0" ? false : undefined, cells: [],
    };
    setNumber(kind, "count", count);
    setNumber(kind, "used", used);
    setNumber(kind, "home", home);
    setNumber(kind, "sent", sent);
    for (let at = KIND_FIELDS; at < KIND_FIELDS + SCI_SITUATIONS * CELL_FIELDS; at += CELL_FIELDS) {
      const cell = { biome: fields[at + 2] === "1" };
      setNumber(cell, "left", fields[at]);
      setNumber(cell, "held", fields[at + 1]);
      kind.cells.push(cell);
    }
    if (kindId !== "" && kind.count !== undefined) kinds.push(kind);
  }
  return { id: Number(id), kinds };
}

/**
 * The results on board of kfdp.sci.results, "7;12:crewReport:Crew Report:Mun:0:East Crater:1:20:20:1:0": its number, then
 * per result id:kind:title:body:situation:biome:keeps:home:send:then:at.
 * @returns {{id: number, results: object[]}} per result id (a text), kind and title of its experiment, body, situation
 *   (0 landed to 5 space high, undefined = not known) and biome where it was made, keeps (0 to 1), home and sent in
 *   science points, toSend (true = its pick is SEND) and at: 0 in the storage, 1 in its experiment, 2 the antenna has it
 */
export function sciResults(text) {
  const [id, list] = text.split(";");
  const results = [];
  for (const [resultId, kind, title, body, situation, biome, keeps, home, sent, toSend, at] of entriesOf(list)) {
    const result = { id: resultId, kind: kind ?? "", title: title ?? "", body: body ?? "", biome: biome ?? "", toSend: toSend === "1" };
    setNumber(result, "situation", situation);
    setNumber(result, "keeps", keeps);
    setNumber(result, "home", home);
    setNumber(result, "sent", sent);
    setNumber(result, "at", at);
    if (resultId !== "") results.push(result);
  }
  return { id: Number(id), results };
}

// "a:b,a:b" as texts: an entry per comma, a field per colon. A missing or empty text has no entries.
function entriesOf(text) {
  return (text ?? "") === "" ? [] : text.split(",").map((entry) => entry.split(":"));
}

// "a:b,a:b": an entry per comma, a field per colon.
function splitList(text, names) {
  if (text === "") return [];
  return text.split(",").map((entry) => {
    const fields = entry.split(":");
    const item = {};
    names.forEach((name, at) => {
      if (name === "body") item.body = fields[at];
      else setNumber(item, name, fields[at]);
    });
    return item;
  });
}

// Number("") is 0, so an empty field is left out: no data, not a 0.
function setNumber(update, name, field) {
  if (field === undefined || field === "") return;
  const number = Number(field);
  if (Number.isFinite(number)) update[name] = number;
}
