// A fall through the air of a body as numbers: the path the drag bends, and what the flow does to the skin of each part that
// stands in it, by the rules the game heats a part with (read in Assembly-CSharp.dll). And the entry a fall starts from, the
// entry angles a vessel holds between, and the burn that changes the angle. No page, no telemetry.

import { TURN, clamp, cross, dot, size } from "./maths.js";
import { anomalyAtRadius } from "./kepler.js";
import { pathFrom, stateAt, timeAt } from "./path.js";

// The game counts a part's heat in kW, and its convection in W.
const KW_PER_W = 0.001;
// The game's drag of a part in kN: this times the density, the speed squared and the part's drag area.
const DRAG_HALF = 0.0005;
// The convection at high Mach numbers starts from this number in the game.
const MACH_CONVECTION = 1e-7;
// A skin with this share of its area in the flow counts as wholly in it, and under the second as out of it.
const SKIN_WHOLE = 0.999;
const SKIN_NONE = 0.001;
// Where the game's background temperature changes its rule, kg/m3 of air behind the shock, and the share it has there.
const THIN_UNDER = 0.0625;
const THICK_FROM = 0.25;
const THICK_SHARE = 0.75;

// A step of the fall lasts this long at the most, s, and never shorter than the second number.
const STEP_MOST_S = 2;
const STEP_LEAST_S = 0.1;
// A step is short enough that the vessel falls no further than one sample of the air table, and that the drag takes no
// more than this share of its speed.
const STEP_SPEED_SHARE = 0.05;
// The first step lasts this long, s, and each one after it may be longer by this share of the time flown: a pass of a
// few seconds through the top of the air still gets a handful of steps.
const STEP_FIRST_S = 0.25;
const STEP_GROWS = 0.25;
// A step that is cut to end on the ground or on the top of the air keeps this share of its length at the least.
const STEP_CUT_LEAST = 0.02;
// A fall that is not over after this many steps is given up: a vessel that floats.
const STEPS_MOST = 6000;
// Within a step of the fall a skin is taken on in passes: none moves it by more than this share of its temperature,
// until this many passes are used up.
const HEAT_STEP_SHARE = 0.05;
const HEAT_PASSES_MOST = 120;

// A chute meets a hotter flow than the vessel from where the Mach number times the chute's own scale passes the first
// number, and all of it after the second more: the game's own two numbers (read in Assembly-CSharp.dll).
const CHUTE_FAST_FROM = 0.8;
const CHUTE_FAST_SPAN = 0.7;

// The search for the angles a vessel holds between. Depths in rad under the horizon at the top of the air.
// It first looks for the shallowest entry that ends on the ground, at these depths, then closes in on it.
const PROBES = [0.005, 0.01, 0.02, 0.044, 0.087, 0.175, 0.35, 0.7, 1.4];
const CATCH_STEPS = 7;
// Then it tries that entry and steeper ones, by these factors and at least by these amounts in rad.
const STEEPER_TIMES = [1, 1.2, 1.5, 2, 3, 5, 8, 13, 21, 34, 55];
const STEEPER_BY = [0, 0.003, 0.009, 0.017, 0.035, 0.07, 0.14, 0.28, 0.56, 1.1, 1.5];
// A pass through the air is tried at these shares of the steepest entry that still comes out: a vessel is caught into
// an orbit in a narrow stretch just short of landing.
const SHALLOWER_TIMES = [1, 0.98, 0.95, 0.9, 0.82, 0.7, 0.55, 0.4, 0.25, 0.12, 0.05, 0.02];
// No entry is steeper than this, rad: the fall straight down.
const STEEPEST = 1.5533;
// An edge of a band is closed in on in this many falls. The search stops this many falls past a band that two or more
// of its own falls hold in.
const EDGE_STEPS = 6;
const PAST_BAND = 2;
// A band narrower than this, rad, is none: nobody steers into a tenth of a degree.
const BAND_LEAST = 0.0017;

// The burn that gives an entry angle is closed in on in this many tries, between no burn and one of this many m/s, or
// one that takes this share of the speed away.
const BURN_STEPS = 40;
const BURN_MOST_MS = 6000;
const BURN_MOST_SHARE = 0.999;

/** The air at a height: density in kg/m3, temperature in K and the speed of sound in m/s. Nothing above the top. */
function airAt(craft, height) {
  const air = craft.air;
  const last = air.density.length - 1;
  const place = clamp(height / craft.step, 0, last);
  const under = Math.min(Math.floor(place), last - 1);
  const share = place - under;
  const low = air.density[under];
  const high = air.density[under + 1];
  return {
    // The density falls by a factor per km, so it is blended by its logarithm. The top sample is 0, which has none.
    density: height >= craft.top ? 0 : low > 0 && high > 0 ? low * (high / low) ** share : low + (high - low) * share,
    temperature: air.temperature[under] + (air.temperature[under + 1] - air.temperature[under]) * share,
    sound: air.sound[under] + (air.sound[under + 1] - air.sound[under]) * share,
  };
}

/** A value of a table that is given at rising places: blended between its two neighbours, held past either end. */
function between(places, values, place) {
  const last = places.length - 1;
  if (!(place > places[0])) return values[0];
  if (place >= places[last]) return values[last];
  let over = 1;
  while (places[over] < place) over += 1;
  const share = (place - places[over - 1]) / (places[over] - places[over - 1]);
  return values[over - 1] + (values[over] - values[over - 1]) * share;
}

/**
 * What the flow is to a part at one moment, as the game works it out for the whole vessel.
 * @param {number} speed  through the air, m/s
 * @returns {object} mach; shock and air: the temperature behind the shock and of the still air, K; convection in
 *   W/m2/K; reynolds: density x speed; back and backHot: what a skin radiates against, in the lee and in the shock, K
 */
function flowAt(craft, air, speed) {
  const physics = craft.physics;
  const density = air.density;
  const mach = air.sound > 0 ? speed / air.sound : 0;
  const blend = clamp((mach - physics.blendFrom) / (physics.blendTo - physics.blendFrom), 0, 1) ** physics.blendPower;

  let shock = speed * physics.newtonTemp;
  if (blend > 0) shock += (physics.machTemp * speed ** physics.machTempPower - shock) * blend;
  shock = Math.max(air.temperature, shock * physics.heatScale);

  // Both rules count the density as it is above 1 kg/m3, and to a power under it.
  const newton = (density > 1 ? density : density ** physics.newtonDensityPower) *
    (physics.newtonBase + speed ** physics.newtonSpeedPower) * physics.newtonTotal;
  const fast = MACH_CONVECTION * physics.machFactor * (density > 1 ? density : density ** physics.machDensityPower) *
    speed ** physics.machSpeedPower;
  const convection = (newton + (fast - newton) * blend) * physics.bodyConvection;

  // The air behind a shock is denser than in front of it. The thinner it is, the more a skin sees of cold space.
  const squared = mach * mach;
  const behind = mach > 1 ? density * (craft.index + 1) * squared / (2 + (craft.index - 1) * squared) : density;
  let space = THIN_UNDER / behind;
  if (behind < THIN_UNDER) space = 1 - Math.sqrt(Math.sqrt(behind));
  else if (behind < THICK_FROM) space = THICK_SHARE - Math.sqrt(behind);

  return {
    mach, shock, air: air.temperature, convection, reynolds: density * speed,
    back: air.temperature + (physics.space - air.temperature) * space,
    backHot: shock + (physics.space - shock) * space,
  };
}

/** Where a Mach number lies among the three the parts are measured at: the sample under it, and the share of the next. */
function sampleAt(craft, mach) {
  const at = craft.heatMachs;
  if (!(mach > at[0])) return { under: 0, share: 0 };
  if (mach >= at[2]) return { under: 1, share: 1 };
  const under = mach < at[1] ? 0 : 1;
  return { under, share: (mach - at[under]) / (at[under + 1] - at[under]) };
}

/**
 * Takes the skin of one part through a step of time in a flow. Changes heat in place.
 * @param {object} part  one part of the table
 * @param {object} heat  skin and core: its two temperatures in K. ablator in units. peak: the hottest its skin got, K
 * @param {object} flow  from flowAt()
 * @param {{under: number, share: number}} sample  from sampleAt()
 * @param {number} seconds
 */
function heatPart(craft, part, heat, flow, sample, seconds) {
  const physics = craft.physics;
  const low = part.flow[sample.under];
  const high = part.flow[sample.under + 1];
  const blended = (name) => low[name] + (high[name] - low[name]) * sample.share;
  // Under Mach 1 no part stands in the lee of another.
  const lee = flow.mach > 1;
  const areaShare = lee ? blended("areaShare") : 1;
  const tempShare = lee ? blended("tempShare") : 1;
  const coeffShare = lee ? blended("coeffShare") : 1;

  // The whole skin is in the flow at low speed, and only its face from about Mach 1.5 up.
  const faceOnly = clamp(-physics.areaFloor + (flow.mach - physics.areaFrom) / (physics.areaTo - physics.areaFrom), 0, 1);
  const inFlow = (part.area + (blended("exposed") - part.area) * faceOnly) * areaShare;
  let share = inFlow / part.area;
  if (!(share < SKIN_WHOLE)) share = 1;
  if (share <= SKIN_NONE) return;
  // kJ/K: the part of the skin that takes the heat.
  const mass = part.skinMass * share;

  let convect = flow.convection * inFlow * KW_PER_W * part.convect * coeffShare;
  const stirred = flow.reynolds * blended("dragCoeff");
  if (stirred > physics.turbulentTo) convect *= physics.turbulentTimes;
  else if (stirred > physics.turbulentFrom) {
    convect *= 1 + (physics.turbulentTimes - 1) * (stirred - physics.turbulentFrom) / (physics.turbulentTo - physics.turbulentFrom);
  }
  // The game lets no skin take more than its own heat capacity per second and K.
  convect = Math.min(convect, mass) * physics.convectShare;

  const outside = flow.air + (flow.shock - flow.air) * tempShare;
  const against = flow.back + (flow.backHot - flow.back) * clamp(tempShare, 0, 1);
  const radiate = physics.radiate * part.emit * part.area * share;
  const conduct = part.area * share * part.conduct * physics.conductScale;

  // The skin closes in on its balance by an exponential, which a short time constant cannot overshoot. The radiation and
  // the ablator answer the skin's own temperature, so a step is cut where the skin would move far in it.
  let left = seconds;
  for (let pass = 0; left > 0; pass += 1) {
    const skin = heat.skin;
    let loss = 0;
    let ablate = 0;
    let ablateSlope = 0;
    if (heat.ablator > 0 && skin > part.lossFrom) {
      loss = part.lossRate * Math.exp(part.lossExp / skin);
      ablate = part.lossHeat * loss;
      ablateSlope = ablate * -part.lossExp / (skin * skin);
    }
    // kW into the skin now, and how fast that falls per K the skin warms.
    const gain = convect * (outside - skin) - radiate * (skin ** 4 - against ** 4) - conduct * (skin - heat.core) - ablate;
    const slope = convect + 4 * radiate * skin ** 3 + conduct + ablateSlope;
    const reach = Math.abs(gain) / slope;
    const most = HEAT_STEP_SHARE * skin;
    const span = pass < HEAT_PASSES_MOST && reach > most ? Math.min(left, -mass / slope * Math.log(1 - most / reach)) : left;

    heat.skin = skin + gain / slope * (1 - Math.exp(-slope * span / mass));
    heat.ablator = Math.max(0, heat.ablator - loss * span);
    if (part.coreMass > 0) heat.core += conduct * ((skin + heat.skin) / 2 - heat.core) * span / part.coreMass;
    if (heat.skin > heat.peak) heat.peak = heat.skin;
    left -= span;
  }
}

/**
 * The temperature of a flow as a chute would meet it, K: the game calls a chute safe up to a limit of it.
 * @param {object} limits  base, power, scale and fade: the chute's four numbers for it
 * @param {object} flow  from flowAt()
 * @param {number} density  of the air, kg/m3
 */
function chuteHeat(limits, flow, density) {
  const fast = clamp((flow.mach * limits.scale - CHUTE_FAST_FROM) / CHUTE_FAST_SPAN, 0, 1);
  const times = 1 + ((limits.base + flow.mach) ** limits.power - 1) * fast;
  return flow.shock * (1 + (times - 1) * clamp(density * limits.fade, 0, 1));
}

/** The vessel's drag area at a Mach number, m2, with the game's drag multiplier for the density x speed it flies at. */
function dragAt(craft, mach, reynolds) {
  return between(craft.dragMachs, craft.drag, mach) * between(craft.reynolds.at, craft.reynolds.times, reynolds);
}

/**
 * The speed through the air and what pulls and brakes a vessel at a place: gravity, and the drag against the air that
 * turns with the body.
 * @returns {{pull: number[], speed: number, air: object}} pull in m/s2
 */
function pullAt(craft, spin, mass, at, vel) {
  const r = size(at);
  const air = airAt(craft, r - craft.radius);
  const wind = cross(spin, at);
  const through = [vel[0] - wind[0], vel[1] - wind[1], vel[2] - wind[2]];
  const speed = size(through);
  const gravity = -craft.gm / (r * r * r);
  let brake = 0;
  if (air.density > 0 && speed > 0) {
    const mach = air.sound > 0 ? speed / air.sound : 0;
    // kN over t is m/s2. Divided by the speed once more, it multiplies the velocity through the air.
    brake = DRAG_HALF * air.density * speed * dragAt(craft, mach, air.density * speed) / mass;
  }
  return {
    pull: [gravity * at[0] - brake * through[0], gravity * at[1] - brake * through[1], gravity * at[2] - brake * through[2]],
    speed,
    air,
    brake: brake * speed,
  };
}

const moved = (from, by, seconds) => [from[0] + by[0] * seconds, from[1] + by[1] * seconds, from[2] + by[2] * seconds];

/** Ends a path where it crosses a height: its last point is moved back onto that height, between the two last ones. */
function endAt(points, height) {
  if (points.length < 2) return;
  const before = points[points.length - 2];
  const last = points[points.length - 1];
  if (last[1] === before[1]) return;
  const share = (height - before[1]) / (last[1] - before[1]);
  points[points.length - 1] = before.map((value, index) => value + (last[index] - value) * share);
}

/**
 * One step of a fall, Runge-Kutta of the fourth order.
 * @param {object} first  pullAt() where the step starts
 * @returns {object} at and vel after the step, and the air and the speed through it at its middle: the heat of the
 *   step takes the flow of that moment
 */
function stepFrom(craft, start, at, vel, first, span) {
  const half = span / 2;
  const secondVel = moved(vel, first.pull, half);
  const second = pullAt(craft, start.spin, start.mass, moved(at, vel, half), secondVel);
  const thirdVel = moved(vel, second.pull, half);
  const third = pullAt(craft, start.spin, start.mass, moved(at, secondVel, half), thirdVel);
  const lastVel = moved(vel, third.pull, span);
  const fourth = pullAt(craft, start.spin, start.mass, moved(at, thirdVel, span), lastVel);
  const sixth = span / 6;
  return {
    at: [0, 1, 2].map((axis) => at[axis] + sixth * (vel[axis] + 2 * secondVel[axis] + 2 * thirdVel[axis] + lastVel[axis])),
    vel: [0, 1, 2].map((axis) => vel[axis] + sixth * (
      first.pull[axis] + 2 * second.pull[axis] + 2 * third.pull[axis] + fourth.pull[axis])),
    air: third.air,
    speed: third.speed,
  };
}

/**
 * How long the next step of a fall is, s: short where the air or the speed changes fast, and short at the start.
 * @param {object} first  from pullAt(), where the step starts
 * @param {number} sink  m/s the height changes by
 * @param {number} seconds  since the fall began
 */
function spanFor(craft, first, sink, seconds) {
  return clamp(
    Math.min(
      craft.step / Math.max(sink, 1), STEP_SPEED_SHARE * first.speed / Math.max(first.brake, 1e-9),
      STEP_FIRST_S + seconds * STEP_GROWS),
    STEP_LEAST_S, STEP_MOST_S);
}

/**
 * What the flow of one step of a fall does to the parts, and whether it is too hot for the chutes. Changes kept in place.
 * @param {object} kept  heats and peakAt per part, chutes and hotUntil per kind of chute, as fall() keeps them
 * @param {object} next  from stepFrom()
 * @param {number} point  the point of the path the step ends at
 */
function heatStep(craft, kept, next, span, point) {
  const flow = next.air.density > 0 ? flowAt(craft, next.air, next.speed) : null;
  if (flow !== null) {
    const sample = sampleAt(craft, flow.mach);
    craft.parts.forEach((part, index) => {
      const heat = kept.heats[index];
      if (heat.gone) return;
      const before = heat.peak;
      heatPart(craft, part, heat, flow, sample, span);
      if (heat.peak > before) kept.peakAt[index] = point;
    });
  }
  // Without air the game has no verdict on a chute, which counts as not safe.
  kept.chutes.forEach((limits, kind) => {
    if (limits === undefined) return;
    if (flow === null || chuteHeat(limits, flow, next.air.density) > limits.safe) kept.hotUntil[kind] = point;
  });
}

/**
 * Flies a vessel through the air until it is on the ground or out of the air again. Its nose is taken to be held
 * retrograde: the table is measured that way.
 * @param {object} craft  the table of kfdp.entry.table, as entryTable() of packs.js reads it
 * @param {object} start  at and vel: place in m from the body's centre and velocity in m/s, in axes whose first one runs
 *   through the place and whose second one lies along the velocity's flat part. spin: the body's turn in rad/s. mass in
 *   t. heats: per part of the table { skin, core, ablator }, with gone: true for a part that is no longer there.
 *   chutes: per kind of chute { safe, base, power, scale, fade }, safe in K, or undefined for a kind that is not asked for
 * @param {boolean} keepPath  false leaves the points out
 * @returns {object} end: "ground", "out" or "time". points: [angle round the body from the start in rad, height in m,
 *   s since the start]. at, vel: where it ended. low: the lowest point as [angle, height]. peaks: the hottest each skin
 *   got, K. peakAt: the point at which it got there, 0 = at the start. safeFrom: per kind of chute the point from which
 *   the flow stays safe for it down to the ground, undefined when it does not. heats: the parts as they ended.
 *   seconds: how long it took
 */
export function fall(craft, start, keepPath = true) {
  let at = start.at;
  let vel = start.vel;
  // A part that is gone has no heat to follow: its peak stays 0.
  const heats = start.heats.map((heat) => ({ ...heat, peak: heat.gone ? 0 : heat.skin }));
  const chutes = start.chutes ?? [];
  // hotUntil: the point after the last step whose flow was too hot for each kind of chute.
  const kept = { heats, peakAt: heats.map(() => 0), chutes, hotUntil: chutes.map(() => 0) };
  const points = [];
  let reached = 0;
  let seconds = 0;
  let turned = 0;
  let angle = 0;
  let low = [0, size(at) - craft.radius];
  let inside = false;
  let end = "time";

  for (let step = 0; step < STEPS_MOST; step += 1) {
    reached = step;
    const height = size(at) - craft.radius;
    // The angle round the body runs on past half a turn: a long pass through the air goes that far.
    const here = Math.atan2(at[1], at[0]);
    turned += Math.round((angle - turned - here) / TURN) * TURN;
    angle = turned + here;
    if (keepPath) points.push([angle, height, seconds]);
    if (height < low[1]) low = [angle, height];
    if (height < craft.top) inside = true;
    if (height <= 0) {
      end = "ground";
      endAt(points, 0);
      break;
    }
    if (inside && height >= craft.top) {
      end = "out";
      endAt(points, craft.top);
      break;
    }

    const first = pullAt(craft, start.spin, start.mass, at, vel);
    let span = spanFor(craft, first, Math.abs(dot(at, vel)) / (height + craft.radius), seconds);
    let next = stepFrom(craft, start, at, vel, first, span);
    // A step that would end past the ground or past the top of the air is cut to end on it, so that the last of the
    // heat is counted for the time the vessel is in the air and no longer.
    const after = size(next.at) - craft.radius;
    const edge = after < 0 ? 0 : craft.top;
    if (after < 0 || (inside && after > craft.top)) {
      span *= clamp((edge - height) / (after - height), STEP_CUT_LEAST, 1);
      next = stepFrom(craft, start, at, vel, first, span);
    }

    heatStep(craft, kept, next, span, step + 1);
    at = next.at;
    vel = next.vel;
    seconds += span;
  }
  const safeFrom = chutes.map((limits, kind) => (
    limits !== undefined && end === "ground" && kept.hotUntil[kind] < reached ? kept.hotUntil[kind] : undefined));
  return { end, points, at, vel, low, peaks: heats.map((heat) => heat.peak), peakAt: kept.peakAt, safeFrom, heats, seconds };
}

/**
 * How near its limit the hottest skin of a fall came.
 * @param {number[]} peaks  K per part of the table
 * @returns {{part: number, share: number}} the part's place in the table, and its peak as a share of its limit. part -1
 *   and share 0 with no part in the table
 */
export function hottest(craft, peaks) {
  let part = -1;
  let share = 0;
  peaks.forEach((peak, index) => {
    const of = peak / craft.parts[index].skinMax;
    if (of > share) {
      share = of;
      part = index;
    }
  });
  return { part, share };
}

/**
 * Where and how a vessel that coasts from a place meets the top of the air.
 * @param {number} topR  the top of the air from the body's centre, m
 * @returns {object|undefined} undefined when it is in the air already, or its path never comes down to it. turn: rad
 *   round the body from the place to the entry. seconds until then. speed in m/s. depth: rad under the horizon. path:
 *   the path it coasts on, as path.js makes one
 */
export function entryOf(gm, topR, at, vel) {
  if (!(size(at) > topR)) return undefined;
  const path = pathFrom(gm, at, vel, 0);
  const nu = anomalyAtRadius(path.sma * (1 - path.ecc), path.ecc, topR);
  if (nu === undefined) return undefined;
  // The way in is the same angle with a minus.
  const seconds = timeAt(path, -nu, 0);
  if (seconds === undefined) return undefined;

  const there = stateAt(path, seconds);
  const speed = size(there.vel);
  let turn = Math.atan2(dot(cross(at, there.at), path.normal), dot(at, there.at));
  if (turn < 0) turn += TURN;
  return { turn, seconds, speed, depth: -Math.asin(clamp(dot(there.at, there.vel) / (topR * speed), -1, 1)), path };
}

/** The same vessel in axes that are turned by an angle round the third one: what start.spin has to be at the entry. */
export function turnedBy(vector, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [vector[0] * cos + vector[1] * sin, -vector[0] * sin + vector[1] * cos, vector[2]];
}

/** The start of a fall from the top of the air: a speed in m/s at a depth in rad under the horizon. */
export function startAt(craft, entry, depth) {
  return {
    at: [craft.radius + craft.top, 0, 0],
    vel: [-entry.speed * Math.sin(depth), entry.speed * Math.cos(depth), 0],
    spin: entry.spin,
    mass: entry.mass,
    heats: entry.heats,
  };
}

/**
 * The lap a vessel is on when it leaves the air.
 * @param {object} flown  a fall that ended "out"
 * @returns {{caught: boolean, apoapsis: number}} caught: it stays at the body. apoapsis in m over the ground
 */
export function lapAfter(craft, flown) {
  const r = size(flown.at);
  const sma = 1 / (2 / r - dot(flown.vel, flown.vel) / craft.gm);
  const swing = cross(flown.at, flown.vel);
  const ecc = Math.sqrt(Math.max(0, 1 - dot(swing, swing) / (craft.gm * sma)));
  const apR = sma * (1 + ecc);
  // sma is below 0 on a path that leaves for good.
  return { caught: sma > 0 && apR < craft.soi, apoapsis: apR - craft.radius };
}

/**
 * One fall from the top of the air at a depth, and what it says for the band.
 * @returns {{holds: boolean, lands: boolean}} holds: no skin went over its limit, whether the vessel lands or leaves
 *   the air again, and with brake only when it leaves the air and is caught. lands: the fall ended on the ground
 */
function judge(craft, entry, depth, brake) {
  const flown = fall(craft, startAt(craft, entry, depth), false);
  const cool = hottest(craft, flown.peaks).share <= 1;
  const caught = flown.end === "out" && lapAfter(craft, flown).caught;
  return { holds: cool && (!brake || caught), lands: flown.end === "ground" };
}

/**
 * The shallowest entry that ends on the ground: between two probes first, then closed in on. One fall per step.
 * @returns {{lands: number|undefined, under: number, passes: object[]}} lands: its depth in rad, undefined when no
 *   entry lands. under: the steepest entry seen to come out of the air again. passes: every entry that came out, from
 *   the shallowest on, as { depth, holds }
 */
function* seekLanding(craft, entry, brake) {
  let under = 0;
  let lands;
  const passes = [];
  const landsAt = (depth) => {
    const tried = judge(craft, entry, depth, brake);
    if (tried.lands) lands = depth;
    else {
      under = depth;
      passes.push({ depth, holds: tried.holds });
    }
  };
  for (const probe of PROBES) {
    landsAt(probe);
    yield;
    if (lands !== undefined) break;
  }
  for (let step = 0; lands !== undefined && step < CATCH_STEPS; step += 1) {
    landsAt((under + lands) / 2);
    yield;
  }
  return { lands, under, passes };
}

/**
 * Flies the tries in their order and keeps the runs of tries that hold. One fall per step.
 * @param {object[]} tries  each { depth, holds }: holds is undefined for a try that is still to fly
 * @returns {object[]} per run: first and last, its two ends. before and after: the misses next to it, undefined where
 *   the tries begin or end. flown: how many of the tries flown here held
 */
function* seekRuns(craft, entry, brake, tries) {
  const runs = [];
  let run = null;
  let lastMiss;
  let past = 0;
  for (const { depth, holds: known } of tries) {
    const holds = known ?? judge(craft, entry, depth, brake).holds;
    if (known === undefined) yield;
    if (holds) {
      if (run === null) {
        run = { first: depth, last: depth, before: lastMiss, after: undefined, flown: 0 };
        runs.push(run);
      }
      run.last = depth;
      if (known === undefined) run.flown += 1;
      past = 0;
    } else {
      if (run !== null) run.after = depth;
      run = null;
      lastMiss = depth;
      past += 1;
      // One try that holds may be a sliver at the edge, with a band further on, and so may the passes that were flown
      // before: only a longer run of the tries flown here ends the search.
      if (past >= PAST_BAND && runs.some((one) => one.flown > 1)) break;
    }
    if (!brake && depth >= STEEPEST) break;
  }
  return runs;
}

/**
 * Closes in on the two ends of a run of tries that hold, one fall per step: each lies between a try that holds and the
 * miss next to it.
 * @returns {number[]|undefined} the band as [low, high] in rad, undefined when it is narrower than BAND_LEAST
 */
function* closeIn(craft, entry, brake, run) {
  // With brake the first try stands at the edge itself: when it holds, the band starts there.
  const near = { holds: run.first, misses: run.before ?? run.first };
  const far = run.after === undefined ? undefined : { holds: run.last, misses: run.after };
  for (const end of [near, far]) {
    // Without a miss past it the band runs to the end of the tries: straight down, or the shallowest pass.
    if (end === undefined || end.misses === end.holds) continue;
    for (let step = 0; step < EDGE_STEPS; step += 1) {
      const middle = (end.holds + end.misses) / 2;
      if (judge(craft, entry, middle, brake).holds) end.holds = middle;
      else end.misses = middle;
      yield;
    }
  }
  // Without brake no entry is too shallow to hold: a band with no miss before it begins at the top of the air.
  const first = !brake && run.before === undefined ? 0 : near.holds;
  const ends = [first, far === undefined ? (brake ? 0 : STEEPEST) : far.holds];
  const low = Math.min(...ends);
  const high = Math.max(...ends);
  return high - low < BAND_LEAST ? undefined : [low, high];
}

/**
 * Looks for the entry angles a vessel holds at, one fall per step: a generator, so the caller can spread the falls over
 * many updates. Each yield hands back after one fall.
 * @param {object} entry  speed in m/s at the top of the air. spin, mass and heats as fall() takes them
 * @param {boolean} brake  true looks for the angles of a pass that is caught into an orbit. false: for every angle the
 *   vessel gets through the air at, whether it lands or leaves the air again
 * @returns {{lands: number|undefined, bands: number[][]}} lands: the shallowest depth that ends on the ground, rad,
 *   undefined when none does. bands: each stretch of angles it holds at as [low, high] in rad, the shallowest first,
 *   none when it holds at no angle. low 0: the band begins at the top of the air
 */
export function* seekBand(craft, entry, brake) {
  const { lands, under, passes } = yield* seekLanding(craft, entry, brake);
  // From there outward: the passes and then steeper for a landing, shallower for a pass that is caught.
  if (brake ? under === 0 : lands === undefined && passes.length === 0) return { lands, bands: [] };
  const steeper = lands === undefined ? [] : STEEPER_TIMES.map((times, index) => (
    { depth: Math.min(STEEPEST, Math.max(lands * times, lands + STEEPER_BY[index])) }));
  const tries = brake ? SHALLOWER_TIMES.map((times) => ({ depth: under * times })) : [...passes, ...steeper];
  const runs = yield* seekRuns(craft, entry, brake, tries);

  const bands = [];
  for (const run of runs) {
    const band = yield* closeIn(craft, entry, brake, run);
    if (band !== undefined) bands.push(band);
  }
  return { lands, bands: bands.sort((one, other) => one[0] - other[0]) };
}

/**
 * The depth under the horizon at which a vessel meets the top of the air, from where it is and how it moves in its plane.
 * @param {number} r  from the body's centre, m
 * @param {number} climb  m/s away from the body
 * @param {number} along  m/s round it
 * @returns {number} rad. 0 when its path stays above the air or leaves for good
 */
function depthFrom(gm, topR, r, climb, along) {
  const swing = r * along;
  const energy = (climb * climb + along * along) / 2 - gm / r;
  const wide = swing * swing / gm;
  const ecc = Math.sqrt(Math.max(0, 1 + 2 * energy * wide / gm));
  // Above the air at its lowest point, or on the way out on a path that does not close.
  if (!(wide / (1 + ecc) < topR) || (energy >= 0 && climb > 0)) return 0;
  const speed = Math.sqrt(2 * (energy + gm / topR));
  return Math.acos(clamp(swing / (topR * speed), -1, 1));
}

/**
 * The burn along the velocity, now, that takes the entry to a depth.
 * @param {number} depth  rad under the horizon at the top of the air
 * @returns {number|undefined} m/s, below 0 against the velocity. undefined when no such burn does it
 */
export function burnFor(gm, topR, r, climb, along, depth) {
  const speed = Math.hypot(climb, along);
  const depthWith = (burn) => depthFrom(gm, topR, r, climb * (1 + burn / speed), along * (1 + burn / speed));
  // A burn against the velocity makes the entry steeper, one along it shallower until the path clears the air.
  let steep = depthWith(0) < depth ? -speed * BURN_MOST_SHARE : 0;
  let shallow = depthWith(0) < depth ? 0 : BURN_MOST_MS;
  if (!(depthWith(steep) >= depth) || !(depthWith(shallow) <= depth)) return undefined;
  for (let step = 0; step < BURN_STEPS; step += 1) {
    const middle = (steep + shallow) / 2;
    if (depthWith(middle) >= depth) steep = middle;
    else shallow = middle;
  }
  return (steep + shallow) / 2;
}
