import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetUuidv7ForTest } from "../../core/id";
import { EntityKind, GoalMeasure, Op, ScheduleKind, TaskStatus, type Goal, type GoalCheckin, type List, type Task, type UserSettings } from "../../core/pb/todopia/sync/v1/entities_pb";
import { isoOfEpochDay, deviceZone, wallClock } from "../../core/time";
import type { GoalFields } from "../../model/goal";
import { goal, goalCheckin, list, settings, task } from "../../../../test/sync-fixtures";
import { fakeCalendar, fakeContext, fakeEngine, fakeView } from "../../../../test/commands-fixtures";
import { ListKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { loadGoalStep } from "../goal-chunk";
import { createCommands } from "../runner.svelte";
import { createRegistry } from "../registry";
import type { CommandContext } from "../types";
import { commandDefs } from ".";

const NOW = new Date("2026-12-13T12:00:00Z");
const TODAY = isoOfEpochDay(wallClock(NOW.getTime(), deviceZone()).day);
const at = (s: number) => create(TimestampSchema, { seconds: BigInt(s) });

function setup(o: { goals?: Goal[]; checkins?: GoalCheckin[]; tasks?: Task[]; settings?: UserSettings[]; lists?: List[]; now?: () => Date } = {}) {
  const engine = fakeEngine({
    goals: o.goals,
    goalCheckins: o.checkins,
    tasks: o.tasks,
    settings: o.settings,
    lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "A" }), ...(o.lists ?? [])],
    reactive: true,
  });
  const ctx = fakeContext(engine, {
    inboxId: () => "inbox",
    account: { account: { userId: "u1" } } as unknown as CommandContext["account"],
    view: fakeView(),
    calendar: fakeCalendar(),
    now: o.now ?? (() => NOW),
  });
  const cmds = createCommands(ctx, createRegistry(commandDefs), { apple: false });
  return { engine, ctx, cmds, ui: ctx.ui, cal: ctx.calendar };
}

const FIELDS: GoalFields = { title: "Weight", color: "blue", unit: "kg", prefix: "", startValue: 92, startDate: "2026-12-01", targetValue: 80, deadline: "", milestones: [], measure: GoalMeasure.UNSPECIFIED, why: "", area: "" };

// The data commands' step is a lazy chunk (`goal-chunk.ts`): loaded, a run is the synchronous step
// (`goal-chunk.test.ts` runs them before it lands).
beforeAll(() => loadGoalStep());
beforeEach(() => resetUuidv7ForTest());

describe("goal.create", () => {
  it("is one data result: the goal, then the first check-in; undo removes both", () => {
    const f = setup({ goals: [goal("g0", { sortKey: "a" })] });
    f.cmds.run("goal.create", { fields: FIELDS, firstCheckin: { date: "2026-12-02", value: 90 } });
    const [call] = f.engine.calls;
    expect(call!.map((m) => [m.entity, m.op])).toEqual([[EntityKind.GOAL, Op.CREATE], [EntityKind.GOAL_CHECKIN, Op.CREATE]]);
    const g = call![0]!;
    expect(call![1]!.patch.case === "goalCheckin" && call![1]!.patch.value.goalId).toBe(g.id);
    expect(g.patch.case === "goal" && g.patch.value.sortKey > "a").toBe(true);
    f.cmds.undo();
    expect(f.engine.calls[1]!.map((m) => [m.entity, m.op])).toEqual([[EntityKind.GOAL_CHECKIN, Op.PURGE], [EntityKind.GOAL, Op.PURGE]]);
  });

  it("without a first check-in is one mutation and does not pin", () => {
    const f = setup({ settings: [settings("s1", "u1")] });
    f.cmds.run("goal.create", { fields: FIELDS });
    expect(f.engine.calls[0]!.map((m) => m.entity)).toEqual([EntityKind.GOAL]);
  });

  it("a client-made id (the dialog's) is the goal's and its first check-in's goal id", () => {
    const f = setup();
    const id = "0193a1b2-c3d4-7e5f-8a9b-00000000abcd";
    f.cmds.run("goal.create", { id, fields: FIELDS, firstCheckin: { date: "2026-12-02", value: 90 } });
    const [g, c] = f.engine.calls[0]!;
    expect(g!.id).toBe(id);
    expect(c!.patch.case === "goalCheckin" && c!.patch.value.goalId).toBe(id);
    expect(f.engine.goals.has(id)).toBe(true);
  });

  it("a taken id, a trashed goal's too, is refused: one dialog never makes two goals", () => {
    const f = setup({ goals: [goal("g1"), goal("gt", { deletedAt: at(5) })] });
    expect(f.cmds.run("goal.create", { id: "g1", fields: FIELDS })).toBe("unavailable");
    expect(f.cmds.run("goal.create", { id: "gt", fields: FIELDS })).toBe("unavailable");
    expect(f.engine.calls).toEqual([]);
  });

  it("a blank title or a non-finite first value does nothing", () => {
    const f = setup();
    f.cmds.run("goal.create", { fields: { ...FIELDS, title: "  " } });
    f.cmds.run("goal.create", { fields: FIELDS, firstCheckin: { date: "2026-12-02", value: NaN } });
    expect(f.engine.calls).toEqual([]);
  });
});

describe("goal.log", () => {
  const g = goal("g1", { startValue: 92, targetValue: 80 });

  it("on a day with a row is one UPDATE of the read row", () => {
    const f = setup({ goals: [g], checkins: [goalCheckin("c1", "g1", { date: TODAY, value: 91, createdAt: at(10) })] });
    f.cmds.run("goal.log", { goalId: "g1", value: 90 });
    expect(f.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([[Op.UPDATE, "c1"]]);
  });

  it("updates the latest of two rows of the day", () => {
    const f = setup({
      goals: [g],
      checkins: [goalCheckin("c1", "g1", { date: TODAY, createdAt: at(10) }), goalCheckin("c2", "g1", { date: TODAY, createdAt: at(20) })],
    });
    f.cmds.run("goal.log", { goalId: "g1", value: 90 });
    expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["c2"]);
  });

  it("on a new day is one CREATE dated today", () => {
    const f = setup({ goals: [g], checkins: [goalCheckin("c1", "g1", { date: "2026-12-05" })] });
    f.cmds.run("goal.log", { goalId: "g1", value: 90 });
    const [m] = f.engine.calls[0]!;
    expect([m!.op, m!.entity]).toEqual([Op.CREATE, EntityKind.GOAL_CHECKIN]);
    expect(m!.patch.case === "goalCheckin" && [m!.patch.value.date, m!.patch.value.value, m!.patch.value.goalId]).toEqual([TODAY, 90, "g1"]);
  });

  it("a goal that starts after today is logged on its start date", () => {
    const f = setup({ goals: [goal("g2", { startDate: "2099-01-01" })] });
    f.cmds.run("goal.log", { goalId: "g2", value: 5 });
    const m = f.engine.calls[0]![0]!;
    expect(m.patch.case === "goalCheckin" && m.patch.value.date).toBe("2099-01-01");
    f.cmds.run("goal.log", { goalId: "g2", value: 6 });
    expect(f.engine.calls[1]!.map((x) => x.op)).toEqual([Op.UPDATE]);
  });

  it("a non-finite value, a missing goal or a trashed goal does nothing", () => {
    const f = setup({ goals: [g, goal("gt", { deletedAt: at(5) })] });
    f.cmds.run("goal.log", { goalId: "g1", value: NaN });
    f.cmds.run("goal.log", { goalId: "g1", value: Infinity });
    f.cmds.run("goal.log", { goalId: "nope", value: 1 });
    f.cmds.run("goal.log", { goalId: "gt", value: 1 });
    expect(f.engine.calls).toEqual([]);
  });
});

describe("values keep at most 2 decimals (goals spec §5)", () => {
  const valueOf = (m: { patch: { case?: string; value?: unknown } }) => (m.patch.case === "goalCheckin" ? (m.patch.value as GoalCheckin).value : undefined);
  const goalOf = (m: { patch: { case?: string; value?: unknown } }) => (m.patch.value as Goal);

  it("goal.log stores 1.2345 as 1.23, and 1.005 as 1.01: half away from zero on the value as written, not on its binary double", () => {
    const f = setup({ goals: [goal("g1")] });
    f.cmds.run("goal.log", { goalId: "g1", value: 1.2345 });
    expect(valueOf(f.engine.calls[0]![0]!)).toBe(1.23);
    f.cmds.run("goal.log", { goalId: "g1", value: 1.005 });
    expect(valueOf(f.engine.calls[1]![0]!)).toBe(1.01);
    f.cmds.run("goal.log", { goalId: "g1", value: -1.005 });
    expect(valueOf(f.engine.calls[2]![0]!)).toBe(-1.01);
  });

  it("goal.editCheckin, goal.create and goal.edit round the values and the milestones", () => {
    const f = setup({ goals: [goal("g1")], checkins: [goalCheckin("c1", "g1", { date: "2026-12-05", value: 1 })] });
    f.cmds.run("goal.editCheckin", { id: "c1", value: 7.777 });
    expect(valueOf(f.engine.calls[0]![0]!)).toBe(7.78);
    f.cmds.run("goal.create", { fields: { ...FIELDS, startValue: 92.004, targetValue: 79.996, milestones: [88.123, 84.5] }, firstCheckin: { date: "2026-12-02", value: 90.555 } });
    const [g, c] = f.engine.calls[1]!;
    expect([goalOf(g!).startValue, goalOf(g!).targetValue, goalOf(g!).milestones]).toEqual([92, 80, [88.12, 84.5]]);
    expect(valueOf(c!)).toBe(90.56);
    f.cmds.run("goal.edit", { id: "g1", fields: { targetValue: 10.001, milestones: [3.333] } });
    const e = goalOf(f.engine.calls[2]![0]!);
    expect([e.targetValue, e.milestones]).toEqual([10, [3.33]]);
  });
});

describe("goal.editCheckin and goal.deleteCheckin", () => {
  const rows = [
    goalCheckin("c1", "g1", { date: "2026-12-05", value: 1, createdAt: at(10) }),
    goalCheckin("c2", "g1", { date: "2026-12-05", value: 2, createdAt: at(20) }),
    goalCheckin("c3", "g1", { date: "2026-12-06", value: 3, createdAt: at(30) }),
  ];

  it("editCheckin updates the read row of the date, even when given a hidden duplicate", () => {
    const f = setup({ goals: [goal("g1")], checkins: rows });
    f.cmds.run("goal.editCheckin", { id: "c1", value: 7 });
    expect(f.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([[Op.UPDATE, "c2"]]);
    f.cmds.run("goal.editCheckin", { id: "c3", value: NaN });
    expect(f.engine.calls).toHaveLength(1);
  });

  it("deleteCheckin purges every row of that goal and date, one undo step; undo re-creates only the row that was read", () => {
    // ids sort opposite to createdAt: c2 ("a2") is the later row, so it is the read one.
    const dup = [
      goalCheckin("z1", "g1", { date: "2026-12-05", value: 1, createdAt: at(10) }),
      goalCheckin("a2", "g1", { date: "2026-12-05", value: 2, createdAt: at(20) }),
      rows[2]!,
    ];
    const f = setup({ goals: [goal("g1")], checkins: dup });
    f.cmds.run("goal.deleteCheckin", { id: "z1" });
    expect(f.engine.calls[0]!.every((m) => m.op === Op.PURGE && m.entity === EntityKind.GOAL_CHECKIN)).toBe(true);
    expect(f.engine.calls[0]!.map((m) => m.id).sort()).toEqual(["a2", "z1"]);
    f.cmds.undo();
    expect(f.engine.calls[1]!.map((m) => [m.op, m.id])).toEqual([[Op.CREATE, "a2"]]);
    expect(f.engine.calls[1]![0]!.patch.case === "goalCheckin" && f.engine.calls[1]![0]!.patch.value.value).toBe(2);
    expect([...f.engine.checkins.keys()].sort()).toEqual(["a2", "c3"]);
    f.cmds.redo();
    expect([...f.engine.checkins.keys()]).toEqual(["c3"]);
  });
});

describe("goal.delete, goal.pin, goal.reorder, goal.edit", () => {
  it("goal.delete returns only the DELETE and touches no UI port", () => {
    const f = setup({ goals: [goal("g1")] });
    f.ui.openGoal("g1");
    f.cmds.run("goal.delete", { id: "g1" });
    expect(f.engine.calls[0]!.map((m) => [m.op, m.entity, m.id])).toEqual([[Op.DELETE, EntityKind.GOAL, "g1"]]);
    expect(f.ui.closeGoal).not.toHaveBeenCalled();
    expect(f.ui.navigate).not.toHaveBeenCalled();
  });

  describe("the top bar's goals (ADR 0090)", () => {
    const pins = (f: ReturnType<typeof setup>) => f.engine.settings.get("s1")!.pinnedGoalIds;
    const four = () => [goal("a", { title: "A" }), goal("b", { title: "B" }), goal("c", { title: "C" }), goal("d", { title: "D" }), goal("gt", { deletedAt: at(5) })];
    const pinned = (...ids: string[]) => setup({ goals: four(), settings: [settings("s1", "u1", { pinnedGoalId: ids[0] ?? "", pinnedGoalIds: ids })] });

    it("goal.pin adds the goal last, a preference: no undo step; a trashed goal cannot be pinned", () => {
      const f = pinned();
      f.cmds.run("goal.pin", { id: "a" });
      f.cmds.run("goal.pin", { id: "b" });
      expect(pins(f)).toEqual(["a", "b"]);
      expect(f.engine.settings.get("s1")!.pinnedGoalId).toBe("a");
      expect(f.cmds.canUndo).toBe(false);
      expect(f.cmds.run("goal.pin", { id: "gt" })).toBe("unavailable");
      expect(f.cmds.run("goal.pin", { id: "a" })).toBe("unavailable");
      expect(f.engine.calls).toHaveLength(2);
    });

    it("`at` puts a goal between the others, a new one or one already there; its own place is nothing", () => {
      const f = pinned("a", "b");
      f.cmds.run("goal.pin", { id: "c", at: 1 });
      expect(pins(f)).toEqual(["a", "c", "b"]);
      f.cmds.run("goal.pin", { id: "a", at: 2 });
      expect(pins(f)).toEqual(["c", "b", "a"]);
      expect(f.cmds.run("goal.pin", { id: "b", at: 1 })).toBe("unavailable");
    });

    it("a fourth goal is refused with a notice; moving one of the three is not", () => {
      const f = pinned("a", "b", "c");
      f.cmds.run("goal.pin", { id: "d" });
      expect(pins(f)).toEqual(["a", "b", "c"]);
      expect(f.ui.notify).toHaveBeenCalledExactlyOnceWith({ message: "The top bar holds 3 goals. Unpin one first." });
      f.cmds.run("goal.pin", { id: "c", at: 0 });
      expect(pins(f)).toEqual(["c", "a", "b"]);
    });

    it("a trashed goal among the pinned takes no place and goes with the next change", () => {
      const f = pinned("a", "gt", "b");
      f.cmds.run("goal.pin", { id: "c" });
      expect(pins(f)).toEqual(["a", "b", "c"]);
    });

    it("goal.unpin takes out one goal and is offered for the pinned ones alone", () => {
      const f = pinned("a", "b");
      expect(f.cmds.variants("goal.unpin")).toEqual([{ id: "a" }, { id: "b" }]);
      expect(f.cmds.title("goal.unpin", { id: "a" })).toBe("Unpin goal: A");
      f.cmds.run("goal.unpin", { id: "a" });
      expect(pins(f)).toEqual(["b"]);
      expect(f.cmds.run("goal.unpin", { id: "a" })).toBe("unavailable");
      expect(f.cmds.canUndo).toBe(false);
    });
  });

  it("goal.reorder and goal.edit are one UPDATE each", () => {
    const f = setup({ goals: [goal("g1")] });
    f.cmds.run("goal.reorder", { id: "g1", sortKey: "b" });
    f.cmds.run("goal.edit", { id: "g1", fields: { title: "Run", unit: "km" } });
    expect(f.engine.calls.map((c) => c[0]!.mask?.paths)).toEqual([["sort_key"], ["title", "unit"]]);
    f.cmds.run("goal.edit", { id: "g1", fields: {} });
    expect(f.engine.calls).toHaveLength(2);
  });
});

describe("goal.reorder with a rebalance", () => {
  it("the moved goal and the renumbered neighbours are one data result: one undo step restores every key", () => {
    const f = setup({ goals: [goal("a", { sortKey: "m" }), goal("b", { sortKey: "m" }), goal("c", { sortKey: "m" })] });
    f.cmds.run("goal.reorder", { id: "c", sortKey: "k", changed: [{ id: "a", sortKey: "j" }, { id: "b", sortKey: "l" }] });
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]!.map((m) => m.id).sort()).toEqual(["a", "b", "c"]);
    expect([...f.engine.goals.values()].map((g) => g.sortKey).sort()).toEqual(["j", "k", "l"]);
    f.cmds.undo();
    expect([...f.engine.goals.values()].map((g) => g.sortKey)).toEqual(["m", "m", "m"]);
  });
});

describe("the goal page effects", () => {
  it("goal.new and goal.editDialog open the dialog", () => {
    const f = setup({ goals: [goal("g1")] });
    f.cmds.run("goal.new");
    expect(f.ui.goalDialog).toHaveBeenLastCalledWith({});
    f.cmds.run("goal.editDialog", { id: "g1" });
    expect(f.ui.goalDialog).toHaveBeenLastCalledWith({ id: "g1" });
  });

  it("⌘K's Edit goal and Delete goal act on the open page's goal and name it; a row's menu names neither", () => {
    const f = setup({ goals: [goal("g1", { title: "Weight" })] });
    // The palette calls an argful command without variants with no arguments.
    const p = f.cmds as unknown as { available(id: string, a?: unknown): boolean; title(id: string, a?: unknown): string; run(id: string, a?: unknown): unknown };
    // No page open: nothing to act on, so the palette offers neither.
    expect(p.available("goal.editDialog")).toBe(false);
    expect(p.available("goal.delete")).toBe(false);
    f.ui.openGoal("g1");
    expect(p.available("goal.editDialog")).toBe(true);
    expect(p.title("goal.editDialog")).toBe("Edit goal: Weight…");
    expect(p.title("goal.delete")).toBe("Delete goal: Weight");
    expect(p.title("goal.editDialog", { id: "g1" })).toBe("Edit goal…");
    expect(p.title("goal.delete", { id: "g1" })).toBe("Delete goal");
    p.run("goal.editDialog");
    expect(f.ui.goalDialog).toHaveBeenLastCalledWith({ id: "g1" });
    p.run("goal.delete");
    expect(f.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([[Op.DELETE, "g1"]]);
  });

  it("goal.open opens a live goal; its variants list live goals only, titled", () => {
    const f = setup({ goals: [goal("g1", { title: "Weight", sortKey: "a" }), goal("g2", { title: "Run", sortKey: "b" }), goal("gt", { deletedAt: at(5) })] });
    expect(f.cmds.variants("goal.open")).toEqual([{ id: "g1" }, { id: "g2" }]);
    expect(f.cmds.title("goal.open", { id: "g2" })).toBe("Open goal: Run");
    f.cmds.run("goal.open", { id: "g1" });
    expect(f.ui.openGoal).toHaveBeenCalledWith("g1");
    expect(f.cmds.run("goal.open", { id: "gt" })).toBe("unavailable");
  });

  it("goal.close is available only while a page is open", () => {
    const f = setup({ goals: [goal("g1")] });
    expect(f.cmds.run("goal.close")).toBe("unavailable");
    f.ui.openGoal("g1");
    f.cmds.run("goal.close");
    expect(f.ui.closeGoal).toHaveBeenCalled();
  });

  it("goal.startLog is bound to l only while a page is open, so l falls through otherwise", () => {
    const f = setup({ goals: [goal("g1")] });
    const key = () => f.cmds.handleKey({ key: "l", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, preventDefault() {} } as never);
    expect(key()).toBe(false);
    expect(f.ui.logProgress).not.toHaveBeenCalled();
    f.ui.openGoal("g1");
    expect(key()).toBe(true);
    expect(f.ui.logProgress).toHaveBeenCalledWith("g1");
  });

  it("calendar.view, calendar.today and nav.calendar close an open goal page", () => {
    const f = setup({ goals: [goal("g1")] });
    f.ui.openGoal("g1");
    f.cmds.run("calendar.view", { view: "day" });
    expect(f.ui.closeGoal).toHaveBeenCalledTimes(1);
    expect(f.cal.view).toBe("day");
    f.ui.openGoal("g1");
    f.cmds.run("calendar.today");
    expect(f.ui.closeGoal).toHaveBeenCalledTimes(2);
    f.ui.openGoal("g1");
    f.cmds.run("nav.calendar");
    expect(f.ui.closeGoal).toHaveBeenCalledTimes(3);
  });

  it("the commands that move the view close the page first, then act (R12)", () => {
    const f = setup({ goals: [goal("g1")], tasks: [task("t1")] });
    const run = f.cmds.run as (id: string, args?: unknown) => unknown;
    const runs: [string, unknown?][] = [
      ["calendar.prev"],
      ["calendar.next"],
      ["calendar.setDays", { n: 5 }],
      ["calendar.goToDate", { day: 20_000 }],
      ["calendar.newTask"],
      ["task.reveal", { id: "t1" }],
    ];
    for (const [id, args] of runs) {
      f.ui.openGoal("g1");
      f.ui.closeGoal.mockClear();
      expect(run(id, args), id).not.toBe("unavailable");
      expect(f.ui.closeGoal, id).toHaveBeenCalledTimes(1);
    }
  });

  it("zoom and the all-day lane are unavailable while a page is open (R12)", () => {
    const f = setup({ goals: [goal("g1")] });
    f.ui.openGoal("g1");
    for (const id of ["calendar.zoomIn", "calendar.zoomOut", "calendar.zoomReset", "calendar.toggleHeader"] as const) expect(f.cmds.run(id), id).toBe("unavailable");
    expect(f.cmds.run("calendar.setHeaderLanes", { n: 3 })).toBe("unavailable");
    f.ui.closeGoal();
    expect(f.cmds.run("calendar.zoomIn")).not.toBe("unavailable");
  });

  it("they do not close anything when no page is open", () => {
    const f = setup();
    f.cmds.run("calendar.view", { view: "day" });
    f.cmds.run("nav.calendar");
    expect(f.ui.closeGoal).not.toHaveBeenCalled();
  });
});

describe("task.create with a goal", () => {
  it("links the new task to a live goal in the same CREATE (a step, goals spec §6.2); undo removes it", () => {
    const f = setup({ goals: [goal("g1")] });
    expect(f.cmds.run("task.create", { title: "Film it", listId: "inbox", goalId: "g1" })).toBe("ran");
    const [m] = f.engine.calls[0]!;
    expect(m!.mask!.paths).toContain("goal_id");
    expect(f.engine.tasks.get(m!.id)).toMatchObject({ listId: "inbox", title: "Film it", goalId: "g1" });
    f.cmds.undo();
    expect(f.engine.tasks.has(m!.id)).toBe(false);
  });

  it("is unavailable for a trashed or missing goal; without one the CREATE masks no goal", () => {
    const f = setup({ goals: [goal("gt", { deletedAt: at(5) })] });
    expect(f.cmds.available("task.create", { title: "x", goalId: "gt" })).toBe(false);
    expect(f.cmds.available("task.create", { title: "x", goalId: "nope" })).toBe(false);
    f.cmds.run("task.create", { title: "x" });
    expect(f.engine.calls[0]![0]!.mask!.paths).not.toContain("goal_id");
  });
});

describe("task.setGoal", () => {
  it("over three tasks is one undo step; tasks already linked are skipped", () => {
    const f = setup({ goals: [goal("g1")], tasks: [task("a"), task("b"), task("c", { goalId: "g1" }), task("d")] });
    f.cmds.run("task.setGoal", { taskIds: ["a", "b", "c", "d"], goalId: "g1" });
    expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["a", "b", "d"]);
    f.cmds.undo();
    expect(f.engine.calls[1]!.map((m) => m.id).sort()).toEqual(["a", "b", "d"]);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("unlinks with an empty goal id; a trashed goal is refused", () => {
    const f = setup({ goals: [goal("g1"), goal("gt", { deletedAt: at(5) })], tasks: [task("a", { goalId: "g1" })] });
    expect(f.cmds.run("task.setGoal", { taskIds: ["a"], goalId: "gt" })).toBe("unavailable");
    f.cmds.run("task.setGoal", { taskIds: ["a"], goalId: "" });
    expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["a"]);
  });

  it("a step ordered in its goal moves to another without its key; undo brings both back", () => {
    const f = setup({ goals: [goal("g1"), goal("g2")], tasks: [task("a", { goalId: "g1", goalSortKey: "a3" })] });
    f.cmds.run("task.setGoal", { taskIds: ["a"], goalId: "g2" });
    expect(f.engine.tasks.get("a")).toMatchObject({ goalId: "g2", goalSortKey: "" });
    f.cmds.undo();
    expect(f.engine.tasks.get("a")).toMatchObject({ goalId: "g1", goalSortKey: "a3" });
  });
});

describe("task.orderStep (ADR 0069)", () => {
  const day = (d: string) => ({ scheduleKind: ScheduleKind.ALL_DAY, startDate: d, endDate: d });
  const steps = () => [
    task("a", { goalId: "g1", ...day("2026-12-15") }),
    task("b", { goalId: "g1", ...day("2026-12-16") }),
    task("c", { goalId: "g1" }),
    task("done", { goalId: "g1", status: TaskStatus.DONE }),
    task("other", { goalId: "g2" }),
  ];
  const order = (f: ReturnType<typeof setup>) =>
    [...f.engine.tasks.values()]
      .filter((t) => t.goalId === "g1" && t.status !== TaskStatus.DONE)
      .sort((x, y) => (x.goalSortKey === "" ? 1 : 0) - (y.goalSortKey === "" ? 1 : 0) || (x.goalSortKey < y.goalSortKey ? -1 : x.goalSortKey > y.goalSortKey ? 1 : 0))
      .map((t) => t.id);

  it("a first reorder keys the steps above the drop and the moved one: one undo step", () => {
    const f = setup({ goals: [goal("g1"), goal("g2")], tasks: steps() });
    expect(f.cmds.run("task.orderStep", { id: "c", goalId: "g1", after: "a" })).toBe("ran");
    expect(f.engine.calls[0]!.map((m) => [m.id, m.mask!.paths])).toEqual([
      ["a", ["goal_sort_key"]],
      ["c", ["goal_sort_key"]],
    ]);
    expect(order(f).slice(0, 2)).toEqual(["a", "c"]);
    f.cmds.undo();
    expect(f.engine.tasks.get("a")!.goalSortKey).toBe("");
    expect(f.engine.tasks.get("c")!.goalSortKey).toBe("");
    expect(f.cmds.canUndo).toBe(false);
  });

  it("to the top it writes the moved step's key alone", () => {
    const f = setup({ goals: [goal("g1"), goal("g2")], tasks: steps() });
    f.cmds.run("task.orderStep", { id: "b", goalId: "g1", after: null });
    expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["b"]);
    expect(order(f)[0]).toBe("b");
  });

  it("is unavailable for a done step, another goal's step, a place it holds already, or after itself or a done step", () => {
    const f = setup({ goals: [goal("g1"), goal("g2")], tasks: steps() });
    expect(f.cmds.available("task.orderStep", { id: "done", goalId: "g1", after: null })).toBe(false);
    expect(f.cmds.available("task.orderStep", { id: "other", goalId: "g1", after: null })).toBe(false);
    expect(f.cmds.available("task.orderStep", { id: "a", goalId: "g1", after: "a" })).toBe(false);
    expect(f.cmds.available("task.orderStep", { id: "a", goalId: "g1", after: "done" })).toBe(false);
    expect(f.cmds.run("task.orderStep", { id: "a", goalId: "g1", after: null })).toBe("unavailable"); // first already
    expect(f.engine.calls).toHaveLength(0);
  });
});

describe("list.setGoal (ADR 0076: a list's goal is the default goal of its tasks)", () => {
  const T = TaskStatus.TODO;
  const lists = [
    list("launch", { kind: ListKind.CUSTOM, name: "Launch", sortKey: "b" }),
    list("posts", { kind: ListKind.CUSTOM, name: "Posts", sortKey: "a", parentId: "launch" }),
    list("own", { kind: ListKind.CUSTOM, name: "Own", sortKey: "b", parentId: "launch", goalId: "g2" }),
  ];
  const tasks = [
    task("a", { listId: "launch", sortKey: "a", status: T }),
    task("b", { listId: "launch", sortKey: "b", status: TaskStatus.BACKLOG }),
    task("done", { listId: "launch", sortKey: "c", status: TaskStatus.DONE }),
    task("note", { listId: "launch", sortKey: "d", status: TaskStatus.NOTE }),
    task("linked", { listId: "launch", sortKey: "e", status: T, goalId: "g2" }),
    task("p", { listId: "posts", sortKey: "a", status: T }),
    task("o", { listId: "own", sortKey: "a", status: T }),
    task("gone", { listId: "launch", sortKey: "f", status: T, deletedAt: at(5) }),
  ];
  const on = () => setup({ goals: [goal("g1", { title: "todopia" }), goal("g2", { title: "Other" })], lists, tasks });
  const ASK = {
    title: "Link 3 open tasks of “Launch” to “todopia”?",
    body: "New tasks in “Launch” become its steps either way.",
    choices: [
      { value: "link", label: "Link tasks" },
      { value: "new", label: "Only new tasks" },
    ],
  };
  const run = async (f: ReturnType<typeof setup>, answer: string | undefined, goalId = "g1") => {
    f.ui.answer = answer;
    const r = f.cmds.run("list.setGoal", { id: "launch", goalId });
    return typeof r === "object" ? await r : r;
  };
  const goalOf = (f: ReturnType<typeof setup>, id: string) => f.engine.tasks.get(id)!.goalId;

  it("asks about the open tasks without a goal, the inheriting sublist's included; Link tasks is one undo step", async () => {
    const f = on();
    expect(await run(f, "link")).toEqual({ ok: true });
    expect(f.ui.ask).toHaveBeenCalledWith(ASK);
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.lists.get("launch")!.goalId).toBe("g1");
    expect(["a", "b", "p"].map((id) => goalOf(f, id))).toEqual(["g1", "g1", "g1"]);
    expect(["done", "note", "linked", "o", "gone"].map((id) => goalOf(f, id))).toEqual(["", "", "g2", "", ""]);
    f.cmds.undo();
    expect(f.engine.lists.get("launch")!.goalId).toBe("");
    expect(["a", "b", "p"].map((id) => goalOf(f, id))).toEqual(["", "", ""]);
  });

  it("Only new tasks sets the list's goal alone; Cancel changes nothing", async () => {
    const f = on();
    expect(await run(f, "new")).toEqual({ ok: true });
    expect(f.engine.calls[0]!.map((m) => m.entity)).toEqual([EntityKind.LIST]);
    expect(goalOf(f, "a")).toBe("");
    const c = on();
    expect(await run(c, undefined)).toEqual({ ok: false, error: "cancelled" });
    expect(c.engine.calls).toHaveLength(0);
  });

  it("asks nothing with no open task to link, nor when clearing or changing a goal no open task has", async () => {
    const f = setup({ goals: [goal("g1", { title: "todopia" }), goal("g2")], lists: [list("l", { kind: ListKind.CUSTOM, name: "L", sortKey: "b" })] });
    expect(f.cmds.run("list.setGoal", { id: "l", goalId: "g1" })).toBe("ran");
    expect(f.ui.ask).not.toHaveBeenCalled();
    const c = on();
    c.engine.lists.set("launch", { ...c.engine.lists.get("launch")!, goalId: "g1" });
    expect(c.cmds.run("list.setGoal", { id: "launch", goalId: "" })).toBe("ran");
    expect(c.engine.lists.get("launch")!.goalId).toBe("");
    expect(c.ui.ask).not.toHaveBeenCalled();
    const g = on();
    g.engine.lists.set("launch", { ...g.engine.lists.get("launch")!, goalId: "g1" });
    expect(g.cmds.run("list.setGoal", { id: "launch", goalId: "g2" })).toBe("ran");
    expect(g.ui.ask).not.toHaveBeenCalled();
    expect(g.engine.lists.get("launch")!.goalId).toBe("g2");
  });

  // Launch has todopia; its open tasks a, b and the sublist's p are steps of it, a done one too; "linked" is Other's.
  const linked = () => {
    const f = on();
    f.engine.lists.set("launch", { ...f.engine.lists.get("launch")!, goalId: "g1" });
    for (const id of ["a", "b", "p", "done"]) f.engine.tasks.set(id, { ...f.engine.tasks.get(id)!, goalId: "g1" });
    return f;
  };

  it("None asks to unlink its open steps (the inheriting sublist's too); Unlink tasks is one undo step; done ones stay steps", async () => {
    const f = linked();
    expect(await run(f, "link", "")).toEqual({ ok: true });
    expect(f.ui.ask).toHaveBeenCalledWith({
      title: "Unlink 3 open tasks of “Launch” from “todopia”?",
      body: "Done tasks stay its steps.",
      choices: [
        { value: "link", label: "Unlink tasks" },
        { value: "new", label: "Keep links" },
      ],
    });
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.lists.get("launch")!.goalId).toBe("");
    expect(["a", "b", "p", "done", "linked"].map((id) => goalOf(f, id))).toEqual(["", "", "", "g1", "g2"]);
    f.cmds.undo();
    expect(f.engine.lists.get("launch")!.goalId).toBe("g1");
    expect(["a", "b", "p"].map((id) => goalOf(f, id))).toEqual(["g1", "g1", "g1"]);
  });

  it("Keep links clears the list's goal alone", async () => {
    const f = linked();
    expect(await run(f, "new", "")).toEqual({ ok: true });
    expect(f.engine.calls[0]!.map((m) => m.entity)).toEqual([EntityKind.LIST]);
    expect(["a", "b", "p"].map((id) => goalOf(f, id))).toEqual(["g1", "g1", "g1"]);
  });

  it("another goal asks to move its open steps; Move tasks is one undo step; Only new tasks moves none", async () => {
    const f = linked();
    expect(await run(f, "link", "g2")).toEqual({ ok: true });
    expect(f.ui.ask).toHaveBeenCalledWith({
      title: "Move 3 open tasks of “Launch” from “todopia” to “Other”?",
      body: "Done tasks stay steps of “todopia”.",
      choices: [
        { value: "link", label: "Move tasks" },
        { value: "new", label: "Only new tasks" },
      ],
    });
    expect(f.engine.lists.get("launch")!.goalId).toBe("g2");
    expect(["a", "b", "p", "done"].map((id) => goalOf(f, id))).toEqual(["g2", "g2", "g2", "g1"]);
    f.cmds.undo();
    expect(["a", "b", "p"].map((id) => goalOf(f, id))).toEqual(["g1", "g1", "g1"]);
    const n = linked();
    expect(await run(n, "new", "g2")).toEqual({ ok: true });
    expect(n.engine.lists.get("launch")!.goalId).toBe("g2");
    expect(["a", "b", "p"].map((id) => goalOf(n, id))).toEqual(["g1", "g1", "g1"]);
  });

  it("the list's own goal is a run that writes nothing (the menu's checked row); a trashed goal and a missing list are unavailable; ⌘K names the goal", () => {
    const f = setup({ goals: [goal("g1", { title: "todopia" }), goal("old", { deletedAt: at(5) })], lists: [list("l", { kind: ListKind.CUSTOM, name: "L", sortKey: "b", goalId: "g1" })] });
    expect(f.cmds.available("list.setGoal", { id: "l", goalId: "g1" })).toBe(true);
    f.cmds.run("list.setGoal", { id: "l", goalId: "g1" });
    expect(f.engine.calls).toHaveLength(0);
    expect(f.ui.ask).not.toHaveBeenCalled();
    expect(f.cmds.available("list.setGoal", { id: "l", goalId: "old" })).toBe(false);
    expect(f.cmds.available("list.setGoal", { id: "nope", goalId: "g1" })).toBe(false);
    expect(f.cmds.title("list.setGoal", { id: "l", goalId: "g1" })).toBe("Set list goal: todopia");
    expect(f.cmds.title("list.setGoal", { id: "l", goalId: "" })).toBe("Clear list goal");
    f.ui.selectLists(["l"]);
    expect(f.cmds.variants("list.setGoal")).toEqual([{ id: "l", goalId: "" }]);
  });
});

describe("goal.press (ADR 0100)", () => {
  const g = goal("g1", { startValue: 0, targetValue: 100, milestones: [] });
  const value = (f: ReturnType<typeof setup>) => f.engine.checkinsOf("g1").map((c) => [c.date, c.value]);

  it("presses in a row are one check-in of today and one undo step, a fresh day's first one too", () => {
    const f = setup({ goals: [g], checkins: [goalCheckin("c1", "g1", { date: "2026-12-05", value: 38, createdAt: at(10) })] });
    for (const by of [1, 1, 1, -1] as const) f.cmds.run("goal.press", { goalId: "g1", by });
    expect(value(f)).toEqual(expect.arrayContaining([["2026-12-05", 38], [TODAY, 40]]));
    expect(f.engine.checkinsOf("g1")).toHaveLength(2);
    f.cmds.undo();
    expect(value(f)).toEqual([["2026-12-05", 38]]);
    f.cmds.redo();
    expect(value(f)).toEqual(expect.arrayContaining([[TODAY, 40]]));
  });

  it("after midnight a press is a check-in and a step of its own", () => {
    let now = NOW;
    const f = setup({ goals: [g], now: () => now });
    f.cmds.run("goal.press", { goalId: "g1", by: 1 });
    now = new Date(NOW.getTime() + 86_400_000);
    f.cmds.run("goal.press", { goalId: "g1", by: 1 });
    expect(value(f).map(([, v]) => v).sort()).toEqual([1, 2]);
    f.cmds.undo();
    expect(value(f)).toEqual([[TODAY, 1]]);
  });

  it("does nothing at the target, and neither press nor log reach a goal by its steps", () => {
    const f = setup({ goals: [goal("g1", { startValue: 0, targetValue: 1, milestones: [] }), goal("s", { measure: GoalMeasure.STEPS })], checkins: [goalCheckin("c", "g1", { date: TODAY, value: 1 })] });
    f.cmds.run("goal.press", { goalId: "g1", by: 1 });
    f.cmds.run("goal.press", { goalId: "s", by: 1 });
    f.cmds.run("goal.log", { goalId: "s", value: 3 });
    expect(f.engine.calls).toEqual([]);
  });
});
