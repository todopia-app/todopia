// The sixteen places of the themes block: a theme of the app each, in the order of the strip. Its picture is taken at the hour
// that suits it best (`scripts/chill/media.mjs`); the colours around it are taken from the picture (`media/grounds.json`).

export interface Place {
  /** The app's own id of the theme (`lib/ui/themes/catalog.ts`); also what stands in the address, `/?theme=ann`. */
  id: string;
  /** The hour of the picture. */
  hour: number;
}

export const PLACES = [
  { id: "light", hour: 9.4 },
  { id: "ann", hour: 9.4 },
  { id: "blossom", hour: 9.4 },
  { id: "halloween", hour: 21 },
  { id: "mint", hour: 9.4 },
  { id: "christmas", hour: 21 },
  { id: "lavender", hour: 9.4 },
  { id: "neon", hour: 9.4 },
  { id: "forest", hour: 9.4 },
  { id: "midnight", hour: 21 },
  { id: "paper", hour: 9.4 },
  { id: "nordic", hour: 9.4 },
  { id: "espresso", hour: 18.6 },
  { id: "olive", hour: 18.6 },
  { id: "oled", hour: 21 },
  { id: "dark", hour: 18.6 },
] as const satisfies readonly Place[];

export type PlaceId = (typeof PLACES)[number]["id"];

/** Where the page stands when its address names no theme: what a new planner wears. */
export const FIRST: PlaceId = "light";
