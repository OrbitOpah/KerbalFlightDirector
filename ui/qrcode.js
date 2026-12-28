// A QR code for a short text, as a grid of dark and light modules: the text as bytes, error correction level L, versions
// 1 to 5, the mask picked by the penalty rules of ISO/IEC 18004. No page, no telemetry.

// By version, 1 to 5, at level L: the data codewords and the error correction codewords. Each is one block, so nothing
// is interleaved, and none of these versions carries version information.
const DATA_WORDS = [19, 34, 55, 80, 108];
const CHECK_WORDS = [7, 10, 15, 20, 26];
// In front of the data: the mode, 4 bits, and the count of bytes, 8 bits in every version under 10.
const MODE_BYTES = 0b0100;
const MODE_BITS = 4;
const COUNT_BITS = 8;
// The two bytes that fill the room after the data, in turn.
const PAD_WORDS = [0xec, 0x11];
// The field of the Reed-Solomon code, GF(256): x^8 + x^4 + x^3 + x^2 + 1.
const FIELD_POLY = 0x11d;
// The format information: level L in its two upper bits, the mask in the three under them, BCH(15,5) with this
// generator, and the pattern the 15 bits are turned over with.
const LEVEL_L = 0b01;
const FORMAT_POLY = 0x537;
const FORMAT_FLIP = 0x5412;
// A code of version 1 is this many modules wide, and each version adds as many as the second number.
const SIZE_FIRST = 21;
const SIZE_STEP = 4;
// A finder is 7 modules wide. The timing patterns run along row 6 and column 6, the format information along row 8
// and column 8.
const FINDER = 7;
const TIMING = 6;
const FORMAT_LINE = 8;
// The penalty rules: a run of one colour from this length on, a block of 2 x 2, a row of modules that looks like a
// finder, and each 5 % the dark modules are away from half.
const RUN_FROM = 5;
const RUN_POINTS = 3;
const BLOCK_POINTS = 3;
const FINDER_LIKE = [
  [true, false, true, true, true, false, true, false, false, false, false],
  [false, false, false, false, true, false, true, true, true, false, true],
];
const FINDER_POINTS = 40;
const SHARE_STEP = 5;
const SHARE_POINTS = 10;

// Whether the mask of this number turns the module at a row and a column over.
const MASKS = [
  (row, col) => (row + col) % 2 === 0,
  (row) => row % 2 === 0,
  (row, col) => col % 3 === 0,
  (row, col) => (row + col) % 3 === 0,
  (row, col) => (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0,
  (row, col) => ((row * col) % 2) + ((row * col) % 3) === 0,
  (row, col) => (((row * col) % 2) + ((row * col) % 3)) % 2 === 0,
  (row, col) => (((row + col) % 2) + ((row * col) % 3)) % 2 === 0,
];

/** The data codewords of a version, 1 to 5: mode, count, the bytes, the end mark, and the fill. */
function dataWords(bytes, version) {
  const bits = [];
  const add = (value, count) => {
    for (let bit = count - 1; bit >= 0; bit -= 1) bits.push((value >>> bit) & 1);
  };
  add(MODE_BYTES, MODE_BITS);
  add(bytes.length, COUNT_BITS);
  for (const byte of bytes) add(byte, 8);

  const room = DATA_WORDS[version - 1] * 8;
  // The end mark is four zero bits, fewer where the room ends first. Then zero bits up to a whole byte.
  add(0, Math.min(4, room - bits.length));
  add(0, (8 - (bits.length % 8)) % 8);

  const words = [];
  for (let at = 0; at < bits.length; at += 8) words.push(bits.slice(at, at + 8).reduce((word, bit) => (word << 1) | bit, 0));
  for (let pad = 0; words.length < DATA_WORDS[version - 1]; pad += 1) words.push(PAD_WORDS[pad % 2]);
  return words;
}

/** The product of two elements of GF(256). */
function times(a, b) {
  let product = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    product = (product << 1) ^ ((product >>> 7) * FIELD_POLY);
    product ^= ((b >>> bit) & 1) * a;
  }
  return product;
}

/** The error correction codewords for data codewords: the rest of their division by the generator of that degree. */
function checkWords(data, count) {
  // The generator is the product of (x - 2^i) for i from 0 to count - 1, kept without its leading 1.
  const generator = new Array(count).fill(0);
  generator[count - 1] = 1;
  let root = 1;
  for (let i = 0; i < count; i += 1) {
    for (let j = 0; j < count; j += 1) {
      generator[j] = times(generator[j], root);
      if (j + 1 < count) generator[j] ^= generator[j + 1];
    }
    root = times(root, 2);
  }

  const rest = new Array(count).fill(0);
  for (const word of data) {
    const factor = word ^ rest.shift();
    rest.push(0);
    generator.forEach((term, at) => { rest[at] ^= times(term, factor); });
  }
  return rest;
}

/**
 * The modules every code of a version has: the three finders with their light edges, the timing patterns, the alignment
 * pattern from version 2 on, and the module that is always dark. The room of the format information is kept free.
 * @returns {{size: number, dark: boolean[][], fixed: boolean[][]}} fixed = not a module of the data
 */
function emptyGrid(version) {
  const size = SIZE_FIRST + SIZE_STEP * (version - 1);
  const grid = { size, dark: [], fixed: [] };
  for (let row = 0; row < size; row += 1) {
    grid.dark.push(new Array(size).fill(false));
    grid.fixed.push(new Array(size).fill(false));
  }
  const fix = (row, col, dark) => {
    if (row < 0 || row >= size || col < 0 || col >= size) return;
    grid.dark[row][col] = dark;
    grid.fixed[row][col] = true;
  };

  for (let at = 0; at < size; at += 1) {
    fix(TIMING, at, at % 2 === 0);
    fix(at, TIMING, at % 2 === 0);
  }
  // Rings round a centre, by their number from it. Of a finder the second is light, and the fourth, its edge.
  const rings = (centreRow, centreCol, far, light) => {
    for (let row = -far; row <= far; row += 1) {
      for (let col = -far; col <= far; col += 1) {
        const ring = Math.max(Math.abs(row), Math.abs(col));
        fix(centreRow + row, centreCol + col, !light.includes(ring));
      }
    }
  };
  const corner = (FINDER - 1) / 2;
  const last = size - 1 - corner;
  for (const [row, col] of [[corner, corner], [corner, last], [last, corner]]) rings(row, col, corner + 1, [2, 4]);
  if (version > 1) rings(size - FINDER, size - FINDER, 2, [1]);

  // The format information: a row and a column at the first finder, and their second copy at the other two.
  for (let at = 0; at <= FORMAT_LINE; at += 1) {
    if (!grid.fixed[FORMAT_LINE][at]) fix(FORMAT_LINE, at, false);
    if (!grid.fixed[at][FORMAT_LINE]) fix(at, FORMAT_LINE, false);
  }
  for (let at = 0; at < 8; at += 1) {
    fix(FORMAT_LINE, size - 1 - at, false);
    fix(size - 1 - at, FORMAT_LINE, false);
  }
  fix(size - 8, FORMAT_LINE, true);
  return grid;
}

/** Lays the codewords into the free modules: two columns at a time from the right, up, then down, and so on. */
function placeWords(grid, words) {
  const { size } = grid;
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    // The column of the timing pattern takes no data, and the pairs left of it stand one further left.
    if (right === TIMING) right -= 1;
    const up = ((size - 1 - right) & 2) === 0;
    for (let step = 0; step < size; step += 1) {
      const row = up ? size - 1 - step : step;
      for (const col of [right, right - 1]) {
        if (grid.fixed[row][col]) continue;
        // The modules after the last codeword stay light.
        if (at < words.length * 8) grid.dark[row][col] = ((words[at >>> 3] >>> (7 - (at & 7))) & 1) === 1;
        at += 1;
      }
    }
  }
}

/** Turns over the data modules a mask names. Done twice it leaves the grid as it was. */
function flip(grid, mask) {
  for (let row = 0; row < grid.size; row += 1) {
    for (let col = 0; col < grid.size; col += 1) {
      if (!grid.fixed[row][col] && MASKS[mask](row, col)) grid.dark[row][col] = !grid.dark[row][col];
    }
  }
}

/** Writes the format information for a mask into its two places. */
function writeFormat(grid, mask) {
  const { size, dark } = grid;
  const data = (LEVEL_L << 3) | mask;
  let rest = data;
  for (let i = 0; i < 10; i += 1) rest = (rest << 1) ^ ((rest >>> 9) * FORMAT_POLY);
  const bits = ((data << 10) | rest) ^ FORMAT_FLIP;
  const bit = (at) => ((bits >>> at) & 1) === 1;

  // The first copy bends round the first finder and steps over the two timing patterns. The second has its first eight
  // bits under the finder at the right and the other seven beside the finder at the bottom.
  for (let at = 0; at <= 5; at += 1) dark[at][FORMAT_LINE] = bit(at);
  dark[7][FORMAT_LINE] = bit(6);
  dark[FORMAT_LINE][FORMAT_LINE] = bit(7);
  dark[FORMAT_LINE][7] = bit(8);
  for (let at = 9; at < 15; at += 1) dark[FORMAT_LINE][14 - at] = bit(at);
  for (let at = 0; at < 8; at += 1) dark[FORMAT_LINE][size - 1 - at] = bit(at);
  for (let at = 8; at < 15; at += 1) dark[size - 15 + at][FORMAT_LINE] = bit(at);
}

/** The penalty of the runs of one colour and of the finder-like rows in one line of modules. */
function linePenalty(line) {
  let points = 0;
  let run = 1;
  for (let at = 1; at <= line.length; at += 1) {
    if (at < line.length && line[at] === line[at - 1]) {
      run += 1;
      continue;
    }
    if (run >= RUN_FROM) points += RUN_POINTS + run - RUN_FROM;
    run = 1;
  }
  for (let at = 0; at + FINDER_LIKE[0].length <= line.length; at += 1) {
    for (const like of FINDER_LIKE) {
      if (like.every((dark, step) => line[at + step] === dark)) points += FINDER_POINTS;
    }
  }
  return points;
}

/** The penalty of a grid: the lower, the easier it is to read. */
function penalty(grid) {
  const { size, dark } = grid;
  let points = 0;
  let count = 0;
  for (let at = 0; at < size; at += 1) {
    points += linePenalty(dark[at]) + linePenalty(dark.map((row) => row[at]));
    count += dark[at].filter(Boolean).length;
  }
  for (let row = 0; row < size - 1; row += 1) {
    for (let col = 0; col < size - 1; col += 1) {
      const colour = dark[row][col];
      const same = dark[row][col + 1] === colour && dark[row + 1][col] === colour && dark[row + 1][col + 1] === colour;
      if (same) points += BLOCK_POINTS;
    }
  }
  return points + Math.floor(Math.abs((count * 100) / (size * size) - 50) / SHARE_STEP) * SHARE_POINTS;
}

/**
 * The QR code of a text.
 * @param {string} text
 * @returns {boolean[][]|null} the modules by row and column without the light edge, true = dark. null = the text is
 *   longer than a code of version 5 holds, 106 bytes
 */
export function qrCode(text) {
  const bytes = new TextEncoder().encode(text);
  // Mode and count take 12 bits, so a version holds two bytes fewer than it has data codewords.
  const version = DATA_WORDS.findIndex((words) => bytes.length <= words - 2) + 1;
  if (version === 0) return null;

  const data = dataWords(bytes, version);
  const grid = emptyGrid(version);
  placeWords(grid, [...data, ...checkWords(data, CHECK_WORDS[version - 1])]);

  let best = 0;
  let least = Infinity;
  for (let mask = 0; mask < MASKS.length; mask += 1) {
    flip(grid, mask);
    writeFormat(grid, mask);
    const points = penalty(grid);
    if (points < least) {
      least = points;
      best = mask;
    }
    flip(grid, mask);
  }
  flip(grid, best);
  writeFormat(grid, best);
  return grid.dark;
}
