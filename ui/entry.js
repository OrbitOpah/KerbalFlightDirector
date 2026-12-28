// Typing a number or a name into the drawing. An SVG has no input field, so one invisible HTML input holds the typing and
// the drawing shows what is in it. It also brings up the keyboard on a tablet.

// input: null until the first use. typing: null = nobody is typing.
let input = null;
let typing = null;

/**
 * What a field keeps of a text. A number: a minus in front where it takes one, the digits that fit, a point where it takes
 * decimals. A name: capitals, and of them the letters, digits, spaces, points and minus signs that fit.
 */
function clean(text, { letters, digits, decimals = 0, signed = false }) {
  if (letters !== undefined) return [...text.toUpperCase().replace(/[^\p{L}\d .-]/gu, "")].slice(0, letters).join("");
  const minus = signed && text.trimStart().startsWith("-") ? "-" : "";
  // A comma counts as the point: it is the decimal key of many number pads. A field without decimals drops both.
  const marked = decimals > 0 ? text.replace(/,/g, ".") : text.replace(/[.,]/g, "");
  const [whole, ...rest] = marked.replace(/[^\d.]/g, "").split(".");
  const point = rest.length > 0 ? "." + rest.join("").slice(0, decimals) : "";
  return minus + whole.slice(0, digits) + point;
}

/** Ends the typing. text = what to take, null = leave the old number alone. */
function finish(text) {
  if (typing === null) return;
  const { onDone } = typing;
  // Cleared first: blur() below fires the blur listener, and that one must find nobody typing.
  typing = null;
  input.blur();
  onDone(text);
}

function make() {
  input = document.createElement("input");
  input.type = "text";
  input.autocomplete = "off";
  // On the page so it can take the keyboard, and not to be seen or clicked.
  // UNVERIFIED: that an iPad zooms the page in on focus below 16 px. Known of Safari, not tried here.
  Object.assign(input.style, {
    position: "fixed", left: "0", top: "0", width: "1px", height: "1px",
    opacity: "0", border: "0", padding: "0", fontSize: "16px", pointerEvents: "none",
  });
  document.body.append(input);

  input.addEventListener("input", () => {
    if (typing === null) return;
    input.value = clean(input.value, typing.shape);
    typing.onText(input.value);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") finish(input.value);
    else if (event.key === "Escape") finish(null);
  });
  // Focus lost with half a number typed: the old number stays. A name is taken as far as it is typed.
  input.addEventListener("blur", () => finish(typing?.shape.letters === undefined ? null : input.value));
}

/**
 * @param {{digits?: number, decimals?: number, signed?: boolean, letters?: number, label: string}} shape  a number: how many
 *   digits fit before the point and after it, and whether a minus may lead. A name: letters, how many characters fit.
 *   label: what a screen reader calls the field
 * @param {(text: string) => void} onText       after every key: the text so far
 * @param {(text: string|null) => void} onDone  Enter: the text. Esc: null. A click elsewhere: null, or the text of a name
 * @param {string} [text]  what stands in the field when the typing starts
 */
export function startEntry(shape, onText, onDone, text = "") {
  if (input === null) make();
  finish(null);
  input.value = text;
  // The touch keyboard that fits. A real keyboard does not care, the filter does.
  // UNVERIFIED: that the number keyboards of a tablet have no minus key. Known of the iPad, not tried here.
  input.inputMode = shape.signed || shape.letters !== undefined ? "text" : shape.decimals > 0 ? "decimal" : "numeric";
  input.setAttribute("aria-label", shape.label);
  typing = { shape, onText, onDone };
  // preventScroll: the input sits in the corner of the page, and the browser must not scroll there.
  input.focus({ preventScroll: true });
}
