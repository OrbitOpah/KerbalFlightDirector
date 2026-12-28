// How a number and a length are written on the page: a fixed count of decimals with commas, and metres in the unit that
// fits them, three ways. Numbers in, texts out. No page, no telemetry.

import { LENGTH_UNITS } from "./constants.js";

// Thousands commas from 5 digits up: 9999 stays, 10000 becomes 10,000.
const COMMA_FROM_DIGITS = 5;

/** A number with a fixed count of decimals, and commas from COMMA_FROM_DIGITS digits up. */
export function fixedText(number, decimals) {
  let text = number.toFixed(decimals);

  // A small negative rounds to "-0.00". That minus says nothing, so it goes.
  if (Number(text) === 0) text = text.replace("-", "");

  const sign = text.startsWith("-") ? "-" : "";
  const [whole, fraction] = text.replace("-", "").split(".");
  let digits = whole;
  if (digits.length >= COMMA_FROM_DIGITS) {
    digits = digits.replace(/\B(?=(\d{3})+$)/g, ",");
  }
  return sign + digits + (fraction === undefined ? "" : "." + fraction);
}

/**
 * distance: metres up to 999,999, then km, Mm and Gm, each up to 999,999: { text, unit }.
 * Whole numbers: six digits and a minus still fit the 8 characters of the orbit boxes.
 */
export function distanceParts(metres) {
  let value = metres;
  let step = 0;
  // Rounded before the test, so 999,999.6 m reads 1000 km and not 1,000,000 m.
  while (Math.abs(Math.round(value)) > 999999 && step < LENGTH_UNITS.length - 1) {
    value /= 1000;
    step += 1;
  }
  return { text: fixedText(value, 0), unit: LENGTH_UNITS[step] };
}

/**
 * range: metres to another vessel, short enough for a narrow box: { text, unit }. Whole metres under 1 km, then km, Mm
 * and Gm with one decimal under 100 and whole numbers from there.
 */
export function rangeParts(metres) {
  let value = metres;
  let step = 0;
  // Rounded before the test, as in distanceParts: 999.6 m reads 1.0 km and not 1000 m.
  while (Math.abs(Math.round(value)) >= 1000 && step < LENGTH_UNITS.length - 1) {
    value /= 1000;
    step += 1;
  }
  // 99.95 is where one decimal would round up to 100.0.
  const decimals = step > 0 && Math.abs(value) < 99.95 ? 1 : 0;
  return { text: fixedText(value, decimals), unit: LENGTH_UNITS[step] };
}

/**
 * altitude: metres over a surface for a box of six characters under a "km" label: { text, unit }. km with one decimal
 * under 1000 and whole to 99,999, then Mm and Gm, written behind the number in the box. unit: "km", or empty when the box has it.
 */
export function altitudeParts(metres) {
  const km = metres / 1000;
  // 999.95 is where one decimal would round up to 1000.0.
  if (Math.abs(km) < 999.95) return { text: fixedText(km, 1), unit: LENGTH_UNITS[1] };
  if (Math.abs(Math.round(km)) <= 99999) return { text: fixedText(km, 0), unit: LENGTH_UNITS[1] };
  if (Math.abs(Math.round(km / 1000)) <= 999) return { text: `${fixedText(km / 1000, 0)} ${LENGTH_UNITS[2]}`, unit: "" };
  // One decimal while it fits the six characters: 9.9 Gm.
  const Gm = km / 1e6;
  return { text: `${fixedText(Gm, Math.abs(Gm) < 9.95 ? 1 : 0)} ${LENGTH_UNITS[3]}`, unit: "" };
}
