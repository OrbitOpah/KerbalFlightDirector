// What SETUP's block Screen does to the page: Dim darkens all of it, and Pixel shift moves the picture a little every few
// minutes, so that an OLED screen does not burn in. Needs the rules for --kfd-dim and --kfd-shift in style.css.

// px. How far one step takes the picture.
const SHIFT_PX = 2;
// ms between two steps: 5 minutes.
const SHIFT_EVERY_MS = 300000;
// The places in turn, as steps right and down of where the picture is drawn: round a square, and back.
const SHIFT_PLACES = [[0, 0], [1, 0], [1, 1], [0, 1]];

// null = the shift is off.
let timer = null;
// The place the picture is at, a number of SHIFT_PLACES.
let place = 0;

function moveTo(at) {
  place = at;
  const [right, down] = SHIFT_PLACES[place];
  document.documentElement.style.setProperty("--kfd-shift", `${right * SHIFT_PX}px ${down * SHIFT_PX}px`);
}

/**
 * Darkens the whole page.
 * @param {number} percent  100 = as drawn
 */
export function dim(percent) {
  document.documentElement.style.setProperty("--kfd-dim", String(percent / 100));
}

/** Switches the shift on or off. Off puts the picture back where it is drawn, at once. */
export function shift(on) {
  if (on === (timer !== null)) return;
  if (on) {
    timer = setInterval(() => moveTo((place + 1) % SHIFT_PLACES.length), SHIFT_EVERY_MS);
    return;
  }
  clearInterval(timer);
  timer = null;
  moveTo(0);
}
