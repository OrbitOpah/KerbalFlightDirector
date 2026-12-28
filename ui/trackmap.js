// Places on TRACK's map: where a longitude and a latitude lie in the view the map shows, and lines through such places.
// For the pictures of the window (track.js, trackstand.js). A piece is the map as track.js reads it: room is where it
// stands in the drawing, view what it shows of the body (viewIn()).

import { px1 } from "./svg.js";

/**
 * The view of the model (mapview.js) as the map draws it: with turn, the px once round the body is wide.
 * @param {{w: number}} room  where the map stands in the drawing
 */
export function viewIn(room, view) {
  return { ...view, turn: view.whole ? room.w : room.w * 360 / view.lonSpan };
}

/**
 * A place on the map, px. The longitude is taken as it stands: one that runs on past 180 or -180, as those of a line
 * do, lies off the whole body's map to the right or the left.
 */
export function placeOf(piece, [lon, lat]) {
  const { x, y, w, h } = piece.room;
  const { west, north, lonSpan, latSpan } = piece.view;
  return [x + (lon - west) / lonSpan * w, y + (north - lat) / latSpan * h];
}

/**
 * One place on the map, px: its longitude is counted on the turn of the body that starts at the left edge of the view, so
 * a place the view shows lies on the map whichever side of 180 it is on.
 */
export function spotOf(piece, [lon, lat]) {
  return placeOf(piece, [lon + 360 * Math.ceil((piece.view.west - lon) / 360), lat]);
}

/** An x that lies off the turn of the body the map starts with, as the place on that turn it stands for. */
export function onMap(piece, x) {
  const { x: left } = piece.room;
  const wide = piece.view.turn;
  return left + ((x - left) % wide + wide) % wide;
}

/** "M x,y L x,y ..." through places on the map, px. */
export function lineOf(places) {
  return "M" + places.map(([x, y]) => `${px1(x)},${px1(y)}`).join("L");
}

/**
 * A line through places on the map that lie off it to the right or the left, as places of a line that runs on past the
 * edges of the whole body do: cut where it leaves one turn of the body and carried on from the other side.
 * @param {number[][]} spots  [x, y] in px, the x not folded
 * @returns {{d: string, top: number, foot: number, long: number}} the path, its highest and its lowest y and its length, px
 */
export function trackLine(piece, spots) {
  const { x: left } = piece.room;
  const wide = piece.view.turn;
  const turnOf = (spot) => Math.floor((spot[0] - left) / wide);
  let part = [];
  let d = "";
  let top = Infinity;
  let foot = -Infinity;
  let long = 0;
  spots.forEach(([x, y], i) => {
    const turn = turnOf([x, y]);
    if (i > 0) {
      const [lastX, lastY] = spots[i - 1];
      const lastTurn = turnOf(spots[i - 1]);
      long += Math.hypot(x - lastX, y - lastY);
      if (turn !== lastTurn) {
        // The edge of the map between the two, as a place on the turn of each: its right edge for one, its left for the other.
        const edge = left + Math.max(turn, lastTurn) * wide;
        const edgeY = lastY + (y - lastY) * (edge - lastX) / (x - lastX);
        d += lineOf([...part, [edge - lastTurn * wide, edgeY]]);
        part = [[edge - turn * wide, edgeY]];
      }
    }
    part.push([x - turn * wide, y]);
    top = Math.min(top, y);
    foot = Math.max(foot, y);
  });
  return { d: d + lineOf(part), top, foot, long };
}

/**
 * Where a line is at a game time, between the two of its places round that time.
 * @param {number[][]} places  [longitude, latitude, game time] each, as the model hands a line out
 * @returns {number[]|null} [x, y] in px, the x not folded. null = the line is not flown at that time
 */
export function spotAt(piece, places, ut) {
  if (!(ut >= places[0][2] && ut <= places[places.length - 1][2])) return null;
  let low = 0;
  let high = places.length - 1;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (places[middle][2] <= ut) low = middle;
    else high = middle;
  }
  const [from, to] = [places[low], places[high]].map((place) => placeOf(piece, place));
  const lasts = places[high][2] - places[low][2];
  const part = lasts > 0 ? (ut - places[low][2]) / lasts : 0;
  return [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part];
}

/** The spots of a line between two game times, its ends where the line is at those times. Empty = none of it. */
export function stretch(piece, places, from, to) {
  const begin = Math.max(from, places[0][2]);
  const end = Math.min(to, places[places.length - 1][2]);
  if (!(end > begin)) return [];
  const between = places.filter((place) => place[2] > begin && place[2] < end).map((place) => placeOf(piece, place));
  return [spotAt(piece, places, begin), ...between, spotAt(piece, places, end)];
}
