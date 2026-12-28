// The words of the lists of the STATUS window: the signal path home, what each key of the bottom row does, the next
// alarms, the signal in percent, and the rows of a list that scrolls. No page and no telemetry: report.js hands in what
// it read. SCI reads the signal and scrolls its rows the same way (science.js).

import { briefSpanText } from "./clock.js";
import { fit } from "./logbook.js";

// Up to this many relays of a path are named. From there on they are diamonds only.
const RELAYS_NAMED = 2;
// The line of the path has room for this many diamonds.
const RELAYS_DRAWN = 6;

// The keys of the bottom row in their order, as kfdp.status.lists names them.
const KEY_NAMES = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "abort"];
const ABORT = "abort";
// The letters a line of a key's words holds, and of Abort's.
const KEY_LETTERS = 8;
const ABORT_LETTERS = 10;
// The signal is a caution under this many percent. A warning is 0.
const SIGNAL_CAUTION = 25;

/**
 * The picture of the signal path home.
 * @param {object} lists  what packs.js statusLists() gives
 * @returns {object} form "off": the game runs no CommNet. "none": no path home. "chain": the path, with marks = how
 *   many diamonds it has, names = the relays that are named, count = the words for more relays than diamonds (undefined
 *   for none) and station = the ground station it ends at
 */
export function pathOf(lists) {
  if (!lists.comm) return { form: "off" };
  if (lists.home !== true) return { form: "none" };
  const relays = lists.relays;
  return {
    form: "chain",
    marks: Math.min(relays.length, RELAYS_DRAWN),
    names: relays.length <= RELAYS_NAMED ? relays : [],
    count: relays.length > RELAYS_DRAWN ? `${relays.length} relays` : undefined,
    station: lists.station,
  };
}

/**
 * The name of an action on two lines, as many whole words on the first as it holds.
 * @param {number} others  the key's actions of another name: "+2" behind the second line, "+2 more" as the second line
 * @returns {string[]} one or two lines
 */
function twoLines(name, others, letters) {
  const words = name.split(" ").filter((word) => word !== "");
  let first = words.shift() ?? "";
  while (words.length > 0 && first.length + 1 + words[0].length <= letters) first += " " + words.shift();
  const rest = words.join(" ");
  const lines = [fit(first, letters)];
  if (others > 0 && rest !== "") {
    const tail = ` +${others}`;
    lines.push(fit(fit(rest, letters - tail.length) + tail, letters));
  } else if (others > 0) {
    lines.push(fit(`+${others} more`, letters));
  } else if (rest !== "") {
    lines.push(fit(rest, letters));
  }
  return lines;
}

/**
 * What each key of the bottom row reads, the keys 1 to 0 and then Abort.
 * @param {{key: string, count: number, name: string}[]} keys  the keys of packs.js statusLists()
 * @returns {(string[]|null)[]} per key its one or two lines, null for a key that fires nothing
 */
export function keyWords(keys) {
  return KEY_NAMES.map((key) => {
    const own = keys.filter((entry) => entry.key === key);
    if (own.length === 0) return null;
    // The name with the most actions on the key. On a tie the first one stays.
    const top = own.reduce((most, entry) => (entry.count > most.count ? entry : most));
    const others = own.reduce((sum, entry) => sum + entry.count, 0) - top.count;
    return twoLines(top.name, others, key === ABORT ? ABORT_LETTERS : KEY_LETTERS);
  });
}

/**
 * The alarms that are still to go off, the next one first. The game keeps an alarm in its list after it went off, unless
 * it is set to delete itself (read in the game's DLL, AlarmTypeBase.ActionAlarm).
 * @param {object[]} alarms  alarm.list of Telemachus: per alarm its title and ut, the game time it goes off at, s
 * @param {number} now       the game time in s
 * @returns {{left: string, name: string}[]} at most `rows` of them. left: the time until it goes off
 */
export function nextAlarms(alarms, now, rows) {
  return alarms
    .filter((alarm) => Number.isFinite(alarm?.ut) && alarm.ut > now)
    .sort((a, b) => a.ut - b.ut)
    .slice(0, rows)
    .map((alarm) => ({ left: briefSpanText(alarm.ut - now), name: typeof alarm.title === "string" ? alarm.title : "" }));
}

/**
 * The signal home in whole percent. The game's signal never reads outside 0 to 1: such a number is no data.
 * @param {number|undefined} strength  0 to 1
 * @param {boolean} commOn  the game runs CommNet. Without it the game reports a signal of 0 (read in the game's DLL)
 */
export function signalPercent(strength, commOn) {
  return commOn && strength >= 0 && strength <= 1 ? Math.round(strength * 100) : undefined;
}

/** The limit state of the signal in percent. undefined = no data. */
export function signalState(percent) {
  if (percent === undefined) return undefined;
  if (percent === 0) return "warning";
  return percent < SIGNAL_CAUTION ? "caution" : "normal";
}

/** The highest item a list of this many rows can have in its top row: its last item then stands in its bottom row. */
export function lastTop(count, rows) {
  return Math.max(0, count - rows);
}

/**
 * What a list shows of its items when it is scrolled to one of them.
 * @param {number} first  the item in the top row
 * @returns {object} rows: the items in sight. thumb: { size, at } of its scroll bar as shares of its track and of its
 *   way, null while every item fits. up, down: whether it can be scrolled that way
 */
export function windowOf(items, first, rows) {
  const more = items.length > rows;
  return {
    rows: items.slice(first, first + rows),
    thumb: more ? { size: rows / items.length, at: first / (items.length - rows) } : null,
    up: first > 0,
    down: first < lastTop(items.length, rows),
  };
}
