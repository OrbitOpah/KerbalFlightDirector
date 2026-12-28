// Closed outlines round the part of a grid that is over a level, by marching squares: the too-steep ground of LAND, and
// the land and the lines of one height on TRACK's map. Numbers in, numbers out. No page, no telemetry. A place is [x, y].

// Which sides of a square a line joins, per set of corners that are over the level: 1 south-west, 2 south-east, 4 north-east,
// 8 north-west. B, R, T, L = the bottom, right, top and left side. 5 and 10 are the two saddles, see crossings().
const JOINS = {
  1: ["LB"], 2: ["BR"], 3: ["LR"], 4: ["RT"], 6: ["BT"], 7: ["LT"], 8: ["TL"], 9: ["BT"],
  11: ["RT"], 12: ["LR"], 13: ["BR"], 14: ["LB"],
};
const SADDLES = { 5: { joined: ["BR", "TL"], apart: ["LB", "RT"] }, 10: { joined: ["LB", "RT"], apart: ["BR", "TL"] } };

/**
 * Where the line of a level crosses the sides of the squares between the samples, and which crossings it joins.
 * @returns {{places: Map, links: Map}} per crossing its place, and the crossings next to it on the line
 */
function crossings(over, rows, cols, shift) {
  // Where a line crosses the side of a square, kept per side: two squares share a side, and both get the same place.
  const places = new Map();
  const links = new Map();
  const link = (from, to) => {
    if (!links.has(from)) links.set(from, []);
    links.get(from).push(to);
  };

  for (let row = 0; row < rows - 1; row += 1) {
    for (let col = 0; col < cols - 1; col += 1) {
      const sw = over(row, col);
      const se = over(row, col + 1);
      const ne = over(row + 1, col + 1);
      const nw = over(row + 1, col);
      const corners = (sw > 0 ? 1 : 0) + (se > 0 ? 2 : 0) + (ne > 0 ? 4 : 0) + (nw > 0 ? 8 : 0);
      if (corners === 0 || corners === 15) continue;

      const x = col + shift;
      const y = row + shift;
      const sides = {
        B: [row * cols + col, [x + sw / (sw - se), y]],
        T: [(row + 1) * cols + col, [x + nw / (nw - ne), y + 1]],
        L: [rows * cols + row * cols + col, [x, y + sw / (sw - nw)]],
        R: [rows * cols + row * cols + col + 1, [x + 1, y + se / (se - ne)]],
      };
      // A saddle has two corners over the level across from each other. They are one area when the middle of the square is
      // over it too.
      const saddle = SADDLES[corners];
      const joins = saddle === undefined ? JOINS[corners] : sw + se + ne + nw > 0 ? saddle.joined : saddle.apart;
      for (const [from, to] of joins) {
        places.set(sides[from][0], sides[from][1]);
        places.set(sides[to][0], sides[to][1]);
        link(sides[from][0], sides[to][0]);
        link(sides[to][0], sides[from][0]);
      }
    }
  }
  return { places, links };
}

/** Every crossing has two neighbours. Walking from one to the next comes back to the start: one outline. */
function walk(places, links) {
  const outlines = [];
  const walked = new Set();
  for (const start of places.keys()) {
    if (walked.has(start)) continue;
    const outline = [];
    let last = null;
    let at = start;
    while (!walked.has(at)) {
      walked.add(at);
      outline.push(places.get(at));
      const [one, other] = links.get(at);
      const next = one === last ? other : one;
      last = at;
      at = next;
    }
    outlines.push(outline);
  }
  return outlines;
}

/**
 * Everything over a level as closed outlines, by marching squares through a grid of samples.
 * @param {(row: number, col: number) => number} over  how far a sample is over the level, 0 or less = not over it
 * @param {number} rows  samples from south to north, and cols from west to east
 * @param {number} shift  the sample of row r and column c lies at [c + shift, r + shift]
 * @returns {number[][][]} one list of places per outline
 */
export function outlinesOver(over, rows, cols, shift) {
  const { places, links } = crossings(over, rows, cols, shift);
  return walk(places, links);
}
