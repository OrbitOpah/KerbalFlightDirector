// The pictures of the XFER window: the two pages and their buttons, the tracks of REACH with the scale, the stages and the
// delta-v on board, the calendar of WINDOWS, the phase picture and the ejection picture of the picked trip, and the
// controls, which take the clicks for the model (transfer.js). The numbers in the boxes are ordinary live pieces.

import * as transfer from "./transfer.js";
import { TURN, clamp } from "./maths.js";
import { colour, display, lineOf, partsOf, px1, set, write } from "./svg.js";

// What the pictures show: the fields page, reach, calendar and trip of transfer.update().
const PAGE = "kfd.xfer.page";
const REACH = "kfd.xfer.reach";
const CALENDAR = "kfd.xfer.calendar";
const TRIP = "kfd.xfer.trip";

// The dotted line that leads from a track to its numbers starts this far behind the track's last mark, px.
const FOLLOW_GAP_PX = 10;
// The grey part of a track starts this far behind the white line of the delta-v on board, px: clear of its 3 px.
const BOARD_GAP_PX = 2;
// A track or a flight that runs past the end of its scale stops this far before it, px, where its arrow head starts.
const HEAD_ROOM_PX = 2;
// A stage's name stands under its part of the bar when the part is this much wider than the name, px.
const STAGE_NAME_ROOM_PX = 6;
// The two lines of the phase angle start this far from the centre, px, and end this far past the angle's arc.
const PHASE_LINE_FROM_PX = 8;
const PHASE_LINE_PAST_PX = 2;
// The path of a trip is drawn in this many straight pieces, and stops this far before the place it arrives at, rad:
// its arrow head must not sit under the mark there.
const PATH_PIECES = 40;
const PATH_SHORT = 0.21;
// An arrow head: the two barbs stand at this angle to the line, rad, and are this long, px, on a thin line and on a path.
const BARB_ANGLE = 0.47;
const BARB_THIN_PX = 7;
const BARB_PATH_PX = 9;

// The pictures as read from the drawing, null before XFER was first shown.
let pagesView = null;
let reachView = null;
let calendarView = null;
let actionsView = null;
// The control under the mouse, null = none.
let hovered = null;

// One button: its box, and its word or its arrow.
function readButton(el) {
  return { el, box: el.querySelector('[data-part="box"]'), mark: el.querySelector('[data-part="text"], [data-part="arrow"]') };
}

// state: "on" = lit, "off" = it can be pressed, "gone" = the outline of a control that cannot be used.
function paintButton(button, state) {
  const colour = `data-color-${state}`;
  button.box.style.fill = button.box.getAttribute(state === "gone" ? "data-color-gone-fill" : colour);
  button.box.style.stroke = button.box.getAttribute(hovered === button.el && state !== "gone" ? "data-color-hover" : colour);
  // A word is filled and an arrow is a line.
  const paint = button.mark.localName === "text" ? "fill" : "stroke";
  button.mark.style[paint] = button.mark.getAttribute(colour);
}

// A mark of a track or of the calendar: the group that is moved to its place, and its shapes, which take the colours.
function readMark(el) {
  return { el, shapes: [...el.children] };
}

// within: the delta-v on board reaches it. picked: it stands on the band of the picked row, which shows through it.
function paintMark(mark, within, picked) {
  for (const shape of mark.shapes) {
    shape.style.stroke = shape.getAttribute(within ? "data-color-on" : "data-color-off");
    if (shape.hasAttribute("data-color-band")) shape.style.fill = shape.getAttribute(picked ? "data-color-band" : "data-color-ground");
  }
}

function moveTo(els, x, y = 0) {
  set(els, "transform", `translate(${px1(x)},${px1(y)})`);
}

// The band, the green tag and the names of the rows: the one on the tag has its colour on green. at: its place among the rows, -1 = none of them is picked.
function paintPick(view, at) {
  display(view.band, at >= 0);
  display(view.tag, at >= 0);
  view.rows.forEach((place, row) => colour([...place.name, ...(place.moon ?? [])], "fill", row === at));
  if (at < 0) return;
  const place = view.rows[at];
  moveTo(view.band, 0, place.top - view.rows[0].top);
  const nameEl = (place.row.moon ? place.moon : place.name)[0];
  set(view.tag, "x", Number(nameEl.getAttribute("x")) - view.pad);
  set(view.tag, "y", place.top + 1);
  // 0 = the page is not displayed, and nothing on it can be measured: the tag keeps its width until it is.
  const length = nameEl.getComputedTextLength();
  if (length > 0) set(view.tag, "width", px1(length + 2 * view.pad));
}

// The counter and the two arrows of a list that is longer than its rows.
function paintScroll(view, list) {
  display(view.scroll, list.count !== undefined);
  const lines = [list.count ?? ""].flat();
  view.counts.forEach((count, at) => write([count], lines[at] ?? ""));
  for (const arrow of view.arrows) paintButton(arrow, list[arrow.el.getAttribute("data-xfer")] === true ? "off" : "gone");
}

function paintMessage(view, list) {
  display(view.message, list.message !== undefined);
  write(view.message, list.message ?? "");
}

function paintPages(view) {
  const page = view.read(PAGE);
  if (page === undefined) return;
  for (const each of view.pages) display([each.el], each.el.getAttribute("data-page") === page);
  for (const button of view.buttons) paintButton(button, button.el.getAttribute("data-show") === page ? "on" : "off");
  // A page that was not displayed could not measure its tag.
  if (reachView !== null) paintReach(reachView);
  if (calendarView !== null) paintCalendar(calendarView);
}

/**
 * Reads the pages: the two buttons, which carry data-show, and the two page groups, which carry data-page.
 * @param {SVGGElement} el  the group with data-plot="xfer-pages"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readPagesPlot(el, read) {
  pagesView = {
    names: [PAGE],
    read,
    pages: [...el.querySelectorAll("[data-page]")].map((page) => ({ el: page })),
    buttons: [...el.querySelectorAll('[data-xfer="page"]')].map(readButton),
    show: paintPages,
  };
  return pagesView;
}

// The arrow head of a planet that opens to its moons: bright on the picked row and under the mouse.
function paintHead(place) {
  const row = place.row;
  display([place.openEl], row.opens !== undefined);
  display(place.headShut, row.opens === "shut");
  display(place.headOpen, row.opens === "open");
  const colour = hovered === place.openEl ? "data-color-hover" : row.picked ? "data-color-on" : "data-color-off";
  for (const head of [...place.headShut, ...place.headOpen]) head.style.stroke = head.getAttribute(colour);
}

// The track of a row: its marks at their delta-v, white as far as the delta-v on board reaches and grey from there on.
// scale: xOf (the x of a delta-v), end (the x of the scale's end), board (the x of the delta-v on board, Infinity without).
function paintTrack(view, place, row, scale) {
  let far;
  for (const [name, dv] of [["orbit", row.orbit], ["land", row.land], ["home", row.back]]) {
    const mark = place.marks[name];
    const x = dv === undefined ? undefined : scale.xOf(dv);
    // A mark past the end of the scale is not drawn: the track ends in an arrow head there.
    display([mark.el], x <= scale.end);
    if (x === undefined) continue;
    far = Math.max(far ?? x, x);
    if (x > scale.end) continue;
    moveTo([mark.el], x);
    paintMark(mark, x <= scale.board, row.picked);
  }

  const past = far > scale.end;
  const last = Math.min(far, scale.end - HEAD_ROOM_PX);
  display(place.line, far !== undefined);
  display(place.over, far > scale.board);
  display(place.end, past);
  display(place.follow, far !== undefined && !past && far + FOLLOW_GAP_PX < scale.follow);
  if (far === undefined) return;
  moveTo(place.end, scale.end);
  // The arrow head has the colour of the track that reaches it: white only without a delta-v on board to end it.
  for (const head of place.end) head.style.stroke = head.getAttribute(scale.board > scale.end ? "data-color-on" : "data-color-off");
  set(place.line, "x2", px1(Math.min(last, scale.board)));
  if (far > scale.board) {
    set(place.over, "x1", px1(scale.board + BOARD_GAP_PX));
    set(place.over, "x2", px1(last));
  }
  set(place.follow, "x1", px1(far + FOLLOW_GAP_PX));
  set(place.follow, "x2", scale.follow);
}

function paintReachRow(view, place, row, scale) {
  display([place.el], row !== undefined);
  place.row = row;
  if (row === undefined) return;

  display(place.name, !row.moon);
  display(place.moon, row.moon);
  display(place.corner, row.moon);
  write(row.moon ? place.moon : place.name, row.name);
  paintHead(place);
  display(place.edges, row.picked);
  // In a round trip Orbit and Land stand a column to the left, and Back takes the place of Land.
  moveTo(place.cells, scale.round ? -view.shift : 0);
  display(place.back, scale.round);
  paintTrack(view, place, row, scale);
}

// The delta-v on board: the white line with its field, and under the scale the bar of the stages, a divider and a dotted
// line where one stage ends and the next begins, and each stage's name where its part of the bar has room for it.
function paintBoard(view, reach, scale) {
  const shown = reach.onBoard !== undefined;
  display(view.board, shown);
  display(view.bar, shown);
  // The line stands on a half px, where its 3 px are sharp.
  const sharp = (x) => Math.floor(x) + 0.5;
  const end = shown ? sharp(scale.board) : view.x0;
  if (shown) {
    moveTo(view.board, end);
    // The bar starts behind the line of the scale: with next to nothing on board there is none.
    set(view.bar, "width", Math.max(0, end - Number(view.bar[0].getAttribute("x"))));
  }

  let sum = 0;
  let from = view.x0;
  reach.stages.forEach((stage, at) => {
    sum += stage.dv;
    const last = at === reach.stages.length - 1;
    const to = last ? end : Math.min(sharp(scale.xOf(sum)), end);
    const [divider, line, name] = [view.dividers[at], view.stageLines[at], view.stageNames[at]];
    // The drawing has one divider and one name less than a vessel can have stages: the stages past them go unmarked.
    if (divider !== undefined) {
      display([divider, line], !last);
      moveTo([divider, line], to);
    }
    if (name !== undefined) {
      const fits = to - from >= stage.name.length * view.letter + STAGE_NAME_ROOM_PX;
      display([name], fits);
      write([name], stage.name);
      set([name], "x", px1((from + to) / 2));
    }
    from = to;
  });
  for (const pool of [view.dividers, view.stageLines, view.stageNames]) display(pool.slice(reach.stages.length), false);
}

function paintReachControls(view, reach) {
  paintScroll(view, reach);
  for (const button of view.buttons) {
    const lit = {
      to: () => button.el.getAttribute("data-to") === (reach.land ? "land" : "orbit"),
      trip: () => button.el.getAttribute("data-trip") === (reach.round ? "round" : "oneway"),
      aero: () => reach.aero,
    }[button.el.getAttribute("data-xfer")];
    paintButton(button, lit() ? "on" : "off");
  }
}

function paintReach(view) {
  const reach = view.read(REACH);
  if (reach === undefined) return;

  // In a round trip the scale gives room to one more column of numbers.
  const end = view.x1 - (reach.round ? view.shift : 0);
  const xOf = (dv) => view.x0 + dv / reach.scale * (end - view.x0);
  const scale = {
    xOf,
    end,
    round: reach.round,
    board: reach.onBoard === undefined ? Infinity : xOf(reach.onBoard),
    follow: view.follow - (reach.round ? view.shift : 0),
  };

  moveTo(view.heads, reach.round ? -view.shift : 0);
  display(view.headBack, reach.round);
  display(view.legendHome, reach.round);
  set(view.base, "x2", end + view.baseOver);
  view.ticks.forEach((tick, at) => moveTo([tick], view.x0 + at * (end - view.x0) / (view.ticks.length - 1)));

  paintBoard(view, reach, scale);
  view.rows.forEach((place, at) => paintReachRow(view, place, reach.rows[at], scale));
  paintPick(view, reach.rows.findIndex((row) => row.picked));
  paintReachControls(view, reach);
  paintMessage(view, reach);
}

function readReachRow(el) {
  const parts = partsOf(el);
  return {
    el,
    // The y of the top of the row's place.
    top: Number(parts("hit")[0].getAttribute("y")),
    openEl: parts("open")[0],
    headShut: parts("head-shut"),
    headOpen: parts("head-open"),
    corner: parts("corner"),
    name: parts("name"),
    moon: parts("moon"),
    line: parts("line"),
    over: parts("over"),
    end: parts("end"),
    follow: parts("follow"),
    marks: { orbit: readMark(parts("orbit")[0]), land: readMark(parts("land")[0]), home: readMark(parts("home")[0]) },
    cells: parts("cells"),
    back: parts("back"),
    edges: parts("edge"),
    // The row it shows, as the model handed it over. undefined = the place is not taken.
    row: undefined,
  };
}

// What the two lists share: the band and the tag of the picked row, the counter with its arrows, and the grey line.
function readList(el) {
  const parts = partsOf(el);
  return {
    band: parts("band"),
    tag: parts("tag"),
    // The tag reaches this far past the name on each side, px.
    pad: Number(parts("tag")[0].getAttribute("data-pad")),
    scroll: parts("scroll"),
    counts: parts("count"),
    arrows: ["up", "down"].map((name) => readButton(el.querySelector(`[data-xfer="${name}"]`))),
    message: parts("message"),
  };
}

/**
 * Reads REACH. The group carries data-x0 and data-x1 (the x of 0 and of the scale's end in a one way trip), data-shift (the
 * px that end and the columns Orbit and Land move left in a round trip) and data-follow (the x where the dotted lines end).
 * @param {SVGGElement} el  the group with data-plot="xfer-reach"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readReachPlot(el, read) {
  const parts = partsOf(el);
  const number = (name) => Number(el.getAttribute(name));
  const stageNames = parts("stage-name");
  reachView = {
    names: [REACH],
    read,
    ...readList(el),
    x0: number("data-x0"),
    x1: number("data-x1"),
    shift: number("data-shift"),
    follow: number("data-follow"),
    rows: [...el.querySelectorAll('[data-xfer="row"]')].map(readReachRow),
    heads: parts("heads"),
    headBack: parts("head-back"),
    legendHome: parts("legend-home"),
    base: parts("base"),
    // The line under the tracks reaches this far past the end of the scale, px.
    baseOver: Number(parts("base")[0].getAttribute("x2")) - number("data-x1"),
    ticks: parts("tick"),
    board: parts("board"),
    bar: parts("bar"),
    dividers: parts("divider"),
    stageLines: parts("stage-line"),
    stageNames,
    // The px one letter of a stage's name takes, measured on the name as drawn.
    letter: stageNames[0].getComputedTextLength() / stageNames[0].textContent.length,
    buttons: [...el.querySelectorAll('[data-xfer="to"], [data-xfer="trip"], [data-xfer="aero"]')].map(readButton),
    show: paintReach,
  };
  return reachView;
}

// The marks of a row of the calendar: the next window, the flight from it and the arrival, and the windows after it,
// which are taken from the pool. xOf: the x of a time, s from now.
function paintFlight(view, place, row, xOf, pool) {
  const starts = row.marks?.starts ?? [];
  const shown = starts.length > 0;
  const from = shown ? xOf(starts[0]) : 0;
  const to = shown ? xOf(starts[0] + row.marks.flight) : 0;
  const past = to > view.x1;
  // A trip the delta-v on board does not reach is grey and dashed.
  const within = shown && !row.marks.short;

  display([place.window.el], shown);
  display(place.flight, within);
  display(place.over, shown && !within);
  display([place.arrive.el], shown && !past);
  display([place.past.el], shown && past);
  if (!shown) return;
  moveTo([place.window.el], from);
  moveTo([place.arrive.el], to);
  for (const mark of [place.window, place.arrive, place.past]) paintMark(mark, within, row.picked);
  // The arrow head of a flight that runs past the calendar's end is filled in its own colour.
  for (const head of place.past.shapes) head.style.fill = head.style.stroke;
  for (const line of [...place.flight, ...place.over]) {
    set([line], "x1", px1(from));
    set([line], "x2", px1(past ? view.x1 - HEAD_ROOM_PX : to));
  }

  for (const start of starts.slice(1)) {
    const later = pool.shift();
    // The drawing has no more: the windows past them go unmarked.
    if (later === undefined) break;
    display([later], true);
    moveTo([later], xOf(start), place.middle);
    later.style.fill = later.getAttribute(row.picked ? "data-color-band" : "data-color-ground");
  }
}

function paintCalendar(view) {
  const calendar = view.read(CALENDAR);
  if (calendar === undefined) return;

  const xOf = (seconds) => view.x0 + seconds / calendar.span * (view.x1 - view.x0);
  const pool = [...view.later];
  view.rows.forEach((place, at) => {
    const row = calendar.rows[at];
    place.row = row;
    display([place.el], row !== undefined);
    // A trip with a window at every lap has the words for it in the place of the marks, and behind them the mark of a plane
    // to match where its node needs the match.
    display([place.line], row !== undefined && row.every !== true);
    display([place.every], row?.every === true);
    display(place.plain, row?.match !== true);
    display(place.plane, row?.match === true);
    if (row === undefined) return;
    write(place.name, row.name);
    display(place.edges, row.picked);
    paintFlight(view, place, row, xOf, pool);
  });
  for (const spare of pool) display([spare], false);

  paintPick(view, calendar.rows.findIndex((row) => row.picked));
  paintScroll(view, calendar);
  paintMessage(view, calendar);
}

/**
 * Reads the calendar of WINDOWS. The group carries data-x0 and data-x1, the x of now and of the end of its span. The parts
 * "line" and "every" of a row are drawn before the rows, one each in the order of the rows, with the pool "later" over them.
 * @param {SVGGElement} el  the group with data-plot="xfer-calendar"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readCalendarPlot(el, read) {
  const parts = partsOf(el);
  const lines = parts("line");
  const every = parts("every");
  calendarView = {
    names: [CALENDAR],
    read,
    ...readList(el),
    x0: Number(el.getAttribute("data-x0")),
    x1: Number(el.getAttribute("data-x1")),
    later: parts("later"),
    rows: [...el.querySelectorAll('[data-xfer="row"]')].map((rowEl, at) => {
      const rowParts = partsOf(rowEl);
      return {
        el: rowEl,
        top: Number(rowParts("hit")[0].getAttribute("y")),
        // The y of the row's line, on which its marks stand.
        middle: Number(lines[at].getAttribute("y1")),
        line: lines[at],
        every: every[at],
        // Inside "every": the line right behind its words, and the mark of a plane to match with the line behind that.
        plain: partsOf(every[at])("plain"),
        plane: partsOf(every[at])("plane"),
        name: rowParts("name"),
        flight: rowParts("flight"),
        over: rowParts("over"),
        window: readMark(rowParts("window")[0]),
        arrive: readMark(rowParts("arrive")[0]),
        past: readMark(rowParts("past")[0]),
        edges: rowParts("edge"),
        row: undefined,
      };
    }),
    show: paintCalendar,
  };
  return calendarView;
}

// The two barbs of an arrow head at a tip, for a line that arrives there going the way of [dx, dy].
function barbs([x, y], [dx, dy], length) {
  const along = Math.atan2(dy, dx) + Math.PI;
  const barb = (turn) => [x + length * Math.cos(along + turn), y + length * Math.sin(along + turn)];
  return lineOf([barb(BARB_ANGLE), [x, y], barb(-BARB_ANGLE)]);
}

// An arc round a centre from one angle to another, the short or the long way as sweep says: 0 = counter-clockwise on the
// screen, 1 = clockwise. turn: how far round it goes, rad.
function arcOf(place, radius, from, to, turn, sweep) {
  const [x0, y0] = place(radius, from);
  const [x1, y1] = place(radius, to);
  return `M${px1(x0)},${px1(y0)}A${radius} ${radius} 0 ${turn > Math.PI ? 1 : 0} ${sweep} ${px1(x1)},${px1(y1)}`;
}

// The phase picture: the two bodies on their orbits now with the angle between them, where they stand when the vessel
// leaves, and its way from the one orbit to the other. Angles count counter-clockwise, as the bodies go round.
function paintPhase(view) {
  const phase = view.read(TRIP)?.phase;
  const place = (radius, angle) => [view.cx + radius * Math.cos(angle), view.cy - radius * Math.sin(angle)];
  // The way a body at an angle goes on the screen.
  const onward = (angle) => [-Math.sin(angle), -Math.cos(angle)];
  const [near, far] = phase?.outward ? [view.inner, view.outer] : [view.outer, view.inner];
  const spot = (els, shown, radius, angle) => {
    display(els, shown);
    if (!shown) return;
    const [x, y] = place(radius, angle);
    set(els, "cx", px1(x));
    set(els, "cy", px1(y));
  };
  const line = (els, shown, angle) => {
    display(els, shown);
    if (shown) set(els, "d", lineOf([place(PHASE_LINE_FROM_PX, angle), place(view.angle + PHASE_LINE_PAST_PX, angle)]));
  };

  const both = phase?.dest !== undefined;
  spot(view.origin, phase !== undefined, near, phase?.origin);
  spot(view.dest, both, far, phase?.dest);
  line(view.originLine, both, phase?.origin);
  line(view.destLine, both, phase?.dest);
  display(view.arc, both);
  display(view.arcHeads, both);
  if (both) {
    const turn = ((phase.dest - phase.origin) % TURN + TURN) % TURN;
    set(view.arc, "d", arcOf(place, view.angle, phase.origin, phase.dest, turn, 0));
    const back = onward(phase.origin).map((part) => -part);
    const head = (angle, way) => barbs(place(view.angle, angle), way, BARB_THIN_PX);
    set(view.arcHeads, "d", head(phase.origin, back) + head(phase.dest, onward(phase.dest)));
  }

  const leaves = phase?.originThen !== undefined;
  spot(view.originThen, leaves, near, phase?.originThen);
  spot(view.destThen, phase?.destThen !== undefined, far, phase?.destThen);
  display(view.way, leaves);
  display(view.wayHead, leaves);
  display(view.arrive, leaves);
  if (!leaves) return;
  // From the one circle to the other as half an ellipse with the centre in one focus goes, laid round the centre by the
  // angle the trip sweeps. Without that angle: half a turn, the half ellipse itself.
  const sweep = phase.sweep ?? Math.PI;
  const points = Array.from({ length: PATH_PIECES + 1 }, (_, at) => {
    const share = at / PATH_PIECES * (1 - PATH_SHORT / sweep);
    return place(2 * near * far / (near + far + (far - near) * Math.cos(Math.PI * share)), phase.originThen + sweep * share);
  });
  const [before, tip] = points.slice(-2);
  set(view.way, "d", lineOf(points));
  set(view.wayHead, "d", barbs(tip, [tip[0] - before[0], tip[1] - before[1]], BARB_PATH_PX));
  moveTo(view.arrive, ...place(far, phase.arrive));
}

/**
 * Reads the phase picture. The group carries data-cx and data-cy, its centre, data-inner and data-outer, the radius of
 * its two circles, and data-angle, the radius of the arc of the angle.
 * @param {SVGGElement} el  the group with data-plot="xfer-phase"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readPhasePlot(el, read) {
  const parts = partsOf(el);
  const number = (name) => Number(el.getAttribute(name));
  return {
    names: [TRIP],
    read,
    cx: number("data-cx"),
    cy: number("data-cy"),
    inner: number("data-inner"),
    outer: number("data-outer"),
    angle: number("data-angle"),
    origin: parts("origin"),
    dest: parts("dest"),
    originLine: parts("origin-line"),
    destLine: parts("dest-line"),
    arc: parts("arc"),
    arcHeads: parts("arc-heads"),
    originThen: parts("origin-then"),
    destThen: parts("dest-then"),
    way: parts("way"),
    wayHead: parts("way-head"),
    arrive: parts("arrive"),
    show: paintPhase,
  };
}

// The ejection picture: the body's direction of travel is up, the vessel goes round counter-clockwise, and the burn
// stands back from the direction of travel by the angle, which on the screen is clockwise.
function paintEject(view) {
  const eject = view.read(TRIP)?.eject;
  const shown = eject !== undefined;
  for (const part of [view.arc, view.arcHead, view.way, view.wayHead, view.burn]) display(part, shown);
  if (!shown) return;

  const up = Math.PI / 2;
  const at = up - eject.angle;
  const place = (radius, angle) => [view.cx + radius * Math.cos(angle), view.cy - radius * Math.sin(angle)];
  moveTo(view.burn, ...place(view.orbit, at));
  set(view.arc, "d", arcOf(place, view.arc0, up, at, eject.angle, 1));
  set(view.arcHead, "d", barbs(place(view.arc0, at), [Math.sin(at), Math.cos(at)], BARB_THIN_PX));

  // The path out, with its lowest point at the burn, as far as the picture reaches or the path goes.
  const wide = view.orbit * (1 + eject.ecc);
  const last = Math.acos(clamp((wide / view.reach - 1) / eject.ecc, -1, 1));
  const points = Array.from({ length: PATH_PIECES + 1 }, (_, piece) => {
    const nu = piece / PATH_PIECES * last;
    return place(wide / (1 + eject.ecc * Math.cos(nu)), at + nu);
  });
  // A path that runs at the words over or under the picture stops short of them.
  const out = points.findIndex(([, y]) => y < view.top || y > view.bottom);
  const path = out < 0 ? points : points.slice(0, Math.max(out, 2));
  const [before, tip] = path.slice(-2);
  set(view.way, "d", lineOf(path));
  set(view.wayHead, "d", barbs(tip, [tip[0] - before[0], tip[1] - before[1]], BARB_PATH_PX));
}

/**
 * Reads the ejection picture. The group carries data-cx and data-cy (the body's centre), data-orbit and data-arc (the radius
 * of the vessel's orbit and of the angle's arc), data-reach (how far out the path goes) and data-top and data-bottom (its y).
 * @param {SVGGElement} el  the group with data-plot="xfer-eject"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readEjectPlot(el, read) {
  const parts = partsOf(el);
  const number = (name) => Number(el.getAttribute(name));
  return {
    names: [TRIP],
    read,
    cx: number("data-cx"),
    cy: number("data-cy"),
    orbit: number("data-orbit"),
    arc0: number("data-arc"),
    reach: number("data-reach"),
    top: number("data-top"),
    bottom: number("data-bottom"),
    arc: parts("arc"),
    arcHead: parts("arc-head"),
    way: parts("way"),
    wayHead: parts("way-head"),
    burn: parts("burn"),
    show: paintEject,
  };
}

function paintActions(view) {
  const keys = view.read(TRIP)?.keys;
  for (const button of view.buttons) paintButton(button, keys?.[button.el.getAttribute("data-act")] ?? "gone");
}

/**
 * Reads the actions of the picked trip, MATCH PLANE of its third row with them. A button carries data-act, its name in the
 * keys of transfer.update().
 * @param {SVGGElement} el  the group with data-plot="xfer-actions"
 * @param {(name: string) => *} read  the binder's value of a name, undefined for no data
 * @returns {object} a piece for binder.js: names to subscribe to and show()
 */
export function readActionsPlot(el, read) {
  actionsView = {
    names: [TRIP],
    read,
    buttons: [...el.querySelectorAll('[data-xfer="act"]')].map(readButton),
    show: paintActions,
  };
  return actionsView;
}

// Repaints what the mouse can change the look of: the buttons, the arrows and the arrow heads.
function repaintControls() {
  if (pagesView !== null) paintPages(pagesView);
  if (actionsView !== null) paintActions(actionsView);
}

/**
 * The bright outline on the control under the mouse.
 * @param {Element|null} el  a [data-xfer] element, or null for none
 */
export function hoverControl(el) {
  if (el === hovered) return;
  hovered = el;
  repaintControls();
}

/**
 * A click on a control: a page button, a row or the arrow head of a row, a scroll arrow, a trip button or an action.
 * @param {Element} el  the [data-xfer] element that was hit
 * @param {() => void} refresh  repaints the window at once, for a change that no update from the game brings
 */
export function clickControl(el, refresh) {
  const name = el.getAttribute("data-xfer");
  if (name === "act") {
    transfer.act(el.getAttribute("data-act"));
    return;
  }
  if (name === "row" || name === "open") {
    const place = [...reachView.rows, ...calendarView.rows].find((each) => each.el === el || each.openEl === el);
    if (place.row === undefined) return;
    if (name === "row") transfer.pick(place.row.body);
    else transfer.open(place.row.body);
  } else if (name === "page") transfer.show(el.getAttribute("data-show"));
  else if (name === "up" || name === "down") transfer.scroll(name === "up" ? -1 : 1);
  else if (name === "to") transfer.choose("land", el.getAttribute("data-to") === "land");
  else if (name === "trip") transfer.choose("round", el.getAttribute("data-trip") === "round");
  else transfer.choose("aero");
  refresh();
}
