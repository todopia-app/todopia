import { describe, expect, it } from "vitest";
import {
  CANVAS_RADIUS,
  canvasWidth,
  dayAtX,
  EDGE_PX,
  leftDayAt,
  isoWeekday,
  reanchorShift,
  renderWindow,
  snapLeft,
  visibleRange,
  weekStartDay,
  xOfDay,
  type Geometry,
} from "./ribbon";

// A week of 200 px columns around 2026-11-16 (epoch day 20773, a Monday).
const ORIGIN = 20773;
const g: Geometry = { origin: ORIGIN, colW: 200, viewportW: 1400, days: 7 };
const R = CANVAS_RADIUS;

describe("canvas", () => {
  it("is 2R + 1 columns wide and the origin is its middle column", () => {
    expect(canvasWidth(g)).toBe((2 * R + 1) * 200);
    expect(xOfDay(g, ORIGIN)).toBe(R * 200);
    expect(xOfDay(g, ORIGIN - R)).toBe(0);
    expect(xOfDay(g, ORIGIN + R)).toBe(canvasWidth(g) - 200);
  });
});

describe("xOfDay / dayAtX", () => {
  it("round-trip on every day of the canvas", () => {
    for (let day = ORIGIN - R; day <= ORIGIN + R; day++) expect(dayAtX(g, xOfDay(g, day))).toBe(day);
  });

  it("dayAtX floors inside a column (a point: no tolerance)", () => {
    expect(dayAtX(g, xOfDay(g, ORIGIN) + 199.5)).toBe(ORIGIN);
    expect(dayAtX(g, xOfDay(g, ORIGIN) - 0.5)).toBe(ORIGIN - 1);
  });

  it("leftDayAt: a scroll offset within EDGE_PX before a day's edge is on it (an engine stores scroll offsets on device pixels)", () => {
    expect(leftDayAt(g, xOfDay(g, ORIGIN) + 198.9)).toBe(ORIGIN);
    expect(leftDayAt(g, xOfDay(g, ORIGIN) - EDGE_PX)).toBe(ORIGIN);
    expect(leftDayAt(g, xOfDay(g, ORIGIN) - EDGE_PX - 0.01)).toBe(ORIGIN - 1);
  });
});

describe("fractional columns (the days share the width exactly: ADR 0075)", () => {
  // 1336 px of days over 7: 190.857… px a column.
  const f: Geometry = { origin: ORIGIN, colW: 1336 / 7, viewportW: 1336, days: 7 };
  /** Scroll offsets as engines store them on device pixels at `dpr`: rounded (Chromium) and cut (WebKit). */
  const stored = (x: number, dpr: number) => [Math.round(x * dpr) / dpr, Math.floor(x * dpr) / dpr];
  const DPRS = [1, 2, 1.25, 3];

  it("every day's edge, as an engine stores it at 1x, 2x, 1.25x and 3x, is that day's left day; exactly at it, that day's point", () => {
    for (let day = ORIGIN - R; day <= ORIGIN + R; day++) {
      expect(dayAtX(f, xOfDay(f, day)), `${day}`).toBe(day);
      for (const dpr of DPRS) for (const x of stored(xOfDay(f, day), dpr)) expect(leftDayAt(f, x), `${day} at ${dpr}x`).toBe(day);
    }
  });

  it("a scroll offset a whole EDGE_PX before an edge that is an integer is still on it (floating point at the boundary)", () => {
    // Widths whose column puts some edge on an integer N: N − EDGE_PX must not read as the day before.
    for (let w = 700; w <= 2600; w++) {
      const c: Geometry = { origin: ORIGIN, colW: (w - 64) / 7, viewportW: w - 64, days: 7 };
      for (let k = 1; k <= 2 * R; k++) {
        const x = xOfDay(c, ORIGIN - R + k);
        if (Number.isInteger(x)) expect(leftDayAt(c, x - EDGE_PX), `${w} px, column ${k}`).toBe(ORIGIN - R + k);
      }
    }
  });

  it("a stored edge shows exactly the view's days", () => {
    for (const dpr of DPRS)
      for (let day = ORIGIN - 20; day <= ORIGIN + 20; day++)
        for (const x of stored(xOfDay(f, day), dpr)) expect(visibleRange(f, x)).toEqual({ from: day, to: day + 6 });
  });

  it("re-anchors from the left day of a stored edge", () => {
    for (const x of stored(xOfDay(f, ORIGIN + 200), 1)) expect(reanchorShift(f, x)).toBe(200);
    for (const x of stored(xOfDay(f, ORIGIN + 100), 2)) expect(reanchorShift(f, x)).toBe(0);
  });
});

describe("visibleRange", () => {
  it("colW 200 in a 1400 px viewport on a day edge shows exactly 7 days", () => {
    expect(visibleRange(g, xOfDay(g, ORIGIN))).toEqual({ from: ORIGIN, to: ORIGIN + 6 });
  });

  it("between two edges shows the partial day at each end", () => {
    expect(visibleRange(g, xOfDay(g, ORIGIN) + 50)).toEqual({ from: ORIGIN, to: ORIGIN + 7 });
  });

  it("a one-day view on its edge shows one day", () => {
    const day: Geometry = { origin: ORIGIN, colW: 1300, viewportW: 1300, days: 1 };
    expect(visibleRange(day, xOfDay(day, ORIGIN + 3))).toEqual({ from: ORIGIN + 3, to: ORIGIN + 3 });
  });
});

describe("renderWindow", () => {
  it("is the visible range plus one viewport of days on each side", () => {
    expect(renderWindow(g, xOfDay(g, ORIGIN))).toEqual({ from: ORIGIN - 7, to: ORIGIN + 13 });
    expect(renderWindow(g, xOfDay(g, ORIGIN) + 50)).toEqual({ from: ORIGIN - 7, to: ORIGIN + 14 });
  });

  it("is clamped to the canvas", () => {
    expect(renderWindow(g, 0)).toEqual({ from: ORIGIN - R, to: ORIGIN - R + 13 });
    const end = canvasWidth(g) - g.viewportW;
    expect(renderWindow(g, end)).toEqual({ from: ORIGIN + R - 13, to: ORIGIN + R });
  });
});

describe("snapLeft", () => {
  it("rounds to the nearest day edge", () => {
    const x = xOfDay(g, ORIGIN);
    expect(snapLeft(g, x)).toBe(x);
    expect(snapLeft(g, x + 99)).toBe(x);
    expect(snapLeft(g, x + 100)).toBe(x + 200);
    expect(snapLeft(g, x - 101)).toBe(x - 200);
  });
});

describe("reanchorShift", () => {
  const half = Math.floor(R / 2);

  it("is 0 while the left day is within R/2 of the origin", () => {
    expect(reanchorShift(g, xOfDay(g, ORIGIN))).toBe(0);
    expect(reanchorShift(g, xOfDay(g, ORIGIN + half))).toBe(0);
    expect(reanchorShift(g, xOfDay(g, ORIGIN - half))).toBe(0);
    expect(reanchorShift(g, xOfDay(g, ORIGIN + half) + 150)).toBe(0);
  });

  it("beyond R/2 moves the origin onto the left day", () => {
    expect(reanchorShift(g, xOfDay(g, ORIGIN + half + 1))).toBe(half + 1);
    expect(reanchorShift(g, xOfDay(g, ORIGIN - half - 1))).toBe(-half - 1);
    expect(reanchorShift(g, xOfDay(g, ORIGIN + 250) + 30)).toBe(250);
  });

  it("keeps the left day and its offset when applied", () => {
    const s = xOfDay(g, ORIGIN + 250) + 30;
    const k = reanchorShift(g, s);
    const moved: Geometry = { ...g, origin: g.origin + k };
    const s2 = s - k * g.colW;
    expect(dayAtX(moved, s2)).toBe(dayAtX(g, s));
    expect(s2 - xOfDay(moved, dayAtX(moved, s2))).toBe(30);
    expect(s2).toBe(R * g.colW + 30); // back at the canvas centre
  });
});

describe("isoWeekday", () => {
  it("1970-01-01 (epoch day 0) was a Thursday", () => {
    expect(isoWeekday(0)).toBe(4);
  });

  it("walks the week, before the epoch too", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(isoWeekday)).toEqual([4, 5, 6, 7, 1, 2, 3]);
    expect(isoWeekday(-1)).toBe(3);
    expect(isoWeekday(-4)).toBe(7);
    expect(isoWeekday(ORIGIN)).toBe(1); // 2026-11-16 is a Monday
  });
});

describe("weekStartDay", () => {
  it("weekStart 1 (Monday) → the Monday on or before the day", () => {
    expect(weekStartDay(ORIGIN, 1)).toBe(ORIGIN);
    expect(weekStartDay(ORIGIN + 6, 1)).toBe(ORIGIN); // Sunday 22
    expect(weekStartDay(ORIGIN + 7, 1)).toBe(ORIGIN + 7);
  });

  it("weekStart 7 (Sunday) → the Sunday on or before the day", () => {
    expect(weekStartDay(ORIGIN, 7)).toBe(ORIGIN - 1); // Monday 16 → Sunday 15
    expect(weekStartDay(ORIGIN - 1, 7)).toBe(ORIGIN - 1);
    expect(weekStartDay(ORIGIN + 5, 7)).toBe(ORIGIN - 1); // Saturday 21
    expect(weekStartDay(ORIGIN + 6, 7)).toBe(ORIGIN + 6);
  });

  it("works before the epoch", () => {
    expect(weekStartDay(0, 1)).toBe(-3); // Thursday 1970-01-01 → Monday 1969-12-29
    expect(isoWeekday(weekStartDay(-100, 6))).toBe(6);
  });
});
