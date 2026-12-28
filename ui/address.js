// The model of SETUP's "Open on another device": asks the game over HTTP, beside the socket, for the name of the PC, for its
// network addresses and whether Windows Firewall blocks the game, works out the address another device opens the mod at, and
// copies it. No drawing.

import { GAME_PORT } from "./constants.js";

// The plugin answers the name of the PC here as plain text, in every scene: plugin/KfdAddress.cs. 404 = no plugin.
const NAME_ASK = "/kfd/pc-name";
// Telemachus answers its key a.ip here in every scene, as { "ip": [addresses] } (seen in the game). Not asked over the
// socket: without a flight telemetry.js keeps no key but p.paused.
const IP_ASK = "/telemachus/datalink?ip=a.ip";
// The plugin answers this word here, or another one, in every scene: plugin/KfdFirewall.cs. 404 = it cannot tell.
const FIREWALL_ASK = "/kfd/firewall";
const BLOCKED = "blocked";

const SCHEME = "http://";
// What a home network finds a PC by its name with (mDNS).
const NAME_ENDING = ".local";
// The short address, which the plugin sends on to the page, and the page's own address, cut where its line breaks.
const SHORT_PATH = "/KFD.html";
const LONG_PATH = ["/telemachus/kfd/", "index.html"];
// A line of the address box holds this many characters. The first line is the scheme and the name, or the IP.
const LINE_CHARS = 26;
// A name that can stand in an address as it is.
const PLAIN_NAME = /^[\w-]+$/;
// An IPv4 address, and how the addresses of a home network start, the likeliest first: a PC can have several.
const IP4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const HOME_NETWORKS = [/^192\.168\./, /^10\./, /^172\.(1[6-9]|2\d|3[01])\./];
// ms. An ask the game did not answer goes out again this long after, at the earliest, and so does the one about the
// firewall while it blocks the game.
const ASK_AGAIN_MS = 5000;
// ms. How long COPY LINK says COPIED.
const COPIED_MS = 2000;

/** The name of the PC out of the plugin's answer. null = it sent none. */
function readName(text) {
  const name = text.trim();
  return name === "" ? null : name;
}

/** The address of the PC on a home network out of the answer of a.ip. null = it has none. */
function readIp(text) {
  let list;
  try {
    list = JSON.parse(text).ip;
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const addresses = list.filter((entry) => typeof entry === "string" && IP4.test(entry));
  for (const network of HOME_NETWORKS) {
    const found = addresses.find((entry) => network.test(entry));
    if (found !== undefined) return found;
  }
  return null;
}

// The three asks. answer: undefined = not answered yet, null = the game has none. due = it has to go out. busy = on its
// way. againAt: ms on the page's clock, from when it may go out again.
const asks = {
  name: { address: NAME_ASK, read: readName, answer: undefined, due: true, busy: false, againAt: 0 },
  ip: { address: IP_ASK, read: readIp, answer: undefined, due: true, busy: false, againAt: 0 },
  firewall: {
    address: FIREWALL_ASK, read: (text) => text.trim() === BLOCKED, answer: undefined, due: true, busy: false, againAt: 0,
  },
};

// What update() hands out: the same object until something in it changes. undefined = nothing to show yet.
let shown;
// true while COPY LINK says COPIED, and the timer that ends it.
let copied = false;
let copiedTimer;
let firewallTimer;
// Called when the address or the word of the key changed with no update from the game.
let onChange = () => {};

/** The lines of the address. undefined = the game has not answered both asks, or the PC has no address to give. */
function linesNow() {
  const name = asks.name.answer;
  const ip = asks.ip.answer;
  // Both first: an address that came with the name would be replaced when the IP comes.
  if (name === undefined || ip === undefined) return undefined;

  const port = `:${GAME_PORT}`;
  const fits = name !== null && PLAIN_NAME.test(name) && (SCHEME + name).length <= LINE_CHARS;
  if (fits) return [SCHEME + name, NAME_ENDING + port + SHORT_PATH];
  if (ip === null) return undefined;
  // The IP in place of a name that does not fit. Without the plugin there is no short address either.
  return name === null ? [SCHEME + ip, port + LONG_PATH[0], LONG_PATH[1]] : [SCHEME + ip, port + SHORT_PATH];
}

/** The short address with the IP, in one piece and without the scheme. undefined = no address of a home network. */
function byIp() {
  const ip = asks.ip.answer;
  return ip === undefined || ip === null ? undefined : `${ip}:${GAME_PORT}${SHORT_PATH}`;
}

function changed() {
  const lines = linesNow();
  if (lines === undefined) {
    shown = undefined;
  } else {
    // The address with the IP is the way out only under one with the name. A line under the box holds 29 characters.
    const ip = lines[1].startsWith(NAME_ENDING) ? byIp() : undefined;
    shown = { lines, link: lines.join(""), ip, copied };
  }
  onChange();
}

/** An ask that has to go out again later. */
function postpone(ask) {
  ask.due = true;
  ask.againAt = performance.now() + ASK_AGAIN_MS;
}

async function send(ask) {
  ask.busy = true;
  ask.due = false;
  try {
    const response = await fetch(ask.address, { cache: "no-store" });
    if (response.status === 404) ask.answer = null;
    else if (response.ok) ask.answer = ask.read(await response.text());
    else postpone(ask);
  } catch {
    // The game is closed, or the network is down.
    postpone(ask);
  }
  ask.busy = false;
  changed();
  if (ask === asks.firewall && ask.answer === true) watchFirewall();
}

/** Asks again until the player has let the game through. A timer: in a pause no update comes that would ask. */
function watchFirewall() {
  postpone(asks.firewall);
  clearTimeout(firewallTimer);
  firewallTimer = setTimeout(() => onChange(), ASK_AGAIN_MS);
}

/** @param {() => void} listener  repaints the window at once, for a change that no update from the game brings */
export function listen(listener) {
  onChange = listener;
}

/**
 * The address for another device, worked out once per refresh while SETUP is shown. The first call sends the asks.
 * @returns {{lines: string[], link: string, ip: string|undefined, copied: boolean}|undefined} lines = the address as
 *   the box shows it, link = the same in one piece, ip = the address with the IP, beside one with the name of the PC.
 *   undefined = no address yet
 */
export function update() {
  for (const ask of Object.values(asks)) {
    if (ask.due && !ask.busy && performance.now() >= ask.againAt) send(ask);
  }
  return shown;
}

/**
 * Whether Windows Firewall blocks the game, worked out like update().
 * @returns {string|undefined} undefined = not blocked, or not known. Else the address to open once it is let through, and
 *   an empty text where the PC has none
 */
export function firewall() {
  return asks.firewall.answer === true ? byIp() ?? "" : undefined;
}

/** SETUP left the screen: the firewall is asked about anew when it comes back. */
export function leave() {
  asks.firewall.due = true;
}

/** Puts a text on the clipboard. false = the browser did not take it. */
async function toClipboard(text) {
  // The browser has its clipboard for a page only on localhost and over https.
  if (navigator.clipboard !== undefined) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  // Any other page copies out of a field that is selected. On the page so it can be, and not to be seen.
  // UNVERIFIED: that the browser of a phone copies this way. Desktop Chrome does.
  const field = document.createElement("textarea");
  field.value = text;
  Object.assign(field.style, { position: "fixed", left: "0", top: "0", opacity: "0" });
  document.body.append(field);
  field.select();
  const taken = document.execCommand("copy");
  field.remove();
  return taken;
}

/** A click on COPY LINK: copies the address, and the key says so for a while. Nothing happens without an address. */
export async function copy() {
  if (shown === undefined) return;
  if (!(await toClipboard(shown.link))) return;
  copied = true;
  changed();
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => {
    copied = false;
    changed();
  }, COPIED_MS);
}
