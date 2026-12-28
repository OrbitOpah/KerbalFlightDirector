// How the game counts time, and how a span of time is written on the page.
// Kerbin clock only: 6 h days and 426 day years, on every body. Telemachus has no key that says whether
// the game is set to Earth time.

export const DAY_S = 6 * 3600;
export const YEAR_S = 426 * DAY_S;

/**
 * A span of time as text, in the units that fit it: 0:09, 12:14, 5:21:40, 2d 2h 51m, 18d 3h, 3y 112d.
 * Truncated, not rounded: 59.9 s reads 0:59.
 */
export function spanText(seconds) {
  const sign = seconds < 0 ? "-" : "";
  const total = Math.floor(Math.abs(seconds));
  const two = (number) => String(number).padStart(2, "0");
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;

  if (total < 3600) return `${sign}${m}:${two(s)}`;
  if (total < DAY_S) return `${sign}${Math.floor(total / 3600)}:${two(m)}:${two(s)}`;

  // The text has to fit 9 characters: the seconds go from a day up, the minutes from 10 days, the hours from a year.
  const days = Math.floor(total / DAY_S);
  const h = Math.floor((total % DAY_S) / 3600);
  if (days < 10) return `${sign}${days}d ${h}h ${m}m`;
  if (total < YEAR_S) return `${sign}${days}d ${h}h`;
  return `${sign}${Math.floor(total / YEAR_S)}y ${Math.floor((total % YEAR_S) / DAY_S)}d`;
}

/**
 * A span of time in 7 characters at most, for a narrow column: 9:50 and 1:16:10 as spanText, then 2d 0h, 3y 112d, 12y.
 * Truncated, not rounded.
 */
export function shortSpanText(seconds) {
  if (Math.abs(seconds) < DAY_S) return spanText(seconds);
  const sign = seconds < 0 ? "-" : "";
  const total = Math.floor(Math.abs(seconds));
  if (total < YEAR_S) return `${sign}${Math.floor(total / DAY_S)}d ${Math.floor((total % DAY_S) / 3600)}h`;
  const years = Math.floor(total / YEAR_S);
  // From 10 years up the days go: the year count takes their room.
  return years < 10 ? `${sign}${years}y ${Math.floor((total % YEAR_S) / DAY_S)}d` : `${sign}${years}y`;
}

/** A moment of the game as its calendar writes it, from the game time in s: "Y3 D41 1:20:44". */
export function dateText(ut) {
  return `Y${Math.floor(ut / YEAR_S) + 1} ${stampText(ut)}`;
}

/** The day of the year and the time of day of a moment of the game: "D41 1:20:44". The year is left out. */
export function stampText(ut) {
  const total = Math.floor(ut);
  const two = (number) => String(number).padStart(2, "0");
  const day = Math.floor((total % YEAR_S) / DAY_S) + 1;
  const inDay = total % DAY_S;
  return `D${day} ${Math.floor(inDay / 3600)}:${two(Math.floor(inDay / 60) % 60)}:${two(inDay % 60)}`;
}

/**
 * A span of time in 6 characters at most, for a column of ages: 4:10, 5h 05m, 65d 5h, 214d, 3y.
 * Truncated, not rounded. A span under 0 reads 0:00.
 */
export function briefSpanText(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const two = (number) => String(number).padStart(2, "0");
  const m = Math.floor(total / 60) % 60;
  if (total < 3600) return `${m}:${two(total % 60)}`;
  if (total < DAY_S) return `${Math.floor(total / 3600)}h ${two(m)}m`;
  // The hours go from 100 days up: their room is the third digit of the days.
  const days = Math.floor(total / DAY_S);
  if (days < 100) return `${days}d ${Math.floor((total % DAY_S) / 3600)}h`;
  return total < YEAR_S ? `${days}d` : `${Math.floor(total / YEAR_S)}y`;
}
