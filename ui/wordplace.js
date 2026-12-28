// Where a word finds room on a picture: how clear a place is of the lines, of the marks and of the words placed before
// it, and the pick among the places offered. Used by the Relmo of RNDZ and by the map of TRACK. No page, no telemetry.

// A word has found its place when nothing is within this of it, px. And once placed it stays until something comes
// this much closer, so it does not hop between two places that are as good.
const WORD_CLEAR = 10;
const WORD_STAY = 4;
// In a crowd a word stays where it is until another place is covered less by more than this, px2.
const COVER_STAY = 40;

/**
 * How close a box [x, y, wide, high] comes to the lines and to what is placed already, px. -1 = it leaves the picture.
 * @param {number[]} [own]  the box of the mark the word belongs to. It does not count: the word is meant to sit next to it.
 */
function clearance(scene, box, own) {
  const [x, y, wide, high] = box;
  if (x < scene.left || x + wide > scene.right || y < scene.top || y + high > scene.bottom) return -1;
  let least = Infinity;
  for (let i = 0; i < scene.dots.length; i += 2) {
    const dx = Math.max(x - scene.dots[i], scene.dots[i] - x - wide, 0);
    const dy = Math.max(y - scene.dots[i + 1], scene.dots[i + 1] - y - high, 0);
    least = Math.min(least, dx * dx + dy * dy);
  }
  for (const other of scene.taken) {
    if (other === own) continue;
    const [ox, oy, oWide, oHigh] = other;
    const dx = Math.max(x - ox - oWide, ox - x - wide, 0);
    const dy = Math.max(y - oy - oHigh, oy - y - high, 0);
    least = Math.min(least, dx * dx + dy * dy);
  }
  return Math.sqrt(least);
}

/**
 * Picks the place for a word: the first of the boxes that is clear, or with none clear the one that is clearest.
 * @param {{spots: Map<string, number>}} view  keeps the place each word took last
 * @param {object} scene  left, right, top, bottom: the picture, px. dots: [x, y, x, y ...] along its lines. taken: the
 *   boxes of the marks and of the words placed before
 * @param {string} key  names the word, so its last place is remembered
 * @param {number[]} [own]  the box of the mark the word belongs to
 * @returns {number[]} the index of the box picked, and how clear it is, px
 */
export function pick(view, scene, key, boxes, own) {
  const scores = boxes.map((box) => clearance(scene, box, own));
  let choice = view.spots.get(key);
  if (!(scores[choice] >= WORD_CLEAR - WORD_STAY)) {
    choice = scores.findIndex((score) => score >= WORD_CLEAR);
    if (choice < 0) choice = scores.indexOf(Math.max(...scores));
  }
  view.spots.set(key, choice);
  return [choice, scores[choice]];
}

/** How much of a box [x, y, wide, high] lies on what is placed already, px2. Infinity = it leaves the picture. */
function covered(scene, box, own) {
  const [x, y, wide, high] = box;
  if (x < scene.left || x + wide > scene.right || y < scene.top || y + high > scene.bottom) return Infinity;
  let sum = 0;
  for (const other of scene.taken) {
    if (other === own) continue;
    const [ox, oy, oWide, oHigh] = other;
    sum += Math.max(Math.min(x + wide, ox + oWide) - Math.max(x, ox), 0) * Math.max(Math.min(y + high, oy + oHigh) - Math.max(y, oy), 0);
  }
  return sum;
}

/**
 * Picks the place for a word as pick() does, and in a crowd, where every box lies on something, the box that is
 * covered least. The parameters are those of pick().
 * @returns {number} the index of the box picked
 */
export function pickInCrowd(view, scene, key, boxes, own) {
  const last = view.spots.get(key);
  const [choice, score] = pick(view, scene, key, boxes, own);
  if (score > 0) return choice;
  const cover = boxes.map((box) => covered(scene, box, own));
  let least = cover.indexOf(Math.min(...cover));
  if (cover[last] <= cover[least] + COVER_STAY) least = last;
  view.spots.set(key, least);
  return least;
}
