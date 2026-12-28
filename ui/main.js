// Starts the page: loads the typeface, fetches the drawing, puts it on the page, then starts the live data.
// Needs #screen in index.html, the @font-face rules in style.css and the drawing file next to the page.

import * as telemetry from "./telemetry.js";
import * as charge from "./charge.js";
import * as settings from "./settings.js";
import * as address from "./address.js";
import { dress } from "./theme.js";
import { RATE_MS } from "./constants.js";
import { refreshNow } from "./binder.js";
import { startLayout } from "./layout.js";
import { startPicker } from "./picker.js";
import { startFullScreen } from "./fullscreen.js";

// Telemachus takes the name as typed: a name with a space is not found, and capitals matter on Linux.
// Read in the Telemachus source.
const DRAWING_FILE = "KerbalFlightDirector.svg";

// Spelled as in the drawing and in style.css.
const TYPEFACE = "DejaVu Sans Mono";

const screenEl = document.getElementById("screen");

// The glides of style.css last from one update to the next.
document.documentElement.style.setProperty("--kfd-glide", `${RATE_MS}ms`);

/**
 * Loads one weight of the typeface before the drawing shows. The browser only fetches a
 * font when it meets text that needs it, and the drawing would flash in stand-in letters.
 * @param {string} weight  "normal" or "bold"
 * @returns {Promise<boolean>} false when the browser found no file for the name: style.css or the .ttf is missing
 */
async function loadTypeface(weight) {
  try {
    // 20px is one of the text sizes in the drawing. Any size loads the same file.
    const loaded = await document.fonts.load(`${weight} 20px "${TYPEFACE}"`);
    return loaded.length > 0;
  } catch {
    return false;
  }
}

/**
 * Fetches the drawing and turns it into SVG elements for the page.
 * Inline SVG and not an <img>: code cannot reach the pieces inside a picture.
 */
async function fetchDrawing(fileName) {
  // no-cache: ask Telemachus for the file every time. Otherwise the browser may serve
  // an old copy right after a save in Inkscape.
  const response = await fetch(fileName, { cache: "no-cache" });

  // 404 = DRAWING_FILE and the file in the folder do not match.
  if (!response.ok) {
    throw new Error(`${fileName} was not found on the server (answer ${response.status}).`);
  }
  const text = await response.text();

  // A broken file (an unclosed tag, say) comes back as a "parsererror" document, not as a drawing.
  // Chrome puts the line and column of the fault in a <div> inside it.
  const parsed = new DOMParser().parseFromString(text, "image/svg+xml");
  const damage = parsed.querySelector("parsererror");
  if (damage) {
    const where = (damage.querySelector("div") ?? damage).textContent.trim();
    throw new Error(`${fileName} is damaged and cannot be read as SVG (${where}).`);
  }
  if (parsed.documentElement.localName !== "svg") {
    throw new Error(`${fileName} is not an SVG drawing.`);
  }

  return document.importNode(parsed.documentElement, true);
}

function showProblem(message) {
  const line = document.createElement("p");
  line.className = "problem";
  line.textContent = message;
  screenEl.replaceChildren(line);
}

async function start() {
  // Before the drawing: a page that is kept dim must not come up bright, nor a light one dark.
  settings.start();

  try {
    // The drawing must not show before the typeface is there.
    const [normalReady, boldReady, drawing] = await Promise.all([
      loadTypeface("normal"),
      loadTypeface("bold"),
      fetchDrawing(DRAWING_FILE),
    ]);

    // Before the windows are read: each keeps the colours it finds.
    dress(drawing);
    screenEl.replaceChildren(drawing);

    // A missing typeface does not hide the drawing: it shows in stand-in letters.
    if (normalReady && boldReady) {
      console.info(`KFD: ${DRAWING_FILE} is on the page. Typeface ${TYPEFACE}: normal and bold loaded.`);
    } else {
      console.error(
        `KFD: ${DRAWING_FILE} is on the page, but the typeface ${TYPEFACE} did not load ` +
        `(normal: ${normalReady ? "loaded" : "missing"}, bold: ${boldReady ? "loaded" : "missing"}). ` +
        `The text is shown in a stand-in typeface. Check that style.css and the two .ttf files in fonts/ are in place.`
      );
    }
  } catch (error) {
    // No drawing, no windows to show, so no data link either.
    showProblem(`Kerbal Flight Director: the drawing could not be loaded. Details: F12 > Console.`);
    console.error("KFD: the drawing could not be loaded.", error);
    return;
  }

  // Layout first: each window it shows says which keys it wants, and the whole list goes
  // to Telemachus in one message when the socket opens.
  startLayout(screenEl.firstElementChild);
  // After the layout: the buttons show what is on screen.
  startPicker(screenEl.firstElementChild);
  startFullScreen();
  // The game answers SETUP's address between two updates, and without a flight none may come for a while.
  address.listen(refreshNow);
  // POWER keeps the history of the charge from here on, whether its window is shown or not.
  charge.start();
  telemetry.start();
}

start();
