// Running totals over game time: what each of a set of rates has added up to, kept second by second for as far back as
// the history reaches. Two totals give the average rate over the stretch between them.
// Numbers in, numbers out. No page, no telemetry. Times are s of game time, rates are per s.

// The line that counts the seconds the history has data for. A stretch nobody listened to adds nothing to it.
const DATA = Symbol("seconds with data");

/**
 * @param {number} seconds  how far back the history reaches
 * @returns {object} an empty history. first, last: the whole seconds its totals are kept for. now: the newest time.
 */
export function makeHistory(seconds) {
  return { size: seconds + 1, first: undefined, last: undefined, now: undefined, lines: new Map() };
}

/** Forgets everything. */
function clearHistory(history) {
  history.first = undefined;
  history.last = undefined;
  history.now = undefined;
  history.lines.clear();
}

// ring holds the total at each whole second, at the second's place modulo the size. total is the total now.
// A new line starts at 0 everywhere: before it came, its rate was 0.
function lineOf(history, name) {
  let line = history.lines.get(name);
  if (line === undefined) {
    line = { ring: new Float64Array(history.size), total: 0 };
    history.lines.set(name, line);
  }
  return line;
}

// Between two whole seconds the total is read off the straight line through them: a rate that changed inside a second
// counts as spread over that second.
function totalAt(history, line, time) {
  if (time <= history.first) return line.ring[history.first % history.size];
  if (time >= history.now) return line.total;
  const second = Math.floor(time);
  const from = line.ring[second % history.size];
  if (second < history.last) return from + (line.ring[(second + 1) % history.size] - from) * (time - second);
  // The newest second is still filling: its total runs from its start to now.
  return from + (line.total - from) * (time - second) / (history.now - second);
}

/**
 * Adds the stretch from the newest time to a later one.
 * @param {number} time  the end of the stretch, later than history.now
 * @param {Map<string, number>} rates  the rate of each line over the stretch. A line that is not named stood at 0
 * @param {boolean} joined  false = nothing is known of the stretch: it adds to no line and counts as no data
 */
export function record(history, time, rates, joined) {
  if (history.now === undefined) {
    history.first = Math.floor(time);
    history.last = history.first;
    history.now = time;
    lineOf(history, DATA);
    return;
  }
  for (const name of rates.keys()) lineOf(history, name);

  const from = history.now;
  const last = Math.floor(time);
  // A stretch longer than the ring fills it once: the seconds before that would be written over anyway.
  const start = Math.max(history.last + 1, last - history.size + 1);
  for (const [name, line] of history.lines) {
    const rate = !joined ? 0 : name === DATA ? 1 : rates.get(name) ?? 0;
    for (let second = start; second <= last; second += 1) {
      line.ring[second % history.size] = line.total + rate * (second - from);
    }
    line.total += rate * (time - from);
  }
  history.last = last;
  history.now = time;
  history.first = Math.max(history.first, last - history.size + 1);
}

/** Takes the history back to an earlier time: what came after it is forgotten. */
export function rewind(history, time) {
  if (history.now === undefined || time >= history.now) return;
  if (time <= history.first) {
    clearHistory(history);
    return;
  }
  for (const line of history.lines.values()) line.total = totalAt(history, line, time);
  history.now = time;
  history.last = Math.floor(time);
}

/** The seconds between two times that the history has data for. */
export function dataOver(history, from, to) {
  const line = history.lines.get(DATA);
  if (line === undefined) return 0;
  return totalAt(history, line, to) - totalAt(history, line, from);
}

/**
 * The average rate of a line between two times, over the part of the stretch the history has data for.
 * @returns {number|undefined} undefined when it has none
 */
export function averageOver(history, name, from, to) {
  const seconds = dataOver(history, from, to);
  if (!(seconds > 0)) return undefined;
  const line = history.lines.get(name);
  if (line === undefined) return 0;
  return (totalAt(history, line, to) - totalAt(history, line, from)) / seconds;
}

/** The names of the lines the history holds. */
export function linesOf(history) {
  return [...history.lines.keys()].filter((name) => name !== DATA);
}
