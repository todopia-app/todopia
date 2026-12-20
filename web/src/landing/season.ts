// The theme of the season (owner 2026-12-19): the landing shows off the one that suits the visitor's day. It stands beside the
// "Try a theme" note (`swatches.ts`) and is the one the demo puts on with ⌘K (`features.ts` → the Shortcuts scene).

/** From this day (month, day) on, until the next one; the year wraps. */
const YEAR: readonly (readonly [month: number, day: number, theme: string])[] = [
  [1, 11, "nordic"], // the rest of the winter
  [2, 8, "ann"], // St. Valentine's week
  [2, 15, "nordic"],
  [3, 1, "blossom"], // spring: Sakura
  [6, 1, "lavender"], // summer
  [9, 1, "espresso"], // autumn
  [10, 10, "halloween"],
  [11, 2, "espresso"],
  [12, 1, "christmas"],
];

export function seasonOf(date: Date): string {
  const day = (date.getMonth() + 1) * 100 + date.getDate();
  return YEAR.findLast(([m, d]) => m * 100 + d <= day)?.[2] ?? YEAR.at(-1)![2];
}

/** The visitor's; on a dev server `?on=2027-03-20` shows the page of another day. */
export function today(): Date {
  const on = import.meta.env.DEV ? new URLSearchParams(location.search).get("on") : null;
  return on ? new Date(`${on}T12:00`) : new Date();
}

/** What the demo puts on over the theme it shows: the season's, or, when that one is on already, the one of half a year away. */
export function themeToShow(shown: string, date = today()): string {
  const now = seasonOf(date);
  return now === shown ? seasonOf(new Date(date.getFullYear(), date.getMonth() + 6, 15)) : now;
}
