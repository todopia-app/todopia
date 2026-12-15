import { describe, expect, it } from "vitest";
import { goal } from "../../../../test/sync-fixtures";
import { planMark, roadPoint, roadStops, valueOnDay } from "./road";

// The road (goals spec §6.2): where its stops sit along its length, which are passed, and whether the plan's ring shows.

/** A straight path 100 long on the x axis: a point at length l is (l, 0). */
const line = { getTotalLength: () => 100, getPointAtLength: (l: number) => ({ x: l, y: 0 }) } as unknown as SVGPathElement;

describe("roadPoint", () => {
  it("is the point at that fraction of the path's length, clamped to its ends", () => {
    expect(roadPoint(line, 0.25)).toEqual({ x: 25, y: 0 });
    expect(roadPoint(line, 0)).toEqual({ x: 0, y: 0 });
    expect(roadPoint(line, -1)).toEqual({ x: 0, y: 0 });
    expect(roadPoint(line, 2)).toEqual({ x: 100, y: 0 });
    expect(roadPoint(line, Number.NaN)).toEqual({ x: 0, y: 0 });
  });
});

describe("roadStops", () => {
  const yt = goal("yt", { startValue: 1200, targetValue: 50000, milestones: [5000, 10000, 25000] });

  it("places the milestones and the target by progress; those at or behind the value are passed", () => {
    const stops = roadStops(yt, 23400);
    expect(stops.map((s) => s.value)).toEqual([5000, 10000, 25000, 50000]);
    expect(stops.map((s) => s.finish)).toEqual([false, false, false, true]);
    expect(stops.map((s) => s.passed)).toEqual([true, true, false, false]);
    expect(stops[2]!.at).toBeCloseTo((25000 - 1200) / 48800, 9);
    expect(stops[3]!.at).toBe(1);
  });

  it("a value exactly on a milestone passes it; the target passes at the target and beyond", () => {
    expect(roadStops(yt, 25000).map((s) => s.passed)).toEqual([true, true, true, false]);
    expect(roadStops(yt, 60000).every((s) => s.passed)).toBe(true);
  });

  it("a goal that goes down orders its stops toward the target", () => {
    const weight = goal("w", { startValue: 92, targetValue: 80, milestones: [85, 90] });
    const stops = roadStops(weight, 88);
    expect(stops.map((s) => s.value)).toEqual([90, 85, 80]);
    expect(stops.map((s) => s.passed)).toEqual([true, false, false]);
    expect(stops[0]!.at).toBeCloseTo(2 / 12, 9);
  });
});

describe("valueOnDay", () => {
  const g = goal("g", { startValue: 100 });
  const rows = [
    { date: "2026-12-10", value: 300 },
    { date: "2026-12-01", value: 200 },
  ];

  it("is the latest check-in on or before the day, in any order; before the first, the start", () => {
    expect(valueOnDay(g, rows, "2026-12-01")).toBe(200);
    expect(valueOnDay(g, rows, "2026-12-09")).toBe(200);
    expect(valueOnDay(g, rows, "2026-12-10")).toBe(300);
    expect(valueOnDay(g, rows, "2027-01-01")).toBe(300);
    expect(valueOnDay(g, rows, "2026-11-30")).toBe(100);
    expect(valueOnDay(g, [], "2026-12-05")).toBe(100);
  });
});

describe("planMark", () => {
  const g = goal("g", { startValue: 0, targetValue: 1000 });

  it("is the plan's place on the road, hidden within 1.5 % of the user", () => {
    expect(planMark(g, 400, 500)).toBeCloseTo(0.5, 9);
    expect(planMark(g, 500, 400)).toBeCloseTo(0.4, 9);
    expect(planMark(g, 400, 414)).toBeUndefined();
    expect(planMark(g, 400, 386)).toBeUndefined();
    expect(planMark(g, 400, 416)).toBeCloseTo(0.416, 9);
  });

  it("is absent without a plan (no deadline)", () => {
    expect(planMark(g, 400, undefined)).toBeUndefined();
  });
});
