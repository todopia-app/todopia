import { jsWork } from "../../../test/js-work";
import { describe, expect, it } from "vitest";
import { isoOfEpochDay, epochDayOfIso } from "../core/time";
import { goal } from "../../../test/sync-fixtures";
import { goalNumbers } from "./goal-math";

describe("goalNumbers' work", () => {
  it("reads each check-in a few times", () => {
    const start = epochDayOfIso("2023-01-01")!;
    const g = goal("g", { startValue: 0, startDate: "2023-01-01", targetValue: 100000, deadline: "2027-12-31", milestones: [10000, 25000, 50000] });
    const pts = Array.from({ length: 1000 }, (_, i) => ({ date: isoOfEpochDay(start + i), value: i * 40 }));
    const today = isoOfEpochDay(start + 1000);
    goalNumbers(g, pts, today);
    expect(jsWork(() => goalNumbers(g, pts, today))).toBeLessThanOrEqual(12_000);
  });
});
