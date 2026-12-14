import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { goal, goalCheckin } from "../../../test/sync-fixtures";
import { crossed, currentValue, formatCompact, formatFull, goalNumbers, progress, readCheckins, suggestMilestones } from "./goal-math";

const at = (seconds: number) => create(TimestampSchema, { seconds: BigInt(seconds), nanos: 0 });

describe("readCheckins", () => {
  it("keeps per date the latest createdAt and sorts by date", () => {
    const pts = readCheckins([
      goalCheckin("c", "g", { date: "2026-12-02", value: 5, createdAt: at(10) }),
      goalCheckin("a", "g", { date: "2026-12-01", value: 1, createdAt: at(20) }),
      goalCheckin("b", "g", { date: "2026-12-01", value: 2, createdAt: at(30) }),
    ]);
    expect(pts).toEqual([{ date: "2026-12-01", value: 2 }, { date: "2026-12-02", value: 5 }]);
  });

  it("ranks a pending row (no createdAt) as the latest of its date (R8a)", () => {
    const pts = readCheckins([
      goalCheckin("a", "g", { date: "2026-12-01", value: 1, createdAt: at(99) }),
      goalCheckin("z", "g", { date: "2026-12-01", value: 7 }),
    ]);
    expect(pts).toEqual([{ date: "2026-12-01", value: 7 }]);
  });

  it("breaks a tie by id, larger wins, among equal createdAt and among pending rows", () => {
    expect(readCheckins([goalCheckin("b", "g", { value: 2, createdAt: at(5) }), goalCheckin("a", "g", { value: 1, createdAt: at(5) })])).toEqual([{ date: "2026-12-10", value: 2 }]);
    expect(readCheckins([goalCheckin("a", "g", { value: 1 }), goalCheckin("b", "g", { value: 2 })])).toEqual([{ date: "2026-12-10", value: 2 }]);
  });
});

describe("numbers", () => {
  const g = goal("g", { startValue: 100, startDate: "2026-01-01", targetValue: 200 });
  it("current value and progress", () => {
    expect(currentValue(g, [])).toBe(100);
    expect(currentValue(g, [{ date: "2026-02-01", value: 150 }])).toBe(150);
    expect(progress(g, 150)).toBe(0.5);
    expect(progress(g, 50)).toBe(0);
    expect(progress(g, 250)).toBe(1);
  });

  it("a deadline on the start day never produces NaN", () => {
    const n = goalNumbers(goal("g", { startValue: 0, startDate: "2026-12-13", targetValue: 10, deadline: "2026-12-13" }), [], "2026-12-13");
    expect(Object.values(n).every((v) => typeof v !== "number" || Number.isFinite(v))).toBe(true);
  });

  it("with 7-29 days of history per30 is the change since the start, unscaled; the forecast uses the daily rate (R9)", () => {
    const n = goalNumbers(g, [{ date: "2026-01-11", value: 110 }], "2026-01-11");
    expect(n.per30).toBeCloseTo(10);
    expect(n.forecast).toBe("2026-04-11"); // 90 left at 1 a day
  });

  it("has no pace under 7 days of history", () => {
    expect(goalNumbers(g, [{ date: "2026-01-05", value: 110 }], "2026-01-06").per30).toBeUndefined();
  });
});

describe("crossed", () => {
  it("lists milestones and the target passed toward the target", () => {
    const up = goal("g", { startValue: 0, targetValue: 100, milestones: [25, 50] });
    expect(crossed(up, 10, 60)).toEqual([25, 50]);
    expect(crossed(up, 25, 100)).toEqual([50, 100]);
    expect(crossed(up, 60, 10)).toEqual([]);
    const down = goal("g", { startValue: 92, targetValue: 80, milestones: [88, 84] });
    expect(crossed(down, 90, 83)).toEqual([88, 84]);
    expect(crossed(down, 83, 90)).toEqual([]);
  });
});

describe("suggestMilestones", () => {
  it("returns nothing for a degenerate span", () => {
    expect(suggestMilestones(5, 5)).toEqual([]);
  });
});

describe("format", () => {
  it("compact", () => {
    expect(formatCompact(23400, "", "en")).toBe("23.4k");
    expect(formatCompact(1000, "$", "en")).toBe("$1k");
    expect(formatCompact(999950, "", "en")).toBe("1M");
    expect(formatCompact(-3, "", "en")).toBe("−3");
    expect(formatCompact(-0.001, "", "en")).toBe("0");
    expect(formatCompact(1500, "", "de")).toBe("1,5k");
    expect(formatCompact(-3, "", "ar-EG")).toBe("−٣");
  });
  it("full", () => {
    expect(formatFull(23400, "", "en")).toBe("23,400");
    expect(formatFull(1234.5, "$", "en")).toBe("$1,234.5");
    expect(formatFull(1.005, "", "en")).toBe("1.01");
    expect(formatFull(-2.5, "", "en")).toBe("−2.5");
    expect(formatFull(-3, "", "ar-EG")).toBe("−٣");
  });
});
