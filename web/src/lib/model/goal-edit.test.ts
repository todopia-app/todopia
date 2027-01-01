import { describe, expect, it } from "vitest";
import { CheckinSource, EntityKind, GoalMeasure, Op, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { goal, goalCheckin, task } from "../../../test/sync-fixtures";
import type { GoalFields } from "./goal";
import { createCheckin, createGoal, openSteps, purgeCheckin, roundValue, setStepKey, setTaskGoal, pressed, pressSize, stepDropKeys, trashGoal, updateCheckin, updateGoal } from "./goal-edit";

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
  milestones: [100, 250], measure: GoalMeasure.UNSPECIFIED, why: "", area: "",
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
    expect(m.mask?.paths).toEqual(["title", "color", "unit", "prefix", "start_value", "start_date", "target_value", "deadline", "milestones", "sort_key", "measure", "why", "area"]);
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

  it("a step ordered in its goal leaves its order key with it (ADR 0069)", () => {
    const m = setTaskGoal(task("t1", { goalId: "g1", goalSortKey: "a3" }), "g2");
    expect(m.patch.value).toMatchObject({ goalId: "g2", goalSortKey: "" });
    expect(m.mask?.paths).toEqual(["goal_id", "goal_sort_key"]);
  });
});

describe("the steps' own order (ADR 0069)", () => {
  const day = (d: string) => ({ scheduleKind: ScheduleKind.ALL_DAY, startDate: d, endDate: d });
  const step = (id: string, over: Parameters<typeof task>[1] = {}) => task(id, { goalId: "g", listId: "l", ...over });

  it("setStepKey is an UPDATE of goal_sort_key alone", () => {
    const m = setStepKey(task("t1"), "a5");
    expect(m).toMatchObject({ id: "t1", entity: EntityKind.TASK, op: Op.UPDATE });
    expect(m.patch.value).toMatchObject({ id: "t1", goalSortKey: "a5" });
    expect(m.mask?.paths).toEqual(["goal_sort_key"]);
  });

  it("openSteps: the ordered steps by key, then the others by start day (undated last), list order, id; live and open only", () => {
    const tasks = [
      step("u2", { sortKey: "b" }),
      step("u1", { sortKey: "a" }),
      step("d2", day("2026-12-20")),
      step("d1", day("2026-12-15")),
      step("k2", { goalSortKey: "a7" }),
      step("k1", { goalSortKey: "a3", ...day("2026-12-30") }),
      step("done", { status: TaskStatus.DONE, goalSortKey: "a1" }),
      step("dropped", { status: TaskStatus.WONT_DO }),
      step("gone", { deletedAt: { seconds: 1n, nanos: 0 } as never }),
      task("other", { goalId: "g2" }),
    ];
    expect(openSteps(tasks, "g", "UTC").map((t) => t.id)).toEqual(["k1", "k2", "d1", "d2", "u1", "u2"]);
  });

  it("stepDropKeys: a first reorder keys the steps above the drop, in order; those below stay unkeyed", () => {
    const open = openSteps([step("a", day("2026-12-15")), step("b", day("2026-12-16")), step("c", day("2026-12-17")), step("d")], "g", "UTC");
    const keys = stepDropKeys(open, "d", "a")!;
    expect([...keys.keys()]).toEqual(["a", "d"]);
    expect(keys.get("a")! < keys.get("d")!).toBe(true);
    const after = openSteps(
      open.map((t) => ({ ...t, goalSortKey: keys.get(t.id) ?? "" })),
      "g",
      "UTC",
    );
    expect(after.map((t) => t.id)).toEqual(["a", "d", "b", "c"]);
  });

  it("stepDropKeys: once ordered, a move writes the moved step's key only; null where it already is or for no open step", () => {
    const open = [step("a", { goalSortKey: "a1" }), step("b", { goalSortKey: "a2" }), step("c", { goalSortKey: "a3" })];
    const keys = stepDropKeys(open, "c", null)!;
    expect([...keys.keys()]).toEqual(["c"]);
    expect(keys.get("c")! < "a1").toBe(true);
    expect(stepDropKeys(open, "b", "a")).toBeNull();
    expect(stepDropKeys(open, "a", null)).toBeNull();
    expect(stepDropKeys(open, "x", null)).toBeNull();
    expect(stepDropKeys(open, "a", "x")).toBeNull();
  });
});

describe("a press of − or + (ADR 0100)", () => {
  const to = (targetValue: number, over = {}) => goal("g", { startValue: 0, targetValue, milestones: [], ...over });

  it("is a round number near 1 % of the way, never below 1 where the numbers are whole", () => {
    expect(pressSize(to(100), 38)).toBe(1);
    expect(pressSize(to(4200), 2650)).toBe(50);
    expect(pressSize(to(50_000), 0)).toBe(500);
    expect(pressSize(to(10), 4)).toBe(1);
    expect(pressSize(to(21.1), 0)).toBe(0.2);
    expect(pressSize(to(80, { startValue: 92.5 }), 90)).toBe(0.1);
  });

  it("goes toward the target and back, and stops at both ends", () => {
    expect(pressed(to(100), 38, 1)).toBe(39);
    expect(pressed(to(100), 38, -1)).toBe(37);
    expect(pressed(to(4200), 4190, 1)).toBe(4200);
    expect(pressed(to(4200), 20, -1)).toBe(0);
    expect(pressed(to(80, { startValue: 92 }), 90, 1)).toBe(89);
    expect(pressed(to(80, { startValue: 92 }), 92, -1)).toBe(92);
  });
});
