import { describe, expect, it } from "vitest";
import { fakeEngine } from "../../../test/commands-fixtures";
import { goal, goalCheckin, ts } from "../../../test/sync-fixtures";
import { formatCompact, goalProgress, latestValue, progress, goalsInOrder, liveGoal } from "./goal";

// The goal reads the shell's commands make (goals spec §4); the builders are `goal-edit.test.ts`'s.

describe("reads", () => {
  const engine = () =>
    fakeEngine({
      goals: [goal("b", { sortKey: "b" }), goal("a2", { sortKey: "a" }), goal("a1", { sortKey: "a" }), goal("gone", { sortKey: "0", deletedAt: ts(5), trashBatchId: "x" })],
    });

  it("goalsInOrder: the live goals by sort key, then id", () => {
    expect(goalsInOrder(engine()).map((g) => g.id)).toEqual(["a1", "a2", "b"]);
  });

  it("liveGoal: a live goal; none for \"\", undefined, a trashed or a missing id", () => {
    const e = engine();
    expect(liveGoal(e, "b")?.id).toBe("b");
    expect(liveGoal(e, "")).toBeUndefined();
    expect(liveGoal(e, undefined)).toBeUndefined();
    expect(liveGoal(e, "gone")).toBeUndefined();
    expect(liveGoal(e, "nope")).toBeUndefined();
  });
});

describe("progress", () => {
  const g = goal("g", { startValue: 100, targetValue: 0 });
  const withRows = (...rows: ReturnType<typeof goalCheckin>[]) => fakeEngine({ goals: [g], goalCheckins: rows });

  it("latestValue: the row of the latest date; among that date's rows the later createdAt; undefined with none", () => {
    expect(latestValue(withRows(), "g")).toBeUndefined();
    const e = withRows(
      goalCheckin("a", "g", { date: "2026-12-10", value: 80 }),
      goalCheckin("b", "g", { date: "2026-12-12", value: 70, createdAt: ts(1) }),
      goalCheckin("c", "g", { date: "2026-12-12", value: 60, createdAt: ts(2) }),
      goalCheckin("d", "g", { date: "2026-12-11", value: 90 }),
    );
    expect(latestValue(e, "g")).toBe(60);
  });

  it("goalProgress: 0 with no check-in; a goal that goes down moves toward its target; clamped to 0..1", () => {
    expect(goalProgress(withRows(), g)).toEqual({ current: 100, progress: 0 });
    expect(goalProgress(withRows(goalCheckin("a", "g", { value: 80 })), g).progress).toBeCloseTo(0.2);
    expect(goalProgress(withRows(goalCheckin("a", "g", { value: -5 })), g).progress).toBe(1);
    expect(goalProgress(withRows(goalCheckin("a", "g", { value: 130 })), g).progress).toBe(0);
  });

  it("a goal whose target equals its start (a bad synced row) reads 0, never NaN", () => {
    const bad = goal("bad", { startValue: 5, targetValue: 5 });
    expect(progress(bad, 7)).toBe(0);
    expect(goalProgress(fakeEngine({ goals: [bad], goalCheckins: [goalCheckin("c", "bad", { value: 7 })] }), bad)).toEqual({ current: 7, progress: 0 });
  });

  it("formatCompact is reachable from the shell's side", () => {
    expect(formatCompact(23400, "", "en")).toBe("23.4k");
  });
});
