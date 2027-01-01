import { PLACES, type PlaceId } from "./places";

// A place has an address of its own, `/?theme=ann`: a reel about one theme opens the page standing in it.

/** The place that an address names, in any case of letters; undefined for none and for one that does not exist. */
export function placeIn(search: string): PlaceId | undefined {
  const asked = new URLSearchParams(search).get("theme")?.trim().toLowerCase();
  return PLACES.find(({ id }) => id === asked)?.id;
}

/** The same address standing in another place; what else it says (the reel somebody came from) stays. */
export function addressOf(href: string, id: PlaceId): string {
  const url = new URL(href);
  url.searchParams.set("theme", id);
  return url.pathname + url.search + url.hash;
}

/** The place after this one; after the last comes the first. */
export const nextPlace = (id: PlaceId): PlaceId => PLACES[(PLACES.findIndex((place) => place.id === id) + 1) % PLACES.length]!.id;

/** Whether light letters read better on this ground, `#rrggbb`. */
export function isDark(ground: string): boolean {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => (parseInt(ground.slice(at, at + 2), 16) / 255) ** 2.2);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 0.19;
}
