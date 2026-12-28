// The colour themes: Dark Mode and Light Mode, each with four options for colour-blind eyes. Every colour of the drawing
// becomes a CSS variable with the drawn colour behind it, and themes.css gives the variables their colours in each look.
// The look stands on <html> as data-theme. Without it nothing is given, and the page is Dark Mode, as drawn.

export const MODES = ["dark", "light"];
// The options for colour-blind eyes. NO_SIGHT = none of them.
export const NO_SIGHT = "off";
export const SIGHTS = [NO_SIGHT, "deutan", "protan", "tritan", "mono"];

const COLOUR = /^#[0-9a-f]{6}$/i;
const COLOUR_MARK = /^data-(color|fill)-/;
const STYLE_COLOUR = /(^|;)(\s*)(fill|stroke):(#[0-9a-f]{6})/gi;

// The colours that stand for another thing in some places than in most. Their variable there is --<job>-<colour>, and
// --c-<colour> everywhere else. fill, line and text: what is painted. The others are named by the mark data-paint of a
// piece: "word" on a green box, "tag" = the box under such a word, "shape" = black that is no number box, "box" = inside
// a number box, "frame" = the line round one. tests/sheets/themes/colours.py writes the same names into themes.css.
const JOBS = {
  fill: ["000000", "ffb000", "ff0000", "4f9658", "8ef0a8", "4d9dff"],
  line: ["000000", "ffb000", "4f9658"],
  text: ["58b877"],
  word: ["e0e0e6"],
  tag: ["4f9658", "3d8bff"],
  shape: ["000000"],
  box: ["000000"],
  frame: ["ffb000"],
};
const FILL_MARKS = ["word", "tag", "shape", "box"];
// The colours of the drawing, and whether those without a line in themes.css have been named on the console.
const drawn = new Set();
let named = false;

/**
 * A colour as a variable, with the colour itself behind it.
 * @param {string} colour  "#rrggbb", as drawn
 * @param {...string} jobs  what it is there, the closest first: names of JOBS
 */
export function themed(colour, ...jobs) {
  const hex = colour.slice(1).toLowerCase();
  drawn.add(hex);
  const names = [...jobs.filter((job) => JOBS[job]?.includes(hex)), "c"];
  return names.reduceRight((behind, job) => `var(--${job}-${hex}, ${behind})`, colour);
}

/** What a mark data-color- ends on: a text, a line or a fill. The code of the windows paints with it. */
function kindOf(el, name) {
  if (name === "data-color-hover") return "line";
  if (el.localName === "text") return "text";
  if (name.endsWith("-fill") || name.startsWith("data-fill-")) return "fill";
  // On a group: the cells of POWER are numbered fills, the tones of STATUS colour words and the marks beside them.
  if (el.localName === "g") return /\d$/.test(name) ? "fill" : "text";
  return (el.style.fill || "none") === "none" ? "line" : "fill";
}

/** The jobs of a piece for one kind. "mark" = an arrow, a lamp or a sample: it has the colour of a word of its kind. */
function jobsOf(kind, marks) {
  if (marks.includes("mark")) return [];
  if (kind === "line") return marks.includes("frame") ? ["frame", "line"] : ["line"];
  return [...FILL_MARKS.filter((mark) => marks.includes(mark)), kind];
}

/**
 * Turns every colour of the drawing into a variable. Before anything reads a colour of it: the code of the windows copies
 * colours as text, and then copies the variables.
 */
export function dress(svg) {
  for (const el of svg.querySelectorAll("*")) {
    const marks = el.getAttribute("data-paint")?.split(" ") ?? [];
    // A code to be scanned, and the sample of Dark Mode, look the same in every theme.
    if (marks.includes("keep")) continue;
    if (marks.includes("hatch")) {
      // Drawn without a colour: only the looks for colour-blind eyes give the lines over the tanks one, opacity included.
      el.style[el.localName === "circle" ? "fill" : "stroke"] = "var(--hatch, none)";
      continue;
    }
    for (const name of el.getAttributeNames()) {
      const value = el.getAttribute(name);
      if (!COLOUR_MARK.test(name) || !COLOUR.test(value)) continue;
      const jobs = jobsOf(kindOf(el, name), marks);
      // "key": the word of a control, which stands on a green box only while the control is on.
      const word = name === "data-color-on" && marks.includes("key") ? ["word"] : [];
      el.setAttribute(name, themed(value, ...word, ...jobs));
    }
    const style = el.getAttribute("style");
    if (style === null) continue;
    const fillKind = el.localName === "text" || el.localName === "tspan" ? "text" : "fill";
    const now = style.replace(STYLE_COLOUR, (all, start, space, property, colour) => {
      // A sample is drawn in the look it shows, and names the colour of Dark Mode it stands for as data-drawn-.
      const own = el.getAttribute(`data-drawn-${property}`) ?? colour;
      return `${start}${space}${property}:${themed(own, ...jobsOf(property === "fill" ? fillKind : "line", marks))}`;
    });
    if (now !== style) el.setAttribute("style", now);
  }
  nameLost();
}

// A colour of the drawing without a line in themes.css stays as drawn in every look.
function nameLost() {
  if (named || drawn.size === 0 || !document.documentElement.hasAttribute("data-theme")) return;
  named = true;
  const given = getComputedStyle(document.documentElement);
  const lost = [...drawn].filter((hex) => given.getPropertyValue(`--c-${hex}`) === "");
  if (lost.length > 0) console.warn(`KFD: themes.css has no line for ${lost.map((hex) => `#${hex}`).join(", ")}.`);
}

/** The name of a look in themes.css, "" for Dark Mode without an option. */
export function lookOf(mode, sight) {
  const names = [mode === "light" ? "light" : "", sight === NO_SIGHT ? "" : sight];
  return names.filter((name) => name !== "").join("_");
}

/** Puts the whole page in a look: a word of MODES and one of SIGHTS. */
export function show(mode, sight) {
  const look = lookOf(mode, sight);
  if (look === "") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", look);
  nameLost();
}
