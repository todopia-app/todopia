import { describe, expect, it } from "vitest";
import { AUTO_SCROLL_MAX, AUTO_SCROLL_ZONE, autoScrollSpeed, EDGE_REST_MS, EDGE_REST_SLOP, edgeRest, type EdgeRest } from "./autoscroll";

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

describe("edgeRest", () => {
  /** Whether a pointer sampled in the zone as `[x, y, t]` has rested, at each sample. */
  const run = (points: readonly (readonly [number, number, number])[]) => {
    let rest: EdgeRest | undefined;
    return points.map(([x, y, t]) => t - (rest = edgeRest(rest, x, y, t)).at >= EDGE_REST_MS);
  };

  it("has rested once the pointer has stayed for EDGE_REST_MS, not before", () => {
    expect(run([[10, 10, 0], [10, 10, EDGE_REST_MS - 1], [10, 10, EDGE_REST_MS]])).toEqual([false, false, true]);
  });

  it("a hand's tremble within the slop is a rest; a move beyond it counts afresh, along the edge too", () => {
    const half = EDGE_REST_MS / 2;
    expect(run([[10, 10, 0], [10 + EDGE_REST_SLOP, 10, half], [10, 10, 2 * half]])).toEqual([false, false, true]);
    expect(run([[10, 10, 0], [10, 11 + EDGE_REST_SLOP, half], [10, 11 + EDGE_REST_SLOP, 2 * half], [10, 11 + EDGE_REST_SLOP, 3 * half]])).toEqual([false, false, false, true]);
  });

  it("a slow crossing of the whole zone is no rest", () => {
    // 40 px in two seconds, a sample a frame.
    const points = Array.from({ length: 121 }, (_, i) => [(i * AUTO_SCROLL_ZONE) / 120, 10, (i * 1000) / 60] as const);
    expect(run(points)).not.toContain(true);
  });

  it("rested, the pointer may move about the zone", () => {
    expect(run([[10, 10, 0], [10, 10, EDGE_REST_MS], [35, 300, EDGE_REST_MS + 16], [12, 20, EDGE_REST_MS + 32]])).toEqual([false, true, true, true]);
  });
});
