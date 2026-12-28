// No signal, no data, a setting of SETUP: while it is on, the page shows nothing of a vessel that has no link home.
// Keeps the keys that say so for as long as the setting is on, and tells telemetry.js which updates to cut down.

import * as telemetry from "./telemetry.js";

// The words of the setting: off, on for a vessel without a crew, on for every vessel.
export const OFF = "off";
const PROBES = "probes";
const ALL = "all";
export const MODES = [OFF, PROBES, ALL];

// true while the vessel has a link home, or to a control point nearer by. false as well in a game that runs without
// CommNet, so the plugin's word on CommNet is needed beside it. Read in the Telemachus source and the game's code.
const CONNECTED_KEY = "comm.connected";
// true while the game runs CommNet, out of the plugin's pack kfdp.setup (packs.js).
const COMMNET_NAME = "kfdp.setup.commNet";
// How many kerbals are aboard.
const CREW_KEY = "v.crewCount";

// What stays of an update that is cut down, and which actions still go to the game then: SETUP's own, which are
// settings and not the vessel's data. Every name out of the plugin's pack kfdp.setup starts like this, and its actions too.
const SETUP_NAMES = "kfdp.setup.";

let mode = OFF;
// true while the updates are cut down, for the line in the console.
let lost = false;

function keysFor(setting) {
  if (setting === OFF) return [];
  return setting === PROBES ? [CONNECTED_KEY, COMMNET_NAME, CREW_KEY] : [CONNECTED_KEY, COMMNET_NAME];
}

const stays = (name) => name.startsWith(SETUP_NAMES);

// The rule telemetry.js cuts an update by: which names stay, or null for an update that is taken whole.
function withoutLink(update) {
  // Each value has to say so itself: one that is missing is no reason to hide the others.
  const noLink = update[COMMNET_NAME] === true && update[CONNECTED_KEY] === false;
  const meant = mode === ALL || (mode === PROBES && update[CREW_KEY] === 0);
  const now = noLink && meant;
  if (now !== lost) {
    lost = now;
    console.info(lost ? "KFD: no link home, the vessel's data is not shown." : "KFD: the vessel's data is shown again.");
  }
  return lost ? stays : null;
}

/**
 * Carries the setting out. From the next update on the page reads nothing of a vessel without a link home.
 * @param {string} setting  one of MODES
 */
export function switchTo(setting) {
  if (setting === mode) return;
  // The new keys first: one that both settings need is then never given back in between.
  telemetry.want(keysFor(setting));
  telemetry.drop(keysFor(mode));
  mode = setting;
}

telemetry.cutUpdatesBy(withoutLink);
