// Numbers and words that more than one file needs. Each is written once, here.

// The version of the mod, on SETUP's last line. The plugin's stands in plugin/KerbalFlightDirector.csproj: a release
// raises both.
export const VERSION = "1.0.1";

// ms between updates, one rate for every key: Telemachus keeps one per socket. At 250 the pointers and the vessel on the
// graph stutter (seen in the game). Every glide on the page lasts as long, so it ends as the next update lands.
export const RATE_MS = 100;

// The port Telemachus serves the page and its socket on: its default. Its config.xml can change it.
export const GAME_PORT = 8085;

// No data, anywhere on the screen: two dashes in the grey the drawing uses for "no such tank", written as themed() of
// theme.js writes a colour.
export const NO_DATA_TEXT = "--";
export const NO_DATA_COLOUR = "var(--c-6a6a78, #6a6a78)";

// The end of a text that is cut to its room.
export const DOTS = "…";

// Always asked for. While it is not 0 (no antenna, not in flight), every antenna-gated key sends this number in place of
// its own value.
export const PAUSED_KEY = "p.paused";
// dv.* reads 0 until this one is true.
export const DV_READY_KEY = "dv.ready";
// The game's clock, s.
export const UT_KEY = "t.universalTime";
// The name of the body the vessel is at.
export const BODY_KEY = "v.body";
// The body the target goes round. "" without a target.
export const TARGET_BODY_KEY = "tar.o.orbitingBody";
// t (seen in the game).
export const MASS_KEY = "v.mass";
// Thrust of the ignited engines at full throttle where the vessel is, kN: 0 with none ignited. Out of the plugin's pack
// kfdp.prop (packs.js).
export const THRUST_MAX_KEY = "kfdp.engine.thrustMax";
// The vessel's name, a text: all Telemachus gives to tell two vessels apart.
export const VESSEL_NAME_KEY = "v.name";
// 1 when the game lets the player place manoeuvre nodes, 0 when not, out of the plugin's pack kfdp.rndz.
export const CAN_PLAN_KEY = "kfdp.rndz.canPlan";
// The plugin's action: kfdp.node[ut,radial,normal,prograde] makes that node in place of every node the vessel has.
export const NODE_ACTION = "kfdp.node";
// Whether the game's SAS is on, and the mode it holds. Both sit behind the antenna gate: without an antenna they send
// the p.paused number.
export const SAS_ON_KEY = "f.sasEnabled";
export const SAS_MODE_KEY = "f.sasMode";
// The mode of the game's SAS that holds the attitude and aims at nothing.
export const STABILITY = "StabilityAssist";

// A change of a picture that moves nothing by this much, px, is not drawn: the glides of glide.js, and the ball of FLIGHT
// by the px at its rim.
export const DRAW_MIN_PX = 0.15;
// A step smaller than this, px, gets no glide, or the browser redraws 60 times a second for nothing: in a low orbit at 1x
// the vessel on ORBIT's shape moves 0.07 px per update. POWER's pictures then stand on whole px, where their edges are sharp.
export const GLIDE_MIN_PX = 0.5;

// What a model hands a picture that has nothing to show. One object: nothing in it changes, so nothing is repainted.
// DOCK (alignment.js) and LAND (touchdown.js).
export const IDLE = { live: false };

// The units a length is written in, each 1000 times the one before.
export const LENGTH_UNITS = ["m", "km", "Mm", "Gm"];

// Standard gravity, m/s2. Turns Isp in s into exhaust speed in m/s. The same number on every body.
export const G0 = 9.80665;

// Total delta-v under this, m/s, is a caution in PROP and in STAGE. A warning is 0 m/s and needs no number of its own.
export const DV_CAUTION = 200;

// A character of DejaVu Sans Mono is this wide, as a share of its size.
export const CHAR_WIDE = 0.602;

// v.situation on the ground or in the water. The game still reports an orbit then: Pe 600 km under the pad.
// A word that is not in this list counts as flying.
export const GROUNDED = ["LANDED", "SPLASHED", "PRELAUNCH"];

// Under this angle between two orbit planes, deg, they count as one plane with no node to mark or to go to: the line
// where two planes this close cross swings round with every wobble of the elements.
export const NODES_FROM_DEG = 0.005;

// The searches for the passes (relative.js) and for the transfer gate (burns.js) look this many times per lap of the
// faster vessel. A pass is missed only where the distance also peaks between the same two looks.
export const LOOKS_PER_LAP = 48;

// The time bars of RNDZ and NODE end this far past what they lead up to, the lit pass or the node, as a share of the time
// to it. And a bar shorter than the second number, s, has no ticks worth drawing: they would stand a pixel apart.
export const BAR_PAST = 0.15;
export const BAR_SHORTEST = 1;

// A closest approach this near, m, is an intercept: near enough to brake there and fly the rest by hand. And inside
// that distance and slower than the second number against the target, m/s, the vessel has arrived.
export const INTERCEPT_WITHIN = 10000;
export const ARRIVED_UNDER = 2;

// An engine counts as running above this thrust, kN. Idle thrust reads exactly 0 (seen in the game), so this is only margin.
export const THRUST_RUNNING_KN = 0.05;

// After a click that sets the game's SAS, the lit button holds for this long, ms. The game takes an update or two to
// answer, and the button must not flick back in between. FLIGHT (aim.js) and LAND (touchdown.js).
export const SAS_HOLD_MS = 500;

// POWER's span, min of game time: the ends a typed number is held to, in the window (charge.js) and for the span SETUP
// keeps for the start of the page (settings.js).
export const SPAN_LEAST_MIN = 1;
export const SPAN_MOST_MIN = 2400;

// Radius of LAND's scope as drawn, px: the range reaches this far from its middle. Its model (touchdown.js) and its
// pictures (land.js) both count with it.
export const LAND_SCOPE_PX = 166;

// LAND's vessel counts as level within this tilt, degrees: the level line is green and the diamond inside its box. The
// model (touchdown.js) tests against it, the diamond's scale (land.js) fills the box at it.
export const LAND_LEVEL_DEG = 2.5;

// Under this height, m, LAND's level view shows the ground (land.js), and its level line lies along the ground instead
// of true level (touchdown.js).
export const LAND_GROUND_FROM_M = 1000;

// LAND's slope grid in kfdp.land.cells has this many cells to a side: one character a cell, the rows from south to north.
// The plugin builds it with the same number (GRID_CELLS in plugin/KfdFlight.Land.cs).
export const LAND_GRID_SIDE = 13;

// The numbers of the DOCK window's rules, kept together: its model (alignment.js) and its pictures (dock.js) each take
// theirs, also the ones only one of the two needs.

// The disc of the two views moves inside this distance along the target port's axis, m. Further out it waits there behind a
// break. The state tag reads FINAL inside the same distance, measured face to face.
export const DOCK_SET_POINT_M = 5;
// The double arrow of a view is drawn from this distance along the axis, m. Under it only its number is left.
export const DOCK_ARROW_FROM_M = 0.5;
// The disc of a view stops this far off the centre line, m, so it stays inside its view.
export const DOCK_ACROSS_MOST_M = 1;
// The cam is a pinhole. Its focal length, px: 1.8 times the radius of its rim.
export const DOCK_CAM_FOCAL_PX = 230;
// Radius of the target port as the cam draws it, m: a stock 1.25 m port and a tenth.
export const DOCK_PORT_RADIUS_M = 0.6875;
// The cam takes the port to be at least this far off, m, so the port stops growing.
export const DOCK_CAM_NEAREST_M = 1;
// Tilt limit, degrees: the game locks two stock ports that face each other within it (captureMinFwdDot 0.998, read in
// Assembly-CSharp.dll). At it a bulge touches the dashed circle of the cam. Over it the angle is amber.
export const DOCK_TILT_LIMIT_DEG = 3.6;
// A bulge never stands higher than this, px.
export const DOCK_BULGE_MOST_PX = 27;
// The shape of a bulge: the cos of the angle from its middle, to this power.
export const DOCK_BULGE_POWER = 9;
// A key that pushes the vessel across the axis is lit from this offset, m: half the width of the green band of the
// tapes, as drawn.
export const DOCK_KEY_OFFSET_M = 0.12;
// A key that turns the vessel is lit from this angle, degrees.
export const DOCK_KEY_ANGLE_DEG = 1;
// H is lit under this closing speed, m/s, and only when no other key is.
export const DOCK_GO_UNDER_MS = 0.05;
// The closing speed limit: 0.2 m/s inside 10 m, further out 2 % of the range per second, 2 m/s at most.
export const DOCK_CLOSING_NEAR_MS = 0.2;
export const DOCK_CLOSING_NEAR_M = 10;
export const DOCK_CLOSING_SHARE = 0.02;
export const DOCK_CLOSING_MOST_MS = 2;
// No time to contact at this closing speed or under, m/s: the vessel is standing still or backing off.
export const DOCK_CONTACT_FROM_MS = 0.01;
