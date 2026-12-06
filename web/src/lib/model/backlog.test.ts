import { describe, expect, it } from "vitest";
import { EntityKind, Op, RepeatMode, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { fromBacklog, intoBacklog, isScheduled, openStatusUnder, toBacklog } from "./backlog";
import { REPEAT_PATHS, SCHEDULE_PATHS } from "./schedule";
import { fakeEngine } from "../../../test/commands-fixtures";
import { reminders, repeating, task, ts } from "../../../test/sync-fixtures";
import { rebase } from "../sync";

const todo = (id: string, over: Parameters<typeof task>[1] = {}) => task(id, { status: TaskStatus.TODO, scheduleKind: ScheduleKind.NONE, ...over });
const backlog = (id: string, over: Parameters<typeof task>[1] = {}) => task(id, { status: TaskStatus.BACKLOG, scheduleKind: ScheduleKind.NONE, ...over });
const done = (id: string, over: Parameters<typeof task>[1] = {}) => task(id, { status: TaskStatus.DONE, completedAt: ts(1), ...over });
const allDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
const timed = { scheduleKind: ScheduleKind.TIMED, startAt: ts(1_800_000_000_000), endAt: ts(1_800_003_600_000), tz: "Europe/Berlin" };

/** [id, status, paths] of each UPDATE. */
const summary = (ms: Mutation[]) =>
  ms.map((m) => {
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.TASK);
    expect(m.clientMutId).toBe("");
    const v = m.patch.value as { status: TaskStatus };
    return [m.id, v.status, [...(m.mask?.paths ?? [])]];
  });

describe("toBacklog", () => {
  const e = fakeEngine({
    tasks: [
      todo("p", allDay),
      todo("a", { parentTaskId: "p", sortKey: "a", ...timed }),
      todo("a1", { parentTaskId: "a", sortKey: "a" }),
      done("b", { parentTaskId: "p", sortKey: "b", ...allDay }),
      todo("b1", { parentTaskId: "b", sortKey: "a" }),
      backlog("c", { parentTaskId: "p", sortKey: "c" }),
      todo("c1", { parentTaskId: "c", sortKey: "a" }),
      todo("d", { parentTaskId: "p", sortKey: "d", deletedAt: ts(1) }),
      todo("d1", { parentTaskId: "d", sortKey: "a" }),
      todo("other"),
    ],
  });

  it("moves the task and its live not-done, not-backlog descendants in, parents first, clearing schedules only where set", () => {
    const status = ["status"];
    const cleared = ["status", ...SCHEDULE_PATHS];
    expect(summary(toBacklog(e, e.tasks.get("p")!))).toEqual([
      ["p", TaskStatus.BACKLOG, cleared],
      ["a", TaskStatus.BACKLOG, cleared],
      ["a1", TaskStatus.BACKLOG, status],
      ["b1", TaskStatus.BACKLOG, status], // under a done child: still a descendant (A9)
      ["c1", TaskStatus.BACKLOG, status], // under a backlog child (the tolerated state)
    ]);
  });

  it("writes the cleared schedule: kind none, every schedule field empty", () => {
    const m = toBacklog(e, e.tasks.get("a")!)[0]!;
    expect(m.patch.value).toMatchObject({ status: TaskStatus.BACKLOG, scheduleKind: ScheduleKind.NONE, startDate: "", endDate: "", tz: "" });
    expect((m.patch.value as { startAt?: unknown }).startAt).toBeUndefined();
    expect((m.patch.value as { endAt?: unknown }).endAt).toBeUndefined();
  });

  it("is empty for a done or trashed task; an already backlog task gives only its descendants", () => {
    expect(toBacklog(e, e.tasks.get("b")!)).toEqual([]);
    expect(toBacklog(e, e.tasks.get("d")!)).toEqual([]);
    expect(summary(toBacklog(e, e.tasks.get("c")!))).toEqual([["c1", TaskStatus.BACKLOG, ["status"]]]);
    expect(summary(toBacklog(e, e.tasks.get("other")!))).toEqual([["other", TaskStatus.BACKLOG, ["status"]]]);
  });

  it("survives a cycle in the parent links", () => {
    const c = fakeEngine({ tasks: [todo("x", { parentTaskId: "y" }), todo("y", { parentTaskId: "x" })] });
    expect(summary(toBacklog(c, c.tasks.get("x")!)).map((r) => r[0])).toEqual(["x", "y"]);
  });

  it("skips a note subtask (it stays a note and travels with the subtree); the note's own open subtasks go in (notes spec §5.4)", () => {
    const n = fakeEngine({
      tasks: [
        todo("p"),
        task("note", { parentTaskId: "p", sortKey: "a", status: TaskStatus.NOTE }),
        todo("u", { parentTaskId: "note", sortKey: "a" }),
        todo("t", { parentTaskId: "p", sortKey: "b" }),
      ],
    });
    expect(summary(toBacklog(n, n.tasks.get("p")!))).toEqual([
      ["p", TaskStatus.BACKLOG, ["status"]],
      ["u", TaskStatus.BACKLOG, ["status"]],
      ["t", TaskStatus.BACKLOG, ["status"]],
    ]);
  });
});

describe("toBacklog: won't do (Won't do 2026-11-22)", () => {
  const wont = (id: string, over: Parameters<typeof task>[1] = {}) => task(id, { status: TaskStatus.WONT_DO, completedAt: ts(1), ...over });

  it("a won't-do task goes nowhere; a won't-do child of a parent that goes in stays won't do", () => {
    const e = fakeEngine({ tasks: [wont("w"), todo("p"), wont("c", { parentTaskId: "p", sortKey: "a" }), todo("c1", { parentTaskId: "c", sortKey: "a" })] });
    expect(toBacklog(e, e.tasks.get("w")!)).toEqual([]);
    expect(summary(toBacklog(e, e.tasks.get("p")!))).toEqual([
      ["p", TaskStatus.BACKLOG, ["status"]],
      ["c1", TaskStatus.BACKLOG, ["status"]],
    ]);
  });
});

describe("fromBacklog", () => {
  const e = fakeEngine({
    tasks: [
      backlog("p"),
      backlog("a", { parentTaskId: "p", sortKey: "a" }),
      todo("b", { parentTaskId: "p", sortKey: "b" }),
      backlog("b1", { parentTaskId: "b", sortKey: "a" }),
      done("c", { parentTaskId: "p", sortKey: "c" }),
      backlog("d", { parentTaskId: "p", sortKey: "d", deletedAt: ts(1) }),
      backlog("d1", { parentTaskId: "d", sortKey: "a" }),
    ],
  });

  it("turns the task and its backlog descendants to-do, parents first, status only", () => {
    expect(summary(fromBacklog(e, e.tasks.get("p")!))).toEqual([
      ["p", TaskStatus.TODO, ["status"]],
      ["a", TaskStatus.TODO, ["status"]],
      ["b1", TaskStatus.TODO, ["status"]],
    ]);
  });

  it("leaves the task itself out with includeSelf: false (a date already changes its status)", () => {
    expect(summary(fromBacklog(e, e.tasks.get("p")!, { includeSelf: false })).map((r) => r[0])).toEqual(["a", "b1"]);
  });

  it("is empty for a trashed task; a to-do task gives only its backlog descendants", () => {
    expect(fromBacklog(e, e.tasks.get("d")!)).toEqual([]);
    expect(summary(fromBacklog(e, e.tasks.get("b")!)).map((r) => r[0])).toEqual(["b1"]);
  });
});

describe("intoBacklog", () => {
  it("is status alone for an unscheduled task (any status), status plus the cleared schedule for a scheduled one", () => {
    expect([...intoBacklog(done("u")).mask!.paths]).toEqual(["status"]);
    const m = intoBacklog(todo("s", allDay));
    expect([...m.mask!.paths]).toEqual(["status", ...SCHEDULE_PATHS]);
    expect(m.patch.value).toMatchObject({ status: TaskStatus.BACKLOG, scheduleKind: ScheduleKind.NONE, startDate: "" });
    expect([isScheduled(todo("a", allDay)), isScheduled(todo("b", timed)), isScheduled(todo("c"))]).toEqual([true, true, false]);
  });
});

describe("intoBacklog of a repeating task (M5b A26)", () => {
  it("clears the repeat with the schedule, so undo brings both back", () => {
    const r = repeating("r", "FREQ=DAILY", "2026-11-16", { exdates: ["2026-11-18"] });
    const m = intoBacklog(r);
    expect([...m.mask!.paths]).toEqual(["status", ...SCHEDULE_PATHS, ...REPEAT_PATHS]);
    expect(rebase(r, [m])).toMatchObject({ status: TaskStatus.BACKLOG, scheduleKind: ScheduleKind.NONE, rrule: "", exdates: [], repeatMode: RepeatMode.DUE });
    expect(summary(toBacklog(fakeEngine({ tasks: [r] }), r))).toEqual([["r", TaskStatus.BACKLOG, ["status", ...SCHEDULE_PATHS, ...REPEAT_PATHS]]]);
  });
});

describe("openStatusUnder", () => {
  it("is backlog under a backlog parent, else to-do", () => {
    expect(openStatusUnder(backlog("p"))).toBe(TaskStatus.BACKLOG);
    expect(openStatusUnder(todo("p"))).toBe(TaskStatus.TODO);
    expect(openStatusUnder(done("p"))).toBe(TaskStatus.TODO);
    expect(openStatusUnder(undefined)).toBe(TaskStatus.TODO);
  });
});

describe("intoBacklog of a task with reminders (M5c O2)", () => {
  it("clears them with the schedule, so undo brings them back", () => {
    const t = todo("s", { ...allDay, reminders: reminders("d1m540") });
    const m = intoBacklog(t);
    expect([...m.mask!.paths]).toEqual(["status", ...SCHEDULE_PATHS, "reminders"]);
    expect(rebase(t, [m])).toMatchObject({ status: TaskStatus.BACKLOG, scheduleKind: ScheduleKind.NONE, reminders: [] });
    const r = repeating("r", "FREQ=DAILY", "2026-11-16", { reminders: reminders("d0m540") });
    expect([...intoBacklog(r).mask!.paths]).toEqual(["status", ...SCHEDULE_PATHS, ...REPEAT_PATHS, "reminders"]);
  });

  it("a task without reminders masks none", () => {
    expect([...intoBacklog(todo("s", timed)).mask!.paths]).not.toContain("reminders");
  });
});
