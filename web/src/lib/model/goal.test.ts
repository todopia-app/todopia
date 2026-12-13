import { describe, expect, it } from "vitest";
import { CheckinSource, EntityKind, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { goal, goalCheckin, task, ts } from "../../../test/sync-fixtures";
import { createCheckin, createGoal, goalsInOrder, liveGoal, purgeCheckin, setTaskGoal, trashGoal, updateCheckin, updateGoal, type GoalFields } from "./goal";

// Goal and check-in builders and reads (goals spec §4, ADR 0069). Masks mirror `server/internal/sync/entity/goal.go`
// and `goal_checkin.go`; a check-in's `goal_id` is create-only.

const FIELDS: GoalFields = {
  title: "Run",
  color: "green",
  unit: "km",
  prefix: "",
  startValue: 0,
  startDate: "2026-12-01",
  targetValue: 500,
  deadline: "2027-06-30",
  milestones: [100, 250],
};

describe("createGoal", () => {
  it("a CREATE of every field, masked, with the given id", () => {
    const m = createGoal({ ...FIELDS, id: "g1", sortKey: "a" });
    expect(m).toMatchObject({ clientMutId: "", id: "g1", entity: EntityKind.GOAL, op: Op.CREATE });
    expect(m.patch.case).toBe("goal");
    expect(m.patch.value).toMatchObject({ id: "g1", ...FIELDS, sortKey: "a" });
    expect(m.mask?.paths).toEqual(["title", "color", "unit", "prefix", "start_value", "start_date", "target_value", "deadline", "milestones", "sort_key"]);
  });

  it("a fresh UUIDv7 id without one; the milestones are a copy", () => {
    const milestones = [10];
    const m = createGoal({ ...FIELDS, milestones, sortKey: "a" });
    expect(m.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(m.patch.value!.id).toBe(m.id);
    milestones.push(20);
    expect((m.patch.value as { milestones: number[] }).milestones).toEqual([10]);
  });
});

describe("updateGoal", () => {
  it("masks exactly the given fields", () => {
    const g = goal("g1");
    const m = updateGoal(g, { title: "Ride", targetValue: 80, milestones: [] });
    expect(m).toMatchObject({ id: "g1", entity: EntityKind.GOAL, op: Op.UPDATE });
    expect(m.patch.value).toMatchObject({ id: "g1", title: "Ride", targetValue: 80, milestones: [] });
    expect(m.mask?.paths).toEqual(["title", "target_value", "milestones"]);
    expect(updateGoal(g, { sortKey: "b" }).mask?.paths).toEqual(["sort_key"]);
    expect(updateGoal(g, { deadline: "" }).mask?.paths).toEqual(["deadline"]);
  });
});

describe("trashGoal", () => {
  it("a DELETE whose batch the runner fills", () => {
    expect(trashGoal(goal("g1"))).toMatchObject({ clientMutId: "", id: "g1", entity: EntityKind.GOAL, op: Op.DELETE, trashBatchId: "" });
  });
});

describe("check-ins", () => {
  it("createCheckin: a CREATE logged by hand", () => {
    const m = createCheckin({ id: "c1", goalId: "g1", date: "2026-12-10", value: 12.5 });
    expect(m).toMatchObject({ id: "c1", entity: EntityKind.GOAL_CHECKIN, op: Op.CREATE });
    expect(m.patch.value).toMatchObject({ id: "c1", goalId: "g1", date: "2026-12-10", value: 12.5, source: CheckinSource.MANUAL });
    expect(m.mask?.paths).toEqual(["goal_id", "date", "value", "source"]);
    expect(createCheckin({ goalId: "g1", date: "2026-12-10", value: 1 }).id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  });

  it("updateCheckin: the value only, never the create-only goal_id", () => {
    const m = updateCheckin(goalCheckin("c1", "g1"), 30);
    expect(m).toMatchObject({ id: "c1", entity: EntityKind.GOAL_CHECKIN, op: Op.UPDATE });
    expect(m.patch.value).toMatchObject({ id: "c1", value: 30 });
    expect(m.mask?.paths).toEqual(["value"]);
  });

  it("purgeCheckin: a PURGE without a batch (a hard delete, never the trash)", () => {
    expect(purgeCheckin(goalCheckin("c1", "g1"))).toMatchObject({ id: "c1", entity: EntityKind.GOAL_CHECKIN, op: Op.PURGE, trashBatchId: "" });
  });
});

describe("setTaskGoal", () => {
  it("an UPDATE of goal_id alone; \"\" unlinks", () => {
    const m = setTaskGoal(task("t1"), "g1");
    expect(m).toMatchObject({ id: "t1", entity: EntityKind.TASK, op: Op.UPDATE });
    expect(m.patch.value).toMatchObject({ id: "t1", goalId: "g1" });
    expect(m.mask?.paths).toEqual(["goal_id"]);
    expect(setTaskGoal(task("t1", { goalId: "g1" }), "").patch.value).toMatchObject({ goalId: "" });
  });
});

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
