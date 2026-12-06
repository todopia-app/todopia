import { describe, expect, it } from "vitest";
import { AUTO_SCROLL_MAX, AUTO_SCROLL_ZONE, autoScrollSpeed } from "./autoscroll";

// A scroller whose visible area spans y = 100..500 (client coordinates).
const TOP = 100;
const BOTTOM = 500;

describe("autoScrollSpeed", () => {
  it("uses the 40 px zone and a 20 px/frame maximum", () => {
    expect(AUTO_SCROLL_ZONE).toBe(40);
    expect(AUTO_SCROLL_MAX).toBe(20);
  });

  it("is 0 in the middle and on the inner edge of each zone", () => {
    expect(autoScrollSpeed(300, TOP, BOTTOM)).toBe(0);
    expect(autoScrollSpeed(TOP + 40, TOP, BOTTOM)).toBe(0);
    expect(autoScrollSpeed(BOTTOM - 40, TOP, BOTTOM)).toBe(0);
  });

  it("is negative near the top, proportional to the depth into the zone", () => {
    expect(autoScrollSpeed(TOP + 30, TOP, BOTTOM)).toBeCloseTo(-5);
    expect(autoScrollSpeed(TOP + 20, TOP, BOTTOM)).toBeCloseTo(-10);
    expect(autoScrollSpeed(TOP + 10, TOP, BOTTOM)).toBeCloseTo(-15);
  });

  it("is positive near the bottom, proportional to the depth into the zone", () => {
    expect(autoScrollSpeed(BOTTOM - 30, TOP, BOTTOM)).toBeCloseTo(5);
    expect(autoScrollSpeed(BOTTOM - 20, TOP, BOTTOM)).toBeCloseTo(10);
    expect(autoScrollSpeed(BOTTOM - 10, TOP, BOTTOM)).toBeCloseTo(15);
  });

  it("is the maximum at the edge and stays there beyond it (the pointer is captured)", () => {
    expect(autoScrollSpeed(TOP, TOP, BOTTOM)).toBe(-20);
    expect(autoScrollSpeed(TOP - 200, TOP, BOTTOM)).toBe(-20);
    expect(autoScrollSpeed(BOTTOM, TOP, BOTTOM)).toBe(20);
    expect(autoScrollSpeed(BOTTOM + 200, TOP, BOTTOM)).toBe(20);
  });

  it("takes a custom zone", () => {
    expect(autoScrollSpeed(TOP + 40, TOP, BOTTOM, 80)).toBeCloseTo(-10);
    expect(autoScrollSpeed(BOTTOM - 60, TOP, BOTTOM, 80)).toBeCloseTo(5);
    expect(autoScrollSpeed(TOP + 90, TOP, BOTTOM, 80)).toBe(0);
  });

  it("follows the nearer edge when the zones overlap (a scroller shorter than two zones)", () => {
    expect(autoScrollSpeed(110, 100, 160)).toBeLessThan(0);
    expect(autoScrollSpeed(150, 100, 160)).toBeGreaterThan(0);
    expect(autoScrollSpeed(130, 100, 160)).toBe(0);
  });

  it("is 0 for a non-finite pointer", () => {
    expect(autoScrollSpeed(Number.NaN, TOP, BOTTOM)).toBe(0);
  });
});
