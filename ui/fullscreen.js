// Full screen without F11: a button in the middle of the page at page load, a small one in the empty margin beside
// the drawing, and a double tap on a touch screen. Needs the rules for [data-fullscreen] in style.css.

// The drawing's size in its own units. It keeps its shape, so a window of another shape leaves a margin at two sides.
const DRAWING_WIDE = 1920;
const DRAWING_HIGH = 1080;

// Units of the drawing: the middle button scales with it. The larger one has three lines of text, for a touch screen.
const MIDDLE_SIZE = 88;
const MIDDLE_SIZE_TOUCH = 176;
// px of the screen, not units, so that a finger finds it on a small screen: the brackets, and the room round them.
const MARGIN_SIZE = 30;
const MARGIN_PAD = 7;
// px from the corner of the window.
const MARGIN_INSET = 12;

// A double tap is two taps within this many ms and px.
const TAP_MS = 350;
const TAP_PX = 40;

// The four brackets of the margin button in a field of 30: turned outward to enter full screen, inward to leave it.
const BRACKETS_OUT = "M2 10V2H10M20 2H28V10M28 20V28H20M10 28H2V20";
const BRACKETS_IN = "M2 10H10V2M20 2V10H28M28 20H20V28M10 28V20H2";

const MIDDLE = `<svg data-fullscreen="middle" viewBox="0 0 88 88">
  <rect x="1.5" y="1.5" width="85" height="85"/>
  <path d="M26 38V26H38M50 26H62V38M62 50V62H50M38 62H26V50"/>
</svg>`;

const MIDDLE_TOUCH = `<svg data-fullscreen="middle" viewBox="0 0 176 176">
  <rect x="1.5" y="1.5" width="173" height="173"/>
  <text x="88" y="38">Tablets:</text>
  <text x="88" y="62">Double tap to</text>
  <text x="88" y="86">enter or exit</text>
  <path d="M70 122V110H82M94 110H106V122M106 134V146H94M82 146H70V134"/>
</svg>`;

const MARGIN = `<svg data-fullscreen="margin" viewBox="0 0 30 30"><path d="${BRACKETS_OUT}"/></svg>`;

// null while it is gone: the middle button shows at page load and whenever full screen is left, until the next click
// anywhere. Without it a window with no margin has no way back in.
let middle = null;
let middleMarkup = MIDDLE;
let middleSize = MIDDLE_SIZE;
let margin = null;
// The last tap that can be the first of a double tap: its time in ms and its place in px. null = none.
let lastTap = null;

function toggle() {
  if (document.fullscreenElement) {
    document.exitFullscreen();
    return;
  }
  // The browser allows full screen only right after a click or a tap, and may refuse it all the same.
  document.documentElement.requestFullscreen().catch(() => console.warn("KFD: the browser refused full screen."));
}

function add(markup) {
  document.body.insertAdjacentHTML("beforeend", markup);
  return document.body.lastElementChild;
}

function showMiddle() {
  middle = add(middleMarkup);
  middle.addEventListener("click", () => {
    toggle();
    removeMiddle();
  });
  // true = before any control of the drawing takes the press, which still gets it.
  document.addEventListener("pointerdown", onPressAnywhere, true);
}

function removeMiddle() {
  middle.remove();
  middle = null;
  document.removeEventListener("pointerdown", onPressAnywhere, true);
}

function onPressAnywhere(event) {
  if (!middle.contains(event.target)) removeMiddle();
}

// Sizes the middle button with the drawing, and puts the margin button in the margin the window's shape leaves.
function place() {
  const wide = window.innerWidth;
  const high = window.innerHeight;
  const unit = Math.min(wide / DRAWING_WIDE, high / DRAWING_HIGH);
  if (middle) {
    middle.style.width = `${middleSize * unit}px`;
    middle.style.height = `${middleSize * unit}px`;
  }

  const box = MARGIN_SIZE + 2 * MARGIN_PAD;
  const atSide = (wide - DRAWING_WIDE * unit) / 2;
  const atTop = (high - DRAWING_HIGH * unit) / 2;
  const room = Math.max(atSide, atTop);
  // A margin too narrow for the brackets gets no button: it would lie on the drawing.
  margin.style.display = room < MARGIN_SIZE ? "none" : "";
  const inMargin = (room - box) / 2;
  margin.style.right = `${atSide >= atTop ? inMargin : MARGIN_INSET}px`;
  margin.style.top = `${atSide >= atTop ? MARGIN_INSET : inMargin}px`;
  margin.firstElementChild.setAttribute("d", document.fullscreenElement ? BRACKETS_IN : BRACKETS_OUT);
}

function onFullScreenChange() {
  if (!document.fullscreenElement && middle === null) showMiddle();
  place();
}

function onTap(event) {
  if (event.pointerType !== "touch") return;
  // Every control has the hand cursor, by the one rule for it in style.css: there a tap does something else.
  const free = getComputedStyle(event.target).cursor !== "pointer";
  const second = free && lastTap !== null && event.timeStamp - lastTap.at < TAP_MS
    && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < TAP_PX;
  lastTap = free && !second ? { at: event.timeStamp, x: event.clientX, y: event.clientY } : null;
  if (second) toggle();
}

/** Puts the two buttons on the page and listens for the double tap. Nothing on an iPhone: it has no full screen for a page. */
export function startFullScreen() {
  if (!document.fullscreenEnabled) return;

  // coarse = the main way to point is a finger. A laptop with a mouse and a touch screen is not.
  const touch = window.matchMedia("(pointer: coarse)").matches;
  middleSize = touch ? MIDDLE_SIZE_TOUCH : MIDDLE_SIZE;
  middleMarkup = touch ? MIDDLE_TOUCH : MIDDLE;
  margin = add(MARGIN);
  showMiddle();

  margin.addEventListener("click", toggle);
  document.addEventListener("pointerup", onTap);
  window.addEventListener("resize", place);
  document.addEventListener("fullscreenchange", onFullScreenChange);
  place();
}
