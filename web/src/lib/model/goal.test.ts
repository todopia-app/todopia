import { describe, expect, it } from "vitest";
import { fakeEngine } from "../../../test/commands-fixtures";
import { goal, ts } from "../../../test/sync-fixtures";
import { goalsInOrder, liveGoal } from "./goal";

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
