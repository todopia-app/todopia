import { describe, expect, it } from "vitest";
import { CheckinSource, EntityKind, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { goal, goalCheckin, task } from "../../../test/sync-fixtures";
import type { GoalFields } from "./goal";
import { createCheckin, createGoal, purgeCheckin, roundValue, setTaskGoal, trashGoal, updateCheckin, updateGoal } from "./goal-edit";

// Goal and check-in builders (goals spec §4, ADR 0069). Masks mirror `server/internal/sync/entity/goal.go` and
// `goal_checkin.go`; a check-in's `goal_id` is create-only. The read rule's cases are `goal-math.test.ts`'s
// (`readCheckins`).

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

describe("roundValue", () => {
  it("keeps at most 2 decimals, half away from zero on the number as written", () => {
    expect(roundValue(1.2345)).toBe(1.23);
    expect(roundValue(1.005)).toBe(1.01); // the double is 1.00499…: rounding it would give 1
    expect(roundValue(-1.005)).toBe(-1.01);
    expect(roundValue(2.675)).toBe(2.68);
    expect(roundValue(-0.004)).toBe(0);
    expect(Object.is(roundValue(-0.004), 0)).toBe(true); // never −0
    expect(roundValue(0.005)).toBe(0.01);
    expect(roundValue(92.5)).toBe(92.5);
    expect(roundValue(23400)).toBe(23400);
  });

  it("a tiny, a huge or a non-finite value", () => {
    expect(roundValue(1e-7)).toBe(0);
    expect(roundValue(1e21)).toBe(1e21);
    expect(roundValue(-1e22)).toBe(-1e22);
    expect(roundValue(NaN)).toBeNaN();
    expect(roundValue(Infinity)).toBe(Infinity);
  });
});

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
