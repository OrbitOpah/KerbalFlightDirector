// The nodes of NODE's Make node: where on the flight ahead each button puts its node, and the burn there as the game's
// manoeuvre node takes it. Numbers in, numbers out. No page, no telemetry.
// Patches as the plugin's pack kfdp.plan gives them. Times in s on the game's clock, burns in m/s.

import { apsisBurn, planeTurn } from "./burns.js";
import { NODES_FROM_DEG } from "./constants.js";
import { DEG, dot, mul, size } from "./maths.js";
import { EQUATOR, pathOf, stateAt, timeAt } from "./path.js";
import { ascendingNode, planeAngle } from "./relative.js";

// A node with less of a burn than this, m/s, would read 0.0: its button has nothing to do.
const BURN_FROM = 0.05;

/**
 * The first time the vessel is at one of the places of a kind on its coast.
 * @param {(stretch: object) => number[]} placesOf  the true anomalies of those places on a stretch
 * @returns {object|undefined} the stretch with ut, the time. undefined = the vessel never gets to one
 */
function firstAt(coast, placesOf) {
  for (const stretch of coast) {
    const times = placesOf(stretch).map((nu) => timeAt(stretch.path, nu, stretch.from));
    const ut = Math.min(...times.filter((time) => time < stretch.until));
    if (ut < Infinity) return { ...stretch, ut };
  }
  return undefined;
}

/** Where a path crosses a plane, as two true anomalies. None for a path that lies in the plane, and none without a plane. */
function crossingsOf(path, normal) {
  if (normal === undefined) return [];
  const apart = planeAngle(path, { normal }) / DEG;
  if (apart < NODES_FROM_DEG || apart > 180 - NODES_FROM_DEG) return [];
  const up = ascendingNode(path, { normal });
  return [up, up + Math.PI];
}

/**
 * The node each button would add, by the name of its control: { ut, radial, normal, prograde }. It sits at the first apsis
 * or crossing of a plane on the coast. A button with nothing to do is left out.
 * @param {{patch: object, from: number, until: number}[]} coast  the patches ahead in the order they are flown, each with
 *   the stretch of time a node may sit on it
 * @param {number} height  of SET AP and SET PE, m over the ground
 * @param {(body: string) => number[]|undefined} targetNormal  the normal of the target's plane round a body. undefined =
 *   no target goes round that body
 */
export function madeNodes(coast, height, targetNormal) {
  const stretches = coast.map((stretch) => ({ ...stretch, path: pathOf(stretch.patch) }));
  const nodes = {};
  const make = (name, placesOf, burnAt) => {
    const found = firstAt(stretches, placesOf);
    if (found === undefined) return;
    const burn = burnAt(found, stateAt(found.path, found.ut));
    if (burn === undefined || Math.hypot(burn.radial, burn.normal, burn.prograde) < BURN_FROM) return;
    nodes[name] = { ut: found.ut, ...burn };
  };
  const atPe = () => [0];
  // An escape path has no apoapsis: timeAt() finds none there.
  const atAp = () => [Math.PI];
  const round = ({ patch }, here) => apsisBurn(patch.gm, here, size(here.at));
  // The height as the other apsis. It has to stay the higher one after SET AP, the lower one after SET PE.
  const toHeight = (higher) => ({ patch }, here) => {
    const other = patch.radius + height;
    return (other >= size(here.at)) === higher ? apsisBurn(patch.gm, here, other) : undefined;
  };
  // Into the plane the short way round: a vessel that goes round against the plane's own way keeps doing so.
  const into = (normalOf) => ({ patch, path }, here) => {
    const normal = normalOf(patch.body);
    return planeTurn(here, dot(path.normal, normal) < 0 ? mul(normal, -1) : normal);
  };
  const crossing = (normalOf) => ({ patch, path }) => crossingsOf(path, normalOf(patch.body));
  const equator = () => EQUATOR;

  make("circ-ap", atAp, round);
  make("circ-pe", atPe, round);
  make("set-ap", atPe, toHeight(true));
  make("set-pe", atAp, toHeight(false));
  make("inc-0", crossing(equator), into(equator));
  make("plane", crossing(targetNormal), into(targetNormal));
  return nodes;
}
