// The data link: owns the one WebSocket to Telemachus. Nothing else talks to the socket.

import { GAME_PORT, PAUSED_KEY, RATE_MS } from "./constants.js";
import { keyFor, unpack } from "./packs.js";

// The socket is on the PC that served the page, so the address comes from the page: index.html opened from disk has none.
const SOCKET_ADDRESS = `ws://${location.hostname}:${GAME_PORT}/datalink`;

// ms without an update before the link is "stale". The game sends nothing while paused (seen in the game),
// so this is how a pause shows. The value is not tuned.
const STALE_MS = 2000;
// ms to wait before reconnecting after the socket closed. The value is not tuned.
const RETRY_MS = 2000;
// How often the watchdog looks at the clock. Worst case the link says "stale" 2.5 s after the last update.
const WATCHDOG_MS = 500;

// Subscription count per name. Two pieces on one name cost one key at Telemachus, and it is
// dropped when the count is back at 0. p.paused starts at 1 and never goes.
const wanted = new Map([[PAUSED_KEY, 1]]);

// How many wanted names each Telemachus key carries. Mostly 1: name and key are the same thing.
// A packed plugin key carries many (packs.js), and goes when its last name does.
const asked = new Map([[PAUSED_KEY, 1]]);

// p.paused 5: the space centre, the editor, the tracking station.
const NO_FLIGHT = 5;

// Keys Telemachus does not know. Not asked for again until the page is reloaded.
const unknownKeys = new Set();

// Keys whose error is already in the console. Otherwise the same line comes at every update.
const errorsShown = new Set();

const listeners = [];

// Set by cutUpdatesBy(): says of an update which names stay in it, or null for one that is taken whole. null = no rule.
let cutRule = null;
// What the rule said of the last update: a test for the names that stayed, or null. null as well with the socket closed.
let stays = null;

// null = none yet.
let socket = null;
let socketOpen = false;
let values = {};
let gotUpdate = false;
// ms on the PC clock.
let lastUpdateAt = 0;
// One of the link words listed at wordFor().
let linkWord = "off";
// true while the game is not in a flight and every key but p.paused is unsubscribed, see park().
let parked = false;
let started = false;

/** Subscribes to keys. With the socket closed nothing is lost: the whole list goes out when it opens. */
export function want(keys) {
  const fresh = [];
  for (const name of keys) {
    const count = wanted.get(name) ?? 0;
    wanted.set(name, count + 1);
    if (count > 0) continue;
    const key = keyFor(name);
    const carried = asked.get(key) ?? 0;
    asked.set(key, carried + 1);
    if (carried === 0 && !unknownKeys.has(key)) fresh.push(key);
  }
  // Parked: the key is on the list and goes out with the rest when the flight is back.
  if (fresh.length > 0 && !parked) send({ "+": fresh });
}

/** Unsubscribes. Telemachus is told only when nobody wants the key any more. */
export function drop(keys) {
  const gone = [];
  for (const name of keys) {
    const count = wanted.get(name) ?? 0;
    if (count > 1) wanted.set(name, count - 1);
    if (count !== 1) continue;
    wanted.delete(name);
    const key = keyFor(name);
    const carried = asked.get(key) ?? 0;
    if (carried > 1) {
      asked.set(key, carried - 1);
    } else {
      asked.delete(key);
      if (!unknownKeys.has(key)) gone.push(key);
    }
  }
  // Parked: Telemachus was told to forget it already.
  if (gone.length > 0 && !parked) send({ "-": gone });
}

/**
 * Fires actions once, in the next update: "f.sas[true]", "f.setSASMode[Prograde]".
 * Never through want(): a subscribed action fires on every update.
 */
export function run(actions) {
  // While the updates are cut down the game is sent only the actions whose names stay: the page acts on nothing it cannot show.
  const sent = stays === null ? actions : actions.filter(stays);
  if (sent.length > 0) send({ run: sent });
}

/**
 * Sets the rule every update is cut down by before the page reads it. signal.js has one, for a vessel without a link home.
 * @param {(update: object) => ((name: string) => boolean)|null} rule  of an update: a test for the names that stay in it,
 *   or null for an update that is taken whole
 */
export function cutUpdatesBy(rule) {
  cutRule = rule;
}

/** True while the last update was cut down by the rule of cutUpdatesBy(). */
export function isCut() {
  return stays !== null;
}

/** @param {(changed: Set<string>) => void} listener  called after every update with the keys whose value changed */
export function listen(listener) {
  listeners.push(listener);
}

/** The newest value of a key, or of a name inside a packed key. undefined = no data, which is not the same as 0. */
export function read(key) {
  // Telemachus leaves a key out when it has no value for it.
  return values[key];
}

/** The newest value of a key as a number, or undefined: a missing key, null, and the texts "NaN" and "Infinity". */
export function number(key) {
  const value = values[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** The link in one word: ok, noantenna, noflight, stale or off. */
export function link() {
  return linkWord;
}

/** How many keys Telemachus is asked for right now. */
export function wantedCount() {
  let count = 0;
  for (const key of asked.keys()) {
    if (!unknownKeys.has(key)) count += 1;
  }
  return count;
}

/** Opens the socket. A second call does nothing. */
export function start() {
  if (started) return;
  started = true;
  connect();

  // Watchdog: the socket can stay open while nothing comes (a pause).
  // The old values stay, only the link word changes.
  setInterval(() => {
    if (gotUpdate && Date.now() - lastUpdateAt > STALE_MS && setLink("stale")) {
      tell(new Set());
    }
  }, WATCHDOG_MS);
}

// ok: p.paused 0. noantenna: 2, 3 or 4, no working Telemachus antenna. noflight: 5. stale: no update for STALE_MS.
// off: socket closed, or no update yet.
function wordFor(paused) {
  if (paused === 0) return "ok";
  if (paused === 2 || paused === 3 || paused === 4) return "noantenna";
  if (paused === 5) return "noflight";
  // 1 = game paused. The game sends nothing while it is paused (seen in the game).
  return "stale";
}

/** Returns true when the word changed. */
function setLink(word) {
  if (word === linkWord) return false;
  linkWord = word;
  console.info(`KFD: link ${word}`);
  return true;
}

// Outside a flight Telemachus throws an exception for nearly every key on every update (read in its source).
// So without a flight only p.paused stays subscribed, and everything goes out again when one starts.
function park(noFlight) {
  if (noFlight === parked) return;
  parked = noFlight;
  const keys = [...asked.keys()].filter((key) => key !== PAUSED_KEY && !unknownKeys.has(key));
  if (keys.length > 0) send(parked ? { "-": keys } : { "+": keys });
  console.info(parked ? "KFD: no flight, keys parked." : "KFD: flight, keys asked for again.");
}

// With the socket closed the message is dropped: the whole list goes out when it opens.
function send(message) {
  if (socketOpen) socket.send(JSON.stringify(message));
}

// One broken listener must not take the others or the socket down with it.
function tell(changed) {
  for (const listener of listeners) {
    try {
      listener(changed);
    } catch (fault) {
      console.error("KFD: a listener stopped on a fault.", fault);
    }
  }
}

// Telemachus sends some values as arrays, so objects are compared as text.
function sameValue(a, b) {
  if (a === b) return true;
  if (typeof a === "object" && typeof b === "object") {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

/** The keys whose value differs between two updates. A key that came or went counts as changed. */
function changedKeys(before, after) {
  const changed = new Set();
  for (const key of Object.keys(after)) {
    if (!sameValue(before[key], after[key])) changed.add(key);
  }
  for (const key of Object.keys(before)) {
    if (!(key in after)) changed.add(key);
  }
  return changed;
}

// The whole list goes out on every new connection. Telemachus forgets everything when a socket closes.
function onOpen() {
  socketOpen = true;
  // The first update says whether there is a flight.
  parked = false;
  const keys = [...asked.keys()].filter((key) => !unknownKeys.has(key));
  // Every update costs time inside the game.
  // TODO: a second socket, so only the few values that need to be quick run at this rate.
  send({ "+": keys, rate: RATE_MS });
}

// An unknown key costs game time on every update, so it is dropped at once. A plugin key is unknown
// when the plugin is not loaded.
function dropUnknown(unknown) {
  const fresh = unknown.filter((key) => !unknownKeys.has(key));
  if (fresh.length > 0) {
    console.warn("KFD: Telemachus does not know these keys:", fresh);
    fresh.forEach((key) => unknownKeys.add(key));
  }
  send({ "-": unknown });
}

// TODO: errors from Telemachus only reach the console, once per key.
function showErrors(errors) {
  for (const [key, text] of Object.entries(errors)) {
    if (errorsShown.has(key)) continue;
    errorsShown.add(key);
    console.warn(`KFD: Telemachus could not read ${key}:`, text);
  }
}

function onUpdate(text) {
  // Telemachus adds "unknown" and "errors" to an update. The rest is the values.
  const { unknown, errors, ...update } = JSON.parse(text);
  if (unknown && unknown.length > 0) dropUnknown(unknown);
  if (errors) showErrors(errors);

  park(update[PAUSED_KEY] === NO_FLIGHT);

  // From here on the page sees the plugin's packs as the single names they carry.
  unpack(update, wanted.keys());

  // A name that is cut out is missing from the update, and so no data, as if the game had left it out.
  stays = cutRule === null ? null : cutRule(update);
  if (stays !== null) {
    for (const name of Object.keys(update)) {
      if (name !== PAUSED_KEY && !stays(name)) delete update[name];
    }
  }

  // Each update replaces all the old values. A key missing from one update is no data at once.
  const changed = changedKeys(values, update);
  values = update;
  gotUpdate = true;
  lastUpdateAt = Date.now();
  const linkChanged = setLink(wordFor(update[PAUSED_KEY]));
  if (changed.size > 0 || linkChanged) tell(changed);
}

// Closed: KSP is not running. Old values must not stay on the screen, so they are dropped.
// While KSP is down Chrome logs a red "WebSocket connection failed" on every retry.
function onClose() {
  socketOpen = false;
  gotUpdate = false;
  stays = null;
  const changed = new Set(Object.keys(values));
  values = {};
  const linkChanged = setLink("off");
  if (changed.size > 0 || linkChanged) tell(changed);
  setTimeout(connect, RETRY_MS);
}

function connect() {
  socket = new WebSocket(SOCKET_ADDRESS);
  socket.onopen = onOpen;
  socket.onmessage = (event) => {
    // Binary frames are never asked for. Skip whatever shows up.
    if (typeof event.data === "string") onUpdate(event.data);
  };
  socket.onclose = onClose;
}
