// The event log of the STATUS window as rows: what kind of event a code of the plugin is, its words and its tone, and
// what a view of the log shows. Words and counts only: no page and no telemetry.
// The codes and what the name of each holds: the comment at ReadStatus in plugin/KfdFlight.Status.cs.

import { briefSpanText, stampText } from "./clock.js";
import { DOTS } from "./constants.js";

// The words of a row have room for this many characters. Longer ones are cut and end in the dots.
const TEXT_CHARS = 24;

// The bodies the game writes with "the".
const WITH_THE = ["Mun", "Sun"];
// Where a vessel lifts off from, by the game's name for it. Any other site is written by that name.
const SITES = { LaunchPad: "Launch Pad", Runway: "Runway" };

// The saves and the loads: no event of the flight, each a thin line across the log with its word. The newest
// save.quick is the one F9 loads, and is the bright line.
const THIN = { "save.quick": "Quicksave", "save.auto": "Autosave", "load.quick": "Quickload", "load.revert": "Revert" };
const QUICKSAVE = "save.quick";
const LOADS = ["load.quick", "load.revert"];

// The kinds that are a turn of the flight: a diamond on the rail, where every other kind has a dot.
const TURNS = ["FLIGHT", "SOI", "LAND"];

/** The text, cut to the characters it has room for with the dots at its end. Without a room: that of a row of the log. */
export function fit(text, room = TEXT_CHARS) {
  return text.length <= room ? text : text.slice(0, Math.max(room - 1, 0)) + DOTS;
}

function body(name) {
  return WITH_THE.includes(name) ? `the ${name}` : name;
}

/** A kerbal and what he did. A long name is cut, so the verb stays. */
function crew(name, verb) {
  return `${fit(name, TEXT_CHARS - verb.length - 1)} ${verb}`;
}

/** The part a line is about, or how many when several went in one moment: the name is only the first one's. */
function parts(name, count, many = "parts") {
  return count > 1 ? `${count} ${many}` : name;
}

function liftoff(name) {
  if (name === "") return "Liftoff";
  return `Liftoff from ${SITES[name] ?? name.replace(/_/g, " ")}`;
}

/**
 * A milestone by the game's code name for it, "Mun Flyby", "FirstLaunch", "Kerbin ReturnFromOrbit", as words:
 * "Mun flyby", "First launch", "Kerbin return from orbit". The body in front keeps its capital.
 */
function milestone(name) {
  const cut = name.lastIndexOf(" ");
  // A word starts at a capital after a small letter, and at the last capital of a run of them: POIMunArch is POI Mun Arch.
  const words = name.slice(cut + 1).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2");
  const text = name.slice(0, cut + 1) + words.toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// code -> [kind, tone, words(name, count)]. The tones are white, blue, good, amber and red: amber is a caution and red a
// warning, as everywhere on the screen.
const EVENTS = {
  liftoff: ["FLIGHT", "blue", liftoff],
  "air.out": ["FLIGHT", "blue", () => "Left the atmosphere"],
  "air.in": ["FLIGHT", "blue", () => "Entered the atmosphere"],
  suborbital: ["FLIGHT", "blue", (name) => `Sub-orbital over ${body(name)}`],
  orbit: ["FLIGHT", "blue", (name) => `In orbit of ${body(name)}`],
  escape: ["FLIGHT", "blue", (name) => `Escaping ${body(name)}`],
  splashed: ["FLIGHT", "blue", (name) => `Splashed down on ${body(name)}`],
  landed: ["LAND", "good", (name) => `Landed on ${body(name)}`],
  "soi.in": ["SOI", "blue", (name) => `Entered ${body(name)}'s SOI`],
  "soi.out": ["SOI", "blue", (name) => `Left ${body(name)}'s SOI`],
  dock: ["DOCK", "good", (name) => `To ${name}`],
  undock: ["UNDOCK", "white", (name) => `From ${name}`],
  "lost.heat": ["LOST", "red", (name, count) => `Overheated: ${parts(name, count)}`],
  "lost.ground": ["LOST", "red", (name, count) => `Hit the ground: ${parts(name, count)}`],
  "lost.part": ["LOST", "red", (name, count) => `Hit a part: ${parts(name, count)}`],
  "lost.water": ["LOST", "red", (name, count) => `Hit the water: ${parts(name, count)}`],
  "lost.pressure": ["LOST", "red", (name, count) => `Crushed: ${parts(name, count)}`],
  "lost.g": ["LOST", "red", (name, count) => `Too much g: ${parts(name, count)}`],
  broken: ["BROKEN", "amber", (name, count) => parts(name, count)],
  "crew.eva": ["CREW", "white", (name) => crew(name, "on EVA")],
  "crew.board": ["CREW", "white", (name) => crew(name, "boarded")],
  "crew.moved": ["CREW", "white", (name) => crew(name, "moved")],
  "crew.lost": ["CREW", "red", (name) => crew(name, "lost")],
  "link.lost": ["LINK", "amber", () => "Lost"],
  // name: the first relay of the link. "" = straight to a ground station.
  "link.back": ["LINK", "good", (name) => (name === "" ? "Back, direct" : `Back, via ${name}`)],
  "ctrl.partial": ["CTRL", "amber", () => "Partial"],
  // name "signal": the link home is down as well, which is then the cause.
  "ctrl.none": ["CTRL", "red", (name) => (name === "signal" ? "None: no signal" : "None")],
  "engine.out": ["ENGINE", "red", (name, count) => `Flameout: ${parts(name, count, "engines")}`],
  "power.empty": ["POWER", "red", () => "Battery empty"],
  alarm: ["ALARM", "amber", (name) => name],
  "career.done": ["CAREER", "good", (name) => `Contract done: ${name}`],
  "career.met": ["CAREER", "good", (name) => `Condition met: ${name}`],
  "career.first": ["CAREER", "good", (name) => `Milestone: ${milestone(name)}`],
};

/**
 * What a row shows of one line, besides its times.
 * @returns {object} form: "event", "quick" or "thin". An event has kind, tone and text, and boxed for a number that
 *   stands in a box of its own: { at, digits }, with blanks in the text where it goes. A thin line has text, its word
 */
function shownOf(line, isQuick) {
  if (isQuick) return { form: "quick" };
  if (line.what in THIN) return { form: "thin", text: THIN[line.what] };
  // The stage number stands in a number box, as every number of the screen does.
  if (line.what === "stage") {
    const before = "Stage ";
    const text = `${before}${" ".repeat(line.name.length)} separated`;
    return { form: "event", kind: "STAGE", tone: "white", text, boxed: { at: before.length, digits: line.name } };
  }
  // A code this page does not know is written as it came, so a line of a newer plugin is not lost.
  const [kind, tone, words] = EVENTS[line.what] ?? ["", "white", () => line.what];
  return { form: "event", kind, tone, text: fit(words(line.name, line.count)) };
}

/** True for two lines that are one event: the plugin counts on a line and moves an autosave, so count is not held to. */
export function sameLine(a, b) {
  return a !== undefined && b !== undefined && a.ut === b.ut && a.what === b.what && a.name === b.name;
}

/** True when the newest line of a log is a quickload or a revert that an older log did not start with. */
export function loadedSince(before, after) {
  return after.length > 0 && LOADS.includes(after[0].what) && !sameLine(before[0], after[0]);
}

/**
 * What the log shows of its lines when it is scrolled to one of them.
 * @param {object[]} lines  the lines of packs.js statusLog(), the newest first
 * @param {number} first    the line in the top row
 * @param {number} rows     how many rows the log has
 * @param {number|undefined} now  the game time in s, for how long ago a line was. undefined = not known
 * @returns {object} rows: per row what shownOf() gives, with stamp, ago and mark ("dot", "diamond" or none) added.
 *   range: "1 to 16 of 214". since: the events since the quicksave F9 loads, undefined for none. bracket: the rows since
 *   that quicksave, { from, to, openTop, openBottom }, an end that is out of sight is open. rail: { from, to }, the rows
 *   the rail runs along. thumb: { size, at } of the scroll bar as shares of its track and of its way, null while every
 *   line fits. bracket and rail are null for none
 */
export function viewOf(lines, first, rows, now) {
  const last = Math.min(first + rows, lines.length) - 1;
  const quick = lines.findIndex((line) => line.what === QUICKSAVE);
  // A save or a load above the quicksave is nothing F9 would take away.
  const since = lines.slice(0, Math.max(quick, 0)).filter((line) => !(line.what in THIN)).length;
  const bracketed = since > 0;
  const railFrom = bracketed ? quick : 0;

  const shown = lines.slice(first, last + 1).map((line, row) => {
    const at = first + row;
    const look = shownOf(line, at === quick);
    return {
      ...look,
      stamp: stampText(line.ut),
      ago: now === undefined ? undefined : briefSpanText(now - line.ut),
      mark: look.form === "event" && at >= railFrom ? (TURNS.includes(look.kind) ? "diamond" : "dot") : undefined,
    };
  });

  return {
    rows: shown,
    range: lines.length === 0 ? "0 of 0" : `${first + 1} to ${last + 1} of ${lines.length}`,
    since: bracketed ? since : undefined,
    bracket: bracketed && first < quick
      ? { from: 0, to: Math.min(quick - 1, last) - first, openTop: first > 0, openBottom: quick - 1 > last }
      : null,
    rail: Math.max(railFrom, first) <= last ? { from: Math.max(railFrom, first) - first, to: last - first } : null,
    thumb: lines.length > rows ? { size: rows / lines.length, at: first / (lines.length - rows) } : null,
  };
}
