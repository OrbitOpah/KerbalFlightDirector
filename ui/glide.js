// A glide: a picture redrawn frame by frame, from where it stands to where the newest update puts it. For pictures the
// browser cannot move by itself, because their lines change shape. Bars and pointers glide by the rules in style.css.

import { DRAW_MIN_PX, RATE_MS } from "./constants.js";
import { clamp } from "./maths.js";

/**
 * Starts a glide, or turns the one that is running toward a new end.
 * @param {object} view  the picture. Its field frame is the frame asked of the browser, 0 = none
 * @param {(t: number) => void} draw  draws the picture at t: 0 = where it stood, 1 = where it is going
 * @param {number} lasts  ms from t = 0 to t = 1: one update, unless the picture has a reason for another time
 */
export function startGlide(view, draw, lasts = RATE_MS) {
  view.glide = { draw, start: performance.now(), lasts };
  if (view.frame === 0) view.frame = requestAnimationFrame((time) => step(view, time));
}

function step(view, time) {
  const t = clamp((time - view.glide.start) / view.glide.lasts, 0, 1);
  view.glide.draw(t);
  view.frame = t < 1 ? requestAnimationFrame((next) => step(view, next)) : 0;
}

/** Stops a glide where it is. */
export function stopGlide(view) {
  cancelAnimationFrame(view.frame);
  view.frame = 0;
}

/**
 * Takes a picture from the numbers it shows to new ones, gliding there over one update. Without numbers on screen it
 * jumps. A step too small to see is not drawn, unless force says that something else in the picture changed.
 * @param {object} view  the picture. levers: px a change of 1 moves, per number
 * @param {number[]} to  NaN = that part is not there
 * @param {(scene: number[]) => void} draw
 */
export function glideTo(view, to, force, draw) {
  if (view.drawn === null) {
    view.drawn = to;
    draw(to);
    return;
  }
  const from = view.drawn;
  const moved = to.some((end, i) => {
    // A part that just came or went counts as moved.
    if (Number.isFinite(end) !== Number.isFinite(from[i])) return true;
    return Math.abs(end - from[i]) * view.levers[i] >= DRAW_MIN_PX;
  });
  if (!moved && !force) return;
  startGlide(view, (t) => {
    // A value that just came or went has nothing to glide from: it jumps.
    view.drawn = to.map((end, i) => {
      const both = Number.isFinite(end) && Number.isFinite(from[i]);
      return both ? from[i] + (end - from[i]) * t : end;
    });
    draw(view.drawn);
  });
}

/** Stops the glide and forgets what is drawn. The next show puts the picture straight in its place. */
export function stopPicture(view) {
  stopGlide(view);
  view.drawn = null;
}
