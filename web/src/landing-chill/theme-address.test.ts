import { describe, expect, it } from "vitest";
import { THEMES } from "../lib/ui/themes/catalog";
import grounds from "./media/grounds.json";
import { PLACES } from "./places";
import { addressOf, isDark, nextPlace, placeIn } from "./theme-address";

describe("the address of a place", () => {
  it("names a theme in any case of letters, beside whatever else it says", () => {
    expect(placeIn("?theme=ann")).toBe("ann");
    expect(placeIn("?utm_source=ig&theme=Halloween")).toBe("halloween");
  });

  it("without a theme, or with one that does not exist, names no place", () => {
    for (const search of ["", "?", "?theme=", "?theme=castle", "?theme=__proto__", "?utm_source=ig"]) expect(placeIn(search)).toBeUndefined();
  });

  it("keeps the reel somebody came from when the place changes", () => {
    expect(addressOf("https://chillplanner.com/ru?utm_source=ig&theme=ann#price", "neon")).toBe("/ru?utm_source=ig&theme=neon#price");
    expect(addressOf("https://chillplanner.com/", "mint")).toBe("/?theme=mint");
  });
});

describe("the places", () => {
  it("are the app's themes, every one of them once", () => {
    expect(PLACES.map(({ id }) => id).sort()).toEqual(THEMES.map(({ id }) => id).sort());
  });

  it("follow one another in a circle", () => {
    const walk = [PLACES[0].id as string];
    for (let i = 1; i < PLACES.length; i++) walk.push(nextPlace(walk.at(-1) as (typeof PLACES)[number]["id"]));
    expect(walk).toEqual(PLACES.map(({ id }) => id));
    expect(nextPlace(PLACES.at(-1)!.id)).toBe(PLACES[0].id);
  });

  it("have light letters on the ground of a dark theme and dark ones on that of a light theme", () => {
    for (const { id, scheme } of THEMES)
      for (const layout of ["wide", "phone"] as const)
        for (const ground of grounds[id as keyof typeof grounds][layout]) expect(isDark(ground), `${id}, ${layout}, ${ground}`).toBe(scheme === "dark");
  });
});
