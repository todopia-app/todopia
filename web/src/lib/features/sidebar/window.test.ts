import { describe, expect, it } from "vitest";
import { visibleRange } from "./window";

// 32 px rows, a 320 px viewport (10 rows): one viewport (10 rows) of buffer on each side.
const H = 32;
const VP = 320;

describe("visibleRange", () => {
  it("at the top: the rows in view plus one viewport below", () => {
    expect(visibleRange(0, VP, H, 1000)).toEqual({ start: 0, end: 20 });
  });

  it("in the middle: one viewport of buffer on each side", () => {
    // Rows 100..109 are in view.
    expect(visibleRange(100 * H, VP, H, 1000)).toEqual({ start: 90, end: 120 });
  });

  it("counts a partly visible row on either edge", () => {
    // 100.5 .. 110.5 rows: rows 100..110 touch the viewport.
    expect(visibleRange(100.5 * H, VP, H, 1000)).toEqual({ start: 90, end: 121 });
  });

  it("at the bottom: clamped to the count", () => {
    expect(visibleRange(990 * H, VP, H, 1000)).toEqual({ start: 980, end: 1000 });
  });

  it("renders everything when the rows are fewer than a viewport", () => {
    expect(visibleRange(0, VP, H, 4)).toEqual({ start: 0, end: 4 });
    expect(visibleRange(0, VP, H, 0)).toEqual({ start: 0, end: 0 });
  });

  it("clamps a scroll offset past the end (the rows shrank under it)", () => {
    expect(visibleRange(5000 * H, VP, H, 30)).toEqual({ start: 10, end: 30 }); // rows 20..29 at the bottom
  });

  it("reports a pinned row far below the window on its own, without widening the window", () => {
    expect(visibleRange(0, VP, H, 1000, 900)).toEqual({ start: 0, end: 20, pinned: 900 });
    expect(visibleRange(500 * H, VP, H, 1000, 3)).toEqual({ start: 490, end: 520, pinned: 3 });
  });

  it("leaves `pinned` out when that row is inside the window or out of range", () => {
    expect(visibleRange(0, VP, H, 1000, 5)).toEqual({ start: 0, end: 20 });
    expect(visibleRange(0, VP, H, 10, 10)).toEqual({ start: 0, end: 10 });
    expect(visibleRange(0, VP, H, 10, -1)).toEqual({ start: 0, end: 10 });
  });

  it("survives an unmeasured viewport and a zero row height", () => {
    expect(visibleRange(0, 0, H, 1000)).toEqual({ start: 0, end: 0 });
    expect(visibleRange(0, VP, 0, 1000)).toEqual({ start: 0, end: 0 });
  });
});
