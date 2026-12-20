import { describe, expect, it } from "vitest";
import { themeById } from "../lib/ui/themes/catalog";
import { seasonOf, themeToShow } from "./season";

const on = (date: string) => new Date(`${date}T12:00`);
const DAYS = Array.from({ length: 366 }, (_, i) => new Date(2028, 0, 1 + i, 12));

describe("seasonOf", () => {
  it("follows the year, and keeps the winter holidays over New Year", () => {
    expect(seasonOf(on("2026-12-24"))).toBe("christmas");
    expect(seasonOf(on("2027-01-01"))).toBe("christmas");
    expect(seasonOf(on("2027-04-10"))).toBe("blossom");
    expect(seasonOf(on("2027-10-31"))).toBe("halloween");
  });

  it("changes on the day itself, by the visitor's own calendar", () => {
    expect(seasonOf(new Date(2027, 1, 28, 23, 59))).not.toBe("blossom");
    expect(seasonOf(new Date(2027, 2, 1, 0, 0))).toBe("blossom");
  });

  it("names a theme of the app every day", () => {
    for (const day of DAYS) expect(themeById(seasonOf(day)), day.toDateString()).toBeDefined();
  });
});

describe("themeToShow", () => {
  it("is the season's", () => {
    for (const day of DAYS) expect(themeToShow("dark", day)).toBe(seasonOf(day));
  });

  it("is another one when the visitor's demo wears the season's already, on any day", () => {
    for (const day of DAYS) expect(themeToShow(seasonOf(day), day), day.toDateString()).not.toBe(seasonOf(day));
  });
});
