// The model of the STAGE window: reads the plugin's pack kfdp.stage and says what the window shows: the rows Now, Press and
// After of its table, the delta-v of the vessel, and the stages and presses the bar is drawn from. No drawing: stagebar.js
// draws from what update() hands out. Needs the plugin's pack kfdp.stage: without it the window has no data.

import * as telemetry from "./telemetry.js";
import { DV_CAUTION, PAUSED_KEY } from "./constants.js";
import { stageEngines, stageFalls, stagePresses, stageStages } from "./packs.js";

// The pack kfdp.stage by its fields (packs.js). What each one means: at ReadStage and StageText in
// plugin/KfdFlight.Stage.cs.
const COUNTER_KEY = "kfdp.stage.counter";
// 1 while the player has locked staging (Alt+L), else 0.
const LOCKED_KEY = "kfdp.stage.locked";
const STAGES_KEY = "kfdp.stage.stages";
const PRESSES_KEY = "kfdp.stage.presses";
const LIT_KEY = "kfdp.stage.lit";
const AFTER_KEY = "kfdp.stage.after";
const FALLS_KEY = "kfdp.stage.falls";
// 0 to 1. Behind the antenna gate: without an antenna it sends the p.paused number.
const THROTTLE_KEY = "f.throttle";

/** Every key the window reads. computed.js subscribes to them while the window is shown. */
export const KEYS = [COUNTER_KEY, LOCKED_KEY, STAGES_KEY, PRESSES_KEY, LIT_KEY, AFTER_KEY, FALLS_KEY, THROTTLE_KEY];

// The engines of a row have room for this many characters at 18 px, and what falls for this many at 16 px.
const ENGINES_CHARS = 34;
const FALLS_CHARS = 34;
// An engine whose title has no word in quotes comes as its whole title: its first word is shown, cut to this length.
const TITLE_CHARS = 8;
// Under this mass, t, what falls would read 0.00: nothing falls.
const FALLS_FROM_T = 0.005;

// The letter the pack has for each thing a press can do, by the name of its lamp.
const LAMPS = { ignite: "i", separate: "s", fairing: "f", chutes: "c", clamps: "l" };

// Which tank colours a stage has by what it burns, in the order they win when its engines burn several, as PROP's main
// tank. LiquidFuel and Oxidizer together are both colours and beat all of these.
const FUEL_LOOKS = [["LiquidFuel", "fu"], ["SolidFuel", "sf"], ["XenonGas", "xe"], ["MonoPropellant", "mp"]];

// What update() hands back without data: every field undefined.
const NOTHING = {};

/** An engine's name as the rows write it: "Swivel", "Swivel x3". */
function engineWord({ name, count }) {
  const short = name.includes(" ") ? name.split(" ")[0].slice(0, TITLE_CHARS) : name;
  return count === 1 ? short : `${short} x${count}`;
}

/** As many of the words as the room takes, with "+2" for those left out. "" for no words. */
function wordsThatFit(words, room) {
  for (let keep = words.length; keep > 0; keep -= 1) {
    const rest = words.length - keep;
    const text = words.slice(0, keep).join(", ") + (rest > 0 ? `, +${rest}` : "");
    if (text.length <= room) return text;
  }
  return words.length === 0 ? "" : `+${words.length}`;
}

/** What falls at the next press, in words: the engines by name, or the tanks when no engine falls. */
function fallsText(falls) {
  const engines = falls.filter((item) => item.kind === "engine");
  const tanks = falls.filter((item) => item.kind === "tank").map(({ count }) => ({ name: "tank", count }));
  return wordsThatFit((engines.length > 0 ? engines : tanks).map(engineWord), FALLS_CHARS);
}

/** The tank colours of a stage: "fuox", "fu", "sf", "xe", "mp", or "other" for a stage that burns none of them. */
function fuelLook(fuel) {
  if (fuel.includes("LiquidFuel") && fuel.includes("Oxidizer")) return "fuox";
  return FUEL_LOOKS.find(([name]) => fuel.includes(name))?.[1] ?? "other";
}

/** The burn time of a stage in s. */
function burnOf(stage, dv) {
  if (stage?.burn === undefined || dv === undefined) return undefined;
  // HACK: with no delta-v left the game reports 5 s of burn time and stays there (seen in the game). 0 s is shown.
  return dv <= 0 ? 0 : stage.burn;
}

/**
 * The mass that falls at a press, t: the vessel at the end of the stage before the press, less the vessel at the start
 * of the stage the press starts. undefined where nothing falls, or the game's list has no stage before the press.
 */
function fallsMass(before, next) {
  if (before?.m0 === undefined || next?.m0 === undefined) return undefined;
  // A stage without an engine comes with an end mass of 0 once a stage has fired (seen in the game): nothing burns in
  // it, so it ends as heavy as it starts.
  const mass = (before.m1 > 0 ? before.m1 : before.m0) - next.m0;
  return mass >= FALLS_FROM_T ? mass : undefined;
}

/** The state of the TWR after the next press: "caution" while the vessel stands on the ground and it reads under 1.00. */
function liftState(twr, grounded) {
  if (twr === undefined) return undefined;
  return grounded === true && Math.round(twr * 100) < 100 ? "caution" : "normal";
}

/** The state of the delta-v of the vessel, by PROP's limits. */
function totalState(total) {
  if (total <= 0) return "warning";
  return total < DV_CAUTION ? "caution" : "normal";
}

/** The tag of the row After: "off" with no engine lit after the press, else "idle" with the throttle at 0 and "run" above it. */
function tagAfter(after, throttle) {
  if (after.length === 0) return "off";
  if (throttle === undefined) return undefined;
  return throttle > 0 ? "run" : "idle";
}

/** The four numbers of a row of the table for one stage: delta-v in m/s, TWR, burn time in s and start mass in t. */
function rowNumbers(stage) {
  return { dv: stage?.dvNow, twr: stage?.twr, burn: burnOf(stage, stage?.dvNow), m0: stage?.m0 };
}

/**
 * What the bar is drawn from: the stages in the order they burn and the presses to come.
 * @param {object[]} stages  the game's list, the highest number first
 * @param {number} counter   the game's stage counter: the stage that burns has this number, the next press starts the
 *   one under it. Those two count in the air the vessel is in now, every later stage in vacuum
 * @param {boolean} locked  the player has locked staging
 * @returns {object} stages: per stage n, dv in m/s, its fuel look and whether it burns. presses: per press n, kinds,
 *   burnt, how many of the stages have burnt out before it, and falls, the t that fall at it, undefined for none.
 *   total: the sum of the whole numbers the stages read, so the bar and its total agree
 */
function barOf(stages, presses, counter, locked) {
  const parts = stages.map((stage) => ({
    n: stage.n,
    dv: Math.max(0, (stage.n >= counter - 1 ? stage.dvNow : stage.dvVac) ?? 0),
    look: fuelLook(stage.fuel),
    burning: stage.n === counter,
  }));
  const stageOf = (n) => stages.find((stage) => stage.n === n);
  return {
    live: true,
    locked,
    stages: parts,
    presses: presses.map((press) => ({
      ...press,
      burnt: parts.filter((part) => part.n > press.n).length,
      falls: fallsMass(stageOf(press.n + 1), stageOf(press.n)),
    })),
    total: parts.reduce((sum, part) => sum + Math.round(part.dv), 0),
  };
}

/**
 * Works out everything the STAGE window shows. computed.js calls it once per refresh.
 * @param {boolean|undefined} grounded  true while the vessel stands on the ground or floats, undefined = not known
 * @returns {object} one field per kfd.stage. value. Every field undefined = no data
 */
export function update(grounded) {
  const counter = telemetry.number(COUNTER_KEY);
  const texts = [STAGES_KEY, PRESSES_KEY, LIT_KEY, AFTER_KEY, FALLS_KEY].map((key) => telemetry.read(key));
  if (counter === undefined || texts.some((text) => typeof text !== "string")) return NOTHING;

  const stages = stageStages(texts[0]);
  const presses = stagePresses(texts[1]);
  const lit = stageEngines(texts[2]);
  const after = stageEngines(texts[3]);
  // An empty list of stages: the game has no delta-v numbers, and what burns after the press and what falls are not known.
  const known = stages.length > 0;
  const burning = stages.find((stage) => stage.n === counter);
  const next = stages.find((stage) => stage.n === counter - 1);
  // On the pad nothing burns yet, and the row Now reads the highest stage of the list, as PROP does.
  const now = rowNumbers(burning ?? stages[0]);
  const then = rowNumbers(next);
  const kinds = presses[0]?.kinds ?? "";
  const throttle = telemetry.read(PAUSED_KEY) === 0 ? telemetry.number(THROTTLE_KEY) : undefined;
  const locked = telemetry.number(LOCKED_KEY) === 1;
  const bar = known ? barOf(stages, presses, counter, locked) : undefined;

  const shown = {
    lit: wordsThatFit(lit.map(engineWord), ENGINES_CHARS),
    nowLook: lit.length > 0 ? "lit" : "none",
    nowDv: now.dv,
    nowTwr: now.twr,
    nowBurn: now.burn,
    nowM0: now.m0,
    some: presses.length > 0 ? "yes" : "no",
    press: presses[0]?.n,
    // With nothing left to stage the lock holds nothing back, and the row keeps its name.
    locked: locked && presses.length > 0 ? "yes" : "no",
    falls: known ? fallsText(stageFalls(texts[4])) : undefined,
    after: known ? wordsThatFit(after.map(engineWord), ENGINES_CHARS) : undefined,
    afterLook: known ? (after.length > 0 ? "lit" : "none") : undefined,
    afterTag: known ? tagAfter(after, throttle) : undefined,
    afterDv: then.dv,
    afterTwr: then.twr,
    afterTwrState: liftState(after.length > 0 ? then.twr : undefined, grounded),
    afterBurn: then.burn,
    afterM0: then.m0,
    total: bar?.total,
    totalState: bar === undefined ? undefined : totalState(bar.total),
    bar,
  };
  for (const [lamp, letter] of Object.entries(LAMPS)) shown[lamp] = kinds.includes(letter) ? "on" : "off";
  return shown;
}
