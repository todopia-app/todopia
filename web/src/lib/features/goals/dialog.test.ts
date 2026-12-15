import { describe, expect, it } from "vitest";
import { addMilestone, addMonths, droppedNote, fitMilestones, splitUnit } from "./dialog";

describe("fitMilestones", () => {
  it("keeps what falls strictly between start and target, rounded, unique, sorted toward the target", () => {
    expect(fitMilestones([5000, 1000, 1000.004, 0, 10000, 12000], 0, 10000)).toEqual([1000, 5000]);
  });
  it("sorts a goal that goes down from the start toward the target", () => {
    expect(fitMilestones([80, 90, 85.5, 92, 70], 92, 80)).toEqual([90, 85.5]);
  });
  it("drops what rounds onto an end", () => {
    expect(fitMilestones([0.004, 99.996, 50], 0, 100)).toEqual([50]);
  });
  it("is empty while start and target are not a range", () => {
    expect(fitMilestones([5], 10, 10)).toEqual([]);
    expect(fitMilestones([5], Number.NaN, 10)).toEqual([]);
  });
});

describe("addMilestone", () => {
  it("inserts in order", () => {
    expect(addMilestone([1000, 2500, 5000], 7500, 0, 10000)).toEqual([1000, 2500, 5000, 7500]);
    expect(addMilestone([1000, 5000], 2500, 0, 10000)).toEqual([1000, 2500, 5000]);
  });
  it("refuses a duplicate (after rounding), a value outside, a non-number and the eleventh", () => {
    expect(addMilestone([1000], 1000.001, 0, 10000)).toBeUndefined();
    expect(addMilestone([1000], 10000, 0, 10000)).toBeUndefined();
    expect(addMilestone([1000], undefined, 0, 10000)).toBeUndefined();
    expect(addMilestone(Array.from({ length: 10 }, (_, i) => i + 1), 50, 0, 100)).toBeUndefined();
  });
});

describe("droppedNote", () => {
  it("counts in the singular and the plural", () => {
    expect(droppedNote(1)).toBe("1 milestone no longer fits and will be removed");
    expect(droppedNote(2)).toBe("2 milestones no longer fit and will be removed");
  });
});

describe("addMonths", () => {
  it("moves a date by whole months, the day clamped to the month's end", () => {
    expect(addMonths("2026-12-14", 3)).toBe("2027-03-14");
    expect(addMonths("2026-12-14", 12)).toBe("2027-12-14");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
  });
});

describe("splitUnit", () => {
  it("a leading $ is the prefix, the rest the unit", () => {
    expect(splitUnit("$ per hour")).toEqual({ prefix: "$", unit: "per hour" });
    expect(splitUnit("$per month")).toEqual({ prefix: "$", unit: "per month" });
    expect(splitUnit("pages")).toEqual({ prefix: "", unit: "pages" });
    expect(splitUnit("$")).toEqual({ prefix: "$", unit: "" });
  });
});
