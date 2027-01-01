import { describe, expect, it } from "vitest";
import { GoalMeasure, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { goal, goalCheckin, list, task, ts } from "../../../test/sync-fixtures";
import { countSteps, formatCompact, goalFigures, goalProgress, latestValue, progress, goalsInOrder, listGoal, liveGoal, stampedGoal } from "./goal";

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
    expect(goalProgress(withRows(), g)).toEqual({ current: 100, of: 0, progress: 0 });
    expect(goalProgress(withRows(goalCheckin("a", "g", { value: 80 })), g).progress).toBeCloseTo(0.2);
    expect(goalProgress(withRows(goalCheckin("a", "g", { value: -5 })), g).progress).toBe(1);
    expect(goalProgress(withRows(goalCheckin("a", "g", { value: 130 })), g).progress).toBe(0);
  });

  it("a goal whose target equals its start (a bad synced row) reads 0, never NaN", () => {
    const bad = goal("bad", { startValue: 5, targetValue: 5 });
    expect(progress(bad, 7)).toBe(0);
    expect(goalProgress(fakeEngine({ goals: [bad], goalCheckins: [goalCheckin("c", "bad", { value: 7 })] }), bad)).toEqual({ current: 7, of: 5, progress: 0 });
  });

  it("formatCompact is reachable from the shell's side", () => {
    expect(formatCompact(23400, "", "en")).toBe("23.4k");
  });
});

describe("listGoal and stampedGoal (ADR 0076: a list's goal is the default goal of its tasks)", () => {
  const engine = () =>
    fakeEngine({
      goals: [goal("g1"), goal("g2"), goal("old", { deletedAt: ts(5) })],
      lists: [
        list("root", { goalId: "g1" }),
        list("mid", { parentId: "root" }),
        list("leaf", { parentId: "mid" }),
        list("own", { parentId: "root", goalId: "g2" }),
        list("stale", { goalId: "old" }),
        list("plain"),
        list("gone", { goalId: "g1", deletedAt: ts(5) }),
      ],
    });

  it("is the list's own live goal, else the nearest ancestor list's, else none", () => {
    const e = engine();
    expect(listGoal(e, "root")).toBe("g1");
    expect(listGoal(e, "leaf")).toBe("g1");
    expect(listGoal(e, "own")).toBe("g2");
    expect(listGoal(e, "plain")).toBe("");
  });

  it("reads a trashed goal, a trashed list and a missing list as none", () => {
    const e = engine();
    expect(listGoal(e, "stale")).toBe("");
    expect(listGoal(e, "gone")).toBe("");
    expect(listGoal(e, "nope")).toBe("");
  });

  it("stamps a task moved into another list without a live goal only", () => {
    const e = engine();
    expect(stampedGoal(e, task("a", { listId: "plain" }), "leaf")).toBe("g1");
    expect(stampedGoal(e, task("b", { listId: "plain", goalId: "old" }), "leaf")).toBe("g1");
    expect(stampedGoal(e, task("c", { listId: "plain", goalId: "g2" }), "leaf")).toBeUndefined();
    expect(stampedGoal(e, task("d", { listId: "leaf" }), "leaf")).toBeUndefined();
    expect(stampedGoal(e, task("e", { listId: "leaf" }), "plain")).toBeUndefined();
    expect(stampedGoal(e, task("n", { listId: "plain", status: TaskStatus.NOTE }), "leaf")).toBeUndefined();
  });
});

describe("a goal by its steps (ADR 0100)", () => {
  const g = goal("g", { measure: GoalMeasure.STEPS, startValue: 0, targetValue: 1, prefix: "$" });
  const step = (id: string, over = {}) => task(id, { goalId: "g", status: TaskStatus.TODO, ...over });
  const at = (...tasks: ReturnType<typeof task>[]) => fakeEngine({ goals: [g], tasks, goalCheckins: [goalCheckin("c", "g", { value: 1 })] });

  it("is the done steps of all: won't do, notes, trashed and other goals' tasks are none, the backlog's are", () => {
    const e = at(
      step("done", { status: TaskStatus.DONE }),
      step("todo"),
      step("backlog", { status: TaskStatus.BACKLOG }),
      step("wont", { status: TaskStatus.WONT_DO }),
      step("note", { status: TaskStatus.NOTE }),
      step("trashed", { status: TaskStatus.DONE, deletedAt: ts(5), trashBatchId: "b" }),
      task("other", { goalId: "h", status: TaskStatus.DONE }),
    );
    expect(countSteps(e, "g")).toEqual({ done: 1, all: 3 });
    const now = goalProgress(e, g);
    expect(now.progress).toBeCloseTo(1 / 3); // the check-in is not read
    expect(goalFigures(g, now, "en-US")).toEqual({ at: "1", of: "3" });
  });

  it("an open repeating step is not counted: it never ends; one that ended is", () => {
    expect(countSteps(at(step("a"), step("r", { rrule: "FREQ=DAILY" })), "g")).toEqual({ done: 0, all: 1 });
    expect(countSteps(at(step("r", { rrule: "FREQ=DAILY;COUNT=3", status: TaskStatus.DONE })), "g")).toEqual({ done: 1, all: 1 });
  });

  it("none is 0, all done is reached, and a new step opens it again", () => {
    expect(goalProgress(at(), g).progress).toBe(0);
    expect(goalProgress(at(step("a", { status: TaskStatus.DONE })), g).progress).toBe(1);
    expect(goalProgress(at(step("a", { status: TaskStatus.DONE }), step("b")), g).progress).toBe(0.5);
  });

  it("turned to a number it reads its check-ins again", () => {
    const number = { ...g, measure: GoalMeasure.UNSPECIFIED };
    expect(goalProgress(at(step("a")), number)).toMatchObject({ current: 1, progress: 1, of: 1 });
  });
});
