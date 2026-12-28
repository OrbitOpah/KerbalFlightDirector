// Drives the windows from live data: text, units, state groups, bars and tank fills, sliding pointers,
// moving dashes, limit colours, and the pictures of ORBIT, ASCENT, FLIGHT, RNDZ, DOCK, NODE, POWER, LAND, XFER and ENTRY.
// Runs per window: layout.js says which ones are on screen.

import * as telemetry from "./telemetry.js";
import * as computed from "./computed.js";
import { CHAR_WIDE, DV_READY_KEY, NO_DATA_COLOUR, NO_DATA_TEXT, PAUSED_KEY } from "./constants.js";
import { clamp } from "./maths.js";
import { shortSpanText, spanText } from "./clock.js";
import { altitudeParts, distanceParts, fixedText, rangeParts } from "./lengths.js";
import { readTimePlot, readShapePlot } from "./orbit.js";
import { readProfilePlot, readStripPlot, readGraphPlot, readTargetPlot, readLogPlot } from "./ascent.js";
import { readGlobePlot, readScopePlot, readAimPlot } from "./attitude.js";
import { readNodePlot, readPassBarPlot, readRelmoPlot } from "./rndz.js";
import { readCamPlot, readKeysPlot, readViewPlot } from "./dock.js";
import { readControlsPlot, readPlanBarPlot } from "./node.js";
import { readChartPlot, readPowerStripPlot, readRowsPlot, readSpanPlot } from "./power.js";
import { readBarsPlot, readLandKeysPlot, readLandScopePlot, readLevelPlot } from "./land.js";
import { readActionsPlot, readCalendarPlot, readEjectPlot, readPagesPlot, readPhasePlot, readReachPlot } from "./xfer.js";
import { readEntryKeysPlot, readSlicePlot } from "./slice.js";
import { readStageBarPlot } from "./stagebar.js";
import {
  readStatusCrewPlot, readStatusKeysPlot, readStatusLogPlot, readStatusPathPlot, readStatusSasPlot, readStatusSidePlot,
  readStatusTopPlot,
} from "./status.js";
import { readTrackKeysPlot, readTrackMapPlot, readTrackTagPlot } from "./track.js";
import { readSciFootPlot, readSciHeadPlot, readSciHerePlot, readSciListPlot, readSciPagesPlot, readSciSendPlot } from "./sci.js";
import {
  readSetupDevicePlot, readSetupFlightPlot, readSetupFootPlot, readSetupLayoutsPlot, readSetupScreenPlot, readSetupStopsPlot,
  readSetupThemePlot, readSetupValuesPlot,
} from "./setup.js";

// Gates on a computed value: while one is closed, the names in its list read no data.
const GATES = [
  // Engine gate. Accel is what the vessel feels divided by the throttle: at zero throttle it reads huge numbers (seen in the
  // game). mdot is the flow at full thrust. Without the plugin there is no engine status, and these never show.
  {
    on: "kfd.engine.status",
    closed: (state) => state !== "running",
    names: ["v.specificAcceleration", "kfd.dv.mdot"],
  },
  // Apoapsis gate. An escape path has no apoapsis and no period: o.ApA reads negative there (Telemachus key list).
  {
    on: "kfd.orbit.apState",
    closed: (state) => state === "advisory",
    names: ["o.ApA", "o.timeToAp", "o.period"],
  },
  // Ground gate. On the pad the game still sends an orbit: Pe 600 km under the surface, eccentricity 0.99.
  // Altitude and speed are not in the list: those are real on the ground too.
  {
    on: "kfd.vessel.grounded",
    closed: (grounded) => grounded === true,
    names: [
      "o.ApA", "o.PeA", "o.period", "o.inclination", "o.eccentricity", "o.sma", "o.lan",
      "o.argumentOfPeriapsis", "o.timeToAp", "o.orbitalEnergy",
    ],
  },
  // Target gate. Without a target these two read 0 (seen in the game), and RNDZ shows no number without a rendezvous.
  {
    on: "kfd.rndz.state",
    closed: (state) => state !== "ok",
    names: ["tar.distance", "tar.o.relativeVelocity"],
  },
];

// kfdp.res.<Name>.amount and .max (packs.js) and the r.resource keys of Telemachus: -1 = the vessel has no such tank.
// No piece may ask for an r.resource key: the first one makes Telemachus walk every part on every frame (read in its source).
const RESOURCE_KEY = /^(kfdp\.res\.|r\.resource(Max|Current|CurrentMax)?\[)/;

// State without data, and the fallback when a group has no look for it.
const NO_DATA_STATE = "nodata";
const NONE_STATE = "none";

// clip-path per data-dir. A level piece is drawn full, and "cut" is the percent to hide from the side
// opposite to where it grows.
const CLIP_FOR_DIR = {
  up: (cut) => `inset(${cut}% 0 0 0)`,
  down: (cut) => `inset(0 0 ${cut}% 0)`,
  right: (cut) => `inset(0 ${cut}% 0 0)`,
  left: (cut) => `inset(0 0 0 ${cut}%)`,
};

// Flow pieces: how fast the dashes move at full scale, px per second. First value, tuned by eye.
const FLOW_FULL_PX_PER_S = 40;

/** True for a kfd. name computed.js has no rule for. Its piece shows no data and nothing is subscribed for it. */
function waits(name) {
  return name.startsWith("kfd.") && !computed.knows(name);
}

/**
 * The usable value of a name, or undefined for no data. Every no-data rule for a Telemachus key lives here.
 * @param {string} name    Telemachus key, plugin key (kfdp.) or computed value (kfd.)
 * @param {boolean} gated  the piece carries data-gated="1"
 */
function valueOf(name, gated) {
  for (const gate of GATES) {
    if (gate.names.includes(name) && gate.closed(computed.read(gate.on))) return undefined;
  }

  if (name.startsWith("kfd.")) return computed.read(name);

  const value = telemetry.read(name);

  // Missing from the update, socket closed, or the plugin has no numbers yet (null).
  if (value === undefined || value === null) return undefined;

  // Telemachus sends these three as text when it has no number.
  if (value === "NaN" || value === "Infinity" || value === "-Infinity") return undefined;

  // Antenna gate. Without a working antenna a gated key sends the p.paused number in place of its own value.
  // Plugin keys (kfdp.) are not gated by Telemachus (seen in the game): they show without an antenna.
  if (gated && telemetry.read(PAUSED_KEY) !== 0) return undefined;

  // Delta-v gate. dv.* reads 0 until dv.ready is true.
  if (name.startsWith("dv.") && telemetry.read(DV_READY_KEY) !== true) return undefined;

  // -1 on a resource key is "no such tank", not an amount. computed.js turns it into the NONE look.
  if (RESOURCE_KEY.test(name) && value === -1) return undefined;

  return value;
}

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/** The colour from the piece's data-limit state, or undefined when it keeps its own. */
function limitColour(piece) {
  if (piece.limit === null) return undefined;
  return piece.colours[valueOf(piece.limit, false)] ?? undefined;
}

/** As fixedText, with a plus in front of a positive number. Zero gets no sign. */
function signedText(number, decimals) {
  const text = fixedText(number, decimals);
  return number > 0 && Number(text.replace(/,/g, "")) !== 0 ? "+" + text : text;
}


// The formats whose unit changes with the size of the number, and what splits a number for each.
const UNIT_PARTS = { distance: distanceParts, range: rangeParts, altitude: altitudeParts };

/** angle: degrees in five characters. Two decimals under 100, one from there. */
function angleText(degrees) {
  // 99.995 is where two decimals would round up to 100.00.
  return fixedText(degrees, Math.abs(degrees) < 99.995 ? 2 : 1);
}

/** burn: the seconds a burn takes as m:ss, and from an hour up as whole minutes: 75m. Truncated, not rounded. */
function burnText(seconds) {
  const total = Math.floor(Math.abs(seconds));
  if (total >= 3600) return `${Math.floor(total / 60)}m`;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Seconds as h:mm:ss. Truncated, not rounded: 59.9 s reads 0:00:59. */
function durationText(seconds) {
  // TODO: from 24 h up the hours keep counting (27:15:00). How a day is written is not decided.
  const sign = seconds < 0 ? "-" : "";
  const total = Math.floor(Math.abs(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${sign}${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * A value as text, by the piece's data-format.
 * @returns {string|undefined} undefined for an unknown format, or for a non-number where the
 *   format needs a number. The piece then shows no data.
 */
function formatValue(piece, value) {
  // Knows only the formats the drawing uses: text, fixed, signed, percent, distance, range, altitude, angle, duration,
  // timespan, burn.
  // The part after the colon: a count of decimals, the word "signed" on a distance, or "short" on a timespan.
  const [name, option] = piece.format.split(":");

  if (name === "text") return String(value);

  if (typeof value !== "number") return undefined;
  const number = value * piece.scale;

  // "percent" writes the number only. The % sign is its own piece in the drawing.
  if (name === "fixed" || name === "percent") return fixedText(number, Number(option) || 0);
  if (name === "signed") return signedText(number, Number(option) || 0);
  // The unit is its own piece too, see showUnit.
  if (name === "distance") {
    const text = distanceParts(number).text;
    // distance:signed puts a plus on a positive number. A margin of 50,000 m reads +50,000.
    return option === "signed" && number > 0 && text !== "0" ? "+" + text : text;
  }
  if (name === "range") return rangeParts(number).text;
  if (name === "altitude") return altitudeParts(number).text;
  if (name === "angle") return angleText(number);
  if (name === "burn") return burnText(number);
  if (name === "duration") return durationText(number);
  // The game's own clock, days and years included (clock.js). duration stays h:mm:ss for the burn times.
  if (name === "timespan") return option === "short" ? shortSpanText(number) : spanText(number);
  return undefined;
}

function showText(piece) {
  const value = valueOf(piece.name, piece.gated);
  let text = value === undefined ? undefined : formatValue(piece, value);

  if (value !== undefined && text === undefined && !piece.warned) {
    // A value came and cannot be written. Logged once per piece.
    piece.warned = true;
    console.warn(
      `KFD: I cannot write ${piece.name} = ${JSON.stringify(value)} as "${piece.format}".`,
      piece.el
    );
  }

  // data-maxchars: a name longer than the room drawn for it gets cut. Planet packs have long names.
  if (text !== undefined && piece.maxChars !== null) text = text.slice(0, piece.maxChars);

  // No data: the no-data text in its grey, and the limit colour does not count.
  let fill = limitColour(piece) ?? piece.ownFill;
  if (text === undefined) {
    text = piece.noDataText;
    fill = NO_DATA_COLOUR;
  }

  // The page is only touched when something changed: every touch makes the browser repaint, and most
  // updates bring the same text. showState and showLevel do the same.
  if (text !== piece.shownText) {
    // Measured once, before the drawn text is gone for good.
    if (piece.trail !== null) piece.drawnLength ??= textLength(piece.el);
    piece.el.textContent = text;
    piece.shownText = text;
    if (piece.trail !== null) moveTrail(piece);
  }
  if (fill !== piece.shownFill) {
    piece.el.style.fill = fill;
    piece.shownFill = fill;
  }
}

/**
 * How long a text piece is, px of the drawing. A text that is not displayed measures 0: its letters are counted then,
 * which is as good in a typeface where every letter is as wide as any other.
 */
function textLength(el) {
  const measured = el.getComputedTextLength();
  if (measured > 0) return measured;
  return el.textContent.length * parseFloat(getComputedStyle(el).fontSize) * CHAR_WIDE;
}

/**
 * Shifts the piece that trails a text by what the text grew or shrank since it was drawn.
 * "Kerbin" and "Mun" are not the same width, and the tag behind the name has to stay behind the name.
 */
function moveTrail(piece) {
  // 0 = the piece is drawn without a text: there is no end to keep a distance to.
  if (!(piece.drawnLength > 0)) return;
  // Whole px, so the edges of the trailing piece stay sharp.
  const shift = Math.round(textLength(piece.el) - piece.drawnLength);
  // The whole transform is replaced: a trailing piece must not carry one of its own in the drawing.
  piece.trail.setAttribute("transform", `translate(${shift},0)`);
}

/**
 * Writes the unit a length is shown in now: m, km, Mm or Gm, or nothing behind an altitude that carries its own.
 * No data: the unit as drawn.
 */
function showUnit(piece) {
  const value = valueOf(piece.name, piece.gated);
  const unit = typeof value === "number" ? piece.parts(value * piece.scale).unit : piece.ownText;
  if (unit === piece.shownText) return;
  piece.el.textContent = unit;
  piece.shownText = unit;
}

/** Shows the one look of a state group that names the state and hides the rest. */
function showState(piece) {
  // A Telemachus value becomes a word: true becomes "true". No value = nodata.
  const value = valueOf(piece.name, piece.gated);
  const state = value === undefined ? NO_DATA_STATE : String(value);
  const lookFor = (wanted) => piece.looks.find((look) => look.states.includes(wanted));

  let look = lookFor(state);
  if (look === undefined) {
    // No look names this state. Logged once per group.
    if (state !== NO_DATA_STATE && !piece.warned) {
      piece.warned = true;
      console.warn(`KFD: no look for ${piece.name} = "${state}".`, piece.el);
    }
    look = lookFor(NO_DATA_STATE) ?? lookFor(NONE_STATE) ?? null;
  }

  if (look === piece.shownLook) return;
  for (const other of piece.looks) {
    other.el.style.display = other === look ? "inline" : "none";
  }
  piece.shownLook = look;
}

/** Cuts a bar or tank fill to its level, or hides it without data. The outline is its own piece and stays. */
function showLevel(piece) {
  const value = valueOf(piece.name, piece.gated);

  // With data-live-max, full is the value of that name and empty is 0. Otherwise data-max and data-min.
  const full = piece.maxName === null ? piece.max : valueOf(piece.maxName, false);
  const empty = piece.maxName === null ? piece.min : 0;

  // clip stays undefined when there is no level to show: no data, or full and empty are the
  // same number (thrustMax is 0 with no engine ignited). Hidden looks the same as empty.
  let clip;
  const usable = isNumber(value) && isNumber(full) && isNumber(empty);
  if (usable && full !== empty && piece.clipFor !== undefined) {
    const part = clamp((value - empty) / (full - empty), 0, 1);
    // Cut rounded to 0.1 %. That is 0.14 px on the tallest tank (141 px), and it stops
    // every tiny change of the amount from touching the page.
    const cut = Math.round((1 - part) * 1000) / 10;
    clip = piece.clipFor(cut);
  }
  const fill = limitColour(piece) ?? piece.ownFill;

  if (clip !== piece.shownClip) {
    if (clip === undefined) {
      piece.el.style.display = "none";
    } else {
      piece.el.style.clipPath = clip;
      piece.el.style.display = "inline";
    }
    piece.shownClip = clip;
  }
  if (fill !== piece.shownFill) {
    piece.el.style.fill = fill;
    piece.shownFill = fill;
  }
}

/** Moves a pointer along its scale. No data: the pointer is gone, a pointer parked at zero would be a reading. */
function showSlide(piece) {
  const value = valueOf(piece.name, piece.gated);

  // shift stays undefined without a value, or with a scale of no length.
  let shift;
  if (isNumber(value) && piece.max !== piece.min) {
    // Off the end of the scale the pointer stops at the end.
    const part = clamp((value - piece.min) / (piece.max - piece.min), 0, 1);
    // 0.1 px steps: finer cannot be seen, and it keeps small wobbles of the value off the page.
    shift = Math.round((piece.from + (piece.to - piece.from) * part) * 10) / 10;
  }
  if (shift === piece.shownShift) return;

  if (shift === undefined) {
    piece.el.style.display = "none";
  } else {
    // The CSS property, not the transform attribute: style.css lets this one glide over one update.
    piece.el.style.translate = piece.axis === "y" ? `0px ${shift}px` : `${shift}px 0px`;
    piece.el.style.display = "inline";
  }
  piece.shownShift = shift;
}

/** Sets how fast the dashes of a flow piece move. No data or zero = standing still. */
function showFlow(piece) {
  const value = valueOf(piece.name, piece.gated);

  // speed = 0 to 1 of full scale.
  let speed = 0;
  if (isNumber(value) && piece.max !== piece.min) {
    speed = clamp((value - piece.min) / (piece.max - piece.min), 0, 1);
    // Rounded to 1 %: thrust wobbles in the last decimals, and every change touches the page.
    speed = Math.round(speed * 100) / 100;
  }
  if (speed === piece.shownSpeed) return;

  // The animation keeps its place when the rate changes, so the dashes do not jump.
  piece.run.playbackRate = speed;
  if (speed === 0) piece.run.pause();
  else piece.run.play();
  piece.shownSpeed = speed;
}

function readCommon(el) {
  return {
    el,
    name: el.getAttribute("data-live"),
    gated: el.getAttribute("data-gated") === "1",
    // data-limit names the state that recolours the piece. null = no such mark.
    limit: el.getAttribute("data-limit"),
    colours: {
      caution: el.getAttribute("data-color-caution"),
      warning: el.getAttribute("data-color-warning"),
      advisory: el.getAttribute("data-color-advisory"),
    },
    // Colour as drawn, to put back when the limit clears or the data returns.
    ownFill: el.style.fill,
    warned: false,
  };
}

// One reader per data-prop. The shown... fields hold what is on the page now. They start at a value no paint
// ever produces, which forces the first paint.
const READ_PIECE = {
  text: (el) => ({
    ...readCommon(el),
    show: showText,
    format: el.getAttribute("data-format") ?? "text",
    // data-scale multiplies the value before it is written. Throttle comes as 0 to 1 and shows as 0 to 100.
    scale: Number(el.getAttribute("data-scale") ?? 1),
    noDataText: el.getAttribute("data-nodata") ?? NO_DATA_TEXT,
    maxChars: el.hasAttribute("data-maxchars") ? Number(el.getAttribute("data-maxchars")) : null,
    // The next piece in the drawing, when it carries data-trail: it follows the end of this text.
    trail: el.nextElementSibling?.hasAttribute("data-trail") ? el.nextElementSibling : null,
    drawnLength: undefined,
    shownText: undefined,
    shownFill: undefined,
  }),

  // Only distance, range and altitude change their unit. Any other format on a unit piece is a slip in the drawing.
  unit: (el) => {
    const piece = {
      ...readCommon(el),
      show: showUnit,
      // The part in front of a colon: distance:signed splits as distance.
      parts: UNIT_PARTS[el.getAttribute("data-format")?.split(":")[0]],
      scale: Number(el.getAttribute("data-scale") ?? 1),
      ownText: el.textContent,
      shownText: undefined,
    };
    if (piece.parts === undefined) {
      console.warn(`KFD: the unit piece on ${piece.name} has a format that never changes its unit. It stays as drawn.`, el);
      piece.show = () => {};
    }
    return piece;
  },

  state: (el) => ({
    ...readCommon(el),
    show: showState,
    // Every child with data-state is one look. One look can serve several states:
    // data-state="idle running flameout".
    looks: [...el.children]
      .filter((child) => child.hasAttribute("data-state"))
      .map((child) => ({ el: child, states: child.getAttribute("data-state").split(/\s+/) })),
    shownLook: undefined,
  }),

  level: (el) => {
    const piece = {
      ...readCommon(el),
      show: showLevel,
      // undefined for a missing or unknown data-dir. The piece is hidden then.
      clipFor: CLIP_FOR_DIR[el.getAttribute("data-dir")],
      // Full scale from another name (data-live-max), or from the fixed ends data-min and data-max.
      maxName: el.getAttribute("data-live-max"),
      min: Number(el.getAttribute("data-min") ?? 0),
      max: Number(el.getAttribute("data-max")),
      // null, not undefined: undefined means "hidden", and a piece without data has to be hidden at the first paint too.
      shownClip: null,
      shownFill: undefined,
    };
    if (piece.clipFor === undefined) {
      console.warn(`KFD: the level piece on ${piece.name} has no usable data-dir mark.`, el);
    }
    return piece;
  },

  // A marker drawn at the low end of its scale. data-to = px to the high end, data-from = px at the low end (0 as drawn).
  slide: (el) => ({
    ...readCommon(el),
    show: showSlide,
    axis: el.getAttribute("data-axis") ?? "x",
    min: Number(el.getAttribute("data-min") ?? 0),
    max: Number(el.getAttribute("data-max") ?? 1),
    from: Number(el.getAttribute("data-from") ?? 0),
    to: Number(el.getAttribute("data-to") ?? 0),
    // null, not undefined: a pointer without data has to be hidden at the first paint too.
    shownShift: null,
  }),

  flow: (el) => {
    // The dash pattern repeats every dash + gap px. Shifting it by exactly one repeat per
    // loop makes the loop seamless. The line is drawn 9, 9, so 18 px.
    const repeat = getComputedStyle(el).strokeDasharray
      .split(/[\s,]+/)
      .reduce((sum, part) => sum + parseFloat(part), 0);
    if (!(repeat > 0)) {
      console.warn(`KFD: the flow piece on ${el.getAttribute("data-live")} has no dash pattern to move.`, el);
    }
    // el.animate() hands the motion to the browser's animation engine: no code runs per frame.
    // A falling stroke-dashoffset moves the dashes the way the line was drawn, tank to engine.
    const run = el.animate(
      [{ strokeDashoffset: 0 }, { strokeDashoffset: -(repeat || 0) }],
      { duration: 1000 * (repeat || 1) / FLOW_FULL_PX_PER_S, iterations: Infinity }
    );
    run.pause();
    return {
      ...readCommon(el),
      show: showFlow,
      run,
      // The value runs from data-min to data-max. Without the marks: 0 to 1.
      min: Number(el.getAttribute("data-min") ?? 0),
      max: Number(el.getAttribute("data-max") ?? 1),
      shownSpeed: 0,
    };
  },
};

// name -> the pieces of shown windows to repaint when that name changes. A name is a key or a computed value.
// One piece can hang on several names: its value, its limit state, its full-scale value, its gate keys.
const piecesByName = new Map();

// Window group -> what readWindow() found in it.
const windows = new Map();

// One reader per data-plot.
const READ_PLOT = {
  "orbit-time": readTimePlot,
  "orbit-shape": readShapePlot,
  "ascent-profile": readProfilePlot,
  "ascent-strip": readStripPlot,
  "ascent-graph": readGraphPlot,
  "ascent-target": readTargetPlot,
  "ascent-log": readLogPlot,
  "att-globe": readGlobePlot,
  "att-scope": readScopePlot,
  "att-aim": readAimPlot,
  "rndz-time": readPassBarPlot,
  "rndz-relmo": readRelmoPlot,
  "rndz-node": readNodePlot,
  "dock-cam": readCamPlot,
  "dock-view": readViewPlot,
  "dock-keys": readKeysPlot,
  "node-time": readPlanBarPlot,
  "node-controls": readControlsPlot,
  "power-span": readSpanPlot,
  "power-chart": readChartPlot,
  "power-rows": readRowsPlot,
  "power-strip": readPowerStripPlot,
  "land-level": readLevelPlot,
  "land-bars": readBarsPlot,
  "land-scope": readLandScopePlot,
  "land-keys": readLandKeysPlot,
  "xfer-pages": readPagesPlot,
  "xfer-reach": readReachPlot,
  "xfer-calendar": readCalendarPlot,
  "xfer-phase": readPhasePlot,
  "xfer-eject": readEjectPlot,
  "xfer-actions": readActionsPlot,
  "entry-slice": readSlicePlot,
  "entry-keys": readEntryKeysPlot,
  "stage-bar": readStageBarPlot,
  "status-top": readStatusTopPlot,
  "status-log": readStatusLogPlot,
  "status-path": readStatusPathPlot,
  "status-sas": readStatusSasPlot,
  "status-crew": readStatusCrewPlot,
  "status-side": readStatusSidePlot,
  "status-keys": readStatusKeysPlot,
  "track-map": readTrackMapPlot,
  "track-keys": readTrackKeysPlot,
  "track-tag": readTrackTagPlot,
  "sci-head": readSciHeadPlot,
  "sci-pages": readSciPagesPlot,
  "sci-here": readSciHerePlot,
  "sci-foot": readSciFootPlot,
  "sci-list": readSciListPlot,
  "sci-send": readSciSendPlot,
  "setup-theme": readSetupThemePlot,
  "setup-stops": readSetupStopsPlot,
  "setup-screen": readSetupScreenPlot,
  "setup-device": readSetupDevicePlot,
  "setup-foot": readSetupFootPlot,
  "setup-layouts": readSetupLayoutsPlot,
  "setup-values": readSetupValuesPlot,
  "setup-flight": readSetupFlightPlot,
};

// A plot draws from names of its own choosing, so it gets the value reader. No plot name is behind the antenna gate.
function plotValue(name) {
  return valueOf(name, false);
}

/** Hangs a piece on a name: repaint the piece when the name changes, and subscribe to what the name needs. */
function hang(win, piece, name) {
  win.hangs.push([name, piece]);
  // Nothing is subscribed for a name without a rule.
  if (waits(name)) return;

  if (name.startsWith("kfd.")) {
    win.computedNames.add(name);
  } else {
    win.keys.add(name);
    // dv. keys sit behind the delta-v gate. Repaint when it opens or closes.
    if (name.startsWith("dv.")) {
      win.keys.add(DV_READY_KEY);
      win.hangs.push([DV_READY_KEY, piece]);
    }
  }
  // Same for the gates on computed values.
  for (const gate of GATES) {
    if (!gate.names.includes(name)) continue;
    win.computedNames.add(gate.on);
    win.hangs.push([gate.on, piece]);
  }
}

/** The pieces with data-live: one value each, shown by its data-prop. */
function readPieces(win, windowEl) {
  // Pieces are found by data- attribute, not by id: Inkscape renames ids on paste.
  for (const el of windowEl.querySelectorAll("[data-live]")) {
    const read = READ_PIECE[el.getAttribute("data-prop")];
    // A data-prop without a reader stays as drawn and counts as waiting.
    if (read === undefined) {
      win.waitingCount += 1;
      continue;
    }

    const piece = read(el);
    win.pieces.push(piece);
    if (waits(piece.name)) win.waitingCount += 1;
    else win.liveCount += 1;

    for (const name of [piece.name, piece.limit, piece.maxName]) {
      if (name !== null && name !== undefined) hang(win, piece, name);
    }
    // Same for the antenna gate.
    if (piece.gated) win.hangs.push([PAUSED_KEY, piece]);
  }
}

/** The pictures with data-plot: each draws from names of its own. */
function readPlots(win, windowEl) {
  for (const el of windowEl.querySelectorAll("[data-plot]")) {
    const read = READ_PLOT[el.getAttribute("data-plot")];
    if (read === undefined) {
      win.waitingCount += 1;
      continue;
    }
    const piece = read(el, plotValue);
    win.pieces.push(piece);
    win.liveCount += 1;
    for (const name of piece.names) hang(win, piece, name);
  }
}

/** Finds the live pieces of one window and the names they need. */
function readWindow(windowEl) {
  const win = {
    pieces: [],
    // [name, piece] pairs: repaint the piece when the name changes.
    hangs: [],
    // Telemachus keys the pieces read directly, gate keys included.
    keys: new Set(),
    // The kfd. names the pieces use. computed.js knows which keys each one needs.
    computedNames: new Set(),
    // The keys subscribed at the last show. The next hide drops exactly these.
    wanted: [],
    shown: false,
    liveCount: 0,
    waitingCount: 0,
  };
  readPieces(win, windowEl);
  readPlots(win, windowEl);
  return win;
}

function repaint(names) {
  const todo = new Set();
  for (const name of names) {
    for (const piece of piecesByName.get(name) ?? []) todo.add(piece);
  }
  for (const piece of todo) piece.show(piece);
}

/**
 * Starts the live data of one window.
 * @param {SVGGElement} windowEl  the group of the window, already displayed
 * @param {string} label          the window's name, for the console
 */
export function showWindow(windowEl, label) {
  // Read once, at the first show, and kept: a second read would take a no-data grey or a limit colour
  // for the piece's own colour.
  let win = windows.get(windowEl);
  if (win === undefined) {
    win = readWindow(windowEl);
    windows.set(windowEl, win);
  }
  if (win.shown) return;
  win.shown = true;

  for (const [name, piece] of win.hangs) {
    if (!piecesByName.has(name)) piecesByName.set(name, new Set());
    piecesByName.get(name).add(piece);
  }

  // Only the keys this window shows. telemetry.js counts users per key, so a key two
  // windows share goes to Telemachus once.
  const keys = new Set(win.keys);
  for (const name of win.computedNames) {
    computed.use(name).forEach((key) => keys.add(key));
  }
  win.wanted = [...keys];
  telemetry.want(win.wanted);

  // Painted now, before the browser draws the window. Otherwise the example numbers from the
  // drawing sit there looking real. A key that is new to Telemachus reads -- until the next update.
  repaint(computed.refresh());
  for (const piece of win.pieces) piece.show(piece);

  // The current-stage keys are not in this count: computed.js subscribes to those itself.
  console.info(
    `KFD: ${label} shown: ${win.liveCount} pieces live on ${win.wanted.length} keys, ` +
    `${win.waitingCount} pieces wait for a later step or the plugin.`
  );
}

/** Stops the live data of one window. */
export function hideWindow(windowEl) {
  const win = windows.get(windowEl);
  if (win === undefined || !win.shown) return;
  win.shown = false;

  // A window that is not displayed costs the game nothing: all its keys go back.
  for (const [name, piece] of win.hangs) piecesByName.get(name)?.delete(piece);
  telemetry.drop(win.wanted);
  for (const name of win.computedNames) computed.release(name);

  // Dashes nobody sees still keep the browser's animation clock running. So does a glide in the orbit shape.
  for (const piece of win.pieces) {
    piece.stop?.(piece);
    if (piece.run === undefined) continue;
    piece.run.pause();
    piece.shownSpeed = 0;
  }
}

/**
 * Works the computed values out again and repaints what changed, without waiting for the next update.
 * For a click that changes a value the page keeps itself (the target orbit): in a pause no update ever comes.
 */
export function refreshNow() {
  repaint(computed.refresh());
}

// One listener for every shown window. After each update: recompute, then repaint only
// the pieces that hang on a changed name.
telemetry.listen((changed) => repaint([...changed, ...computed.refresh()]));
