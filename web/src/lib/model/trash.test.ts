import { describe, expect, it } from "vitest";
import { EntityKind, Op, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { goal, goalCheckin, list, tag, task, ts } from "../../../test/sync-fixtures";
import { SCHEDULE_PATHS } from "./schedule";
import { batchInfo, hasNested, purgeBatch, restoreStep, rootName, topRoots } from "./trash";

// M5a spec §4.3, A19-A23: the trash's batches as the commands see them.

const gone = (at: number, batch: string) => ({ deletedAt: ts(at), trashBatchId: batch });
const T = TaskStatus.TODO;
const DONE = TaskStatus.DONE;

/**
 * - batch "bl": list Work (top level) with sublist Sub, tasks w1 (Work), w2 (Sub), w1a (subtask of w1);
 * - batch "bt": the task "old" in Sub, deleted before Work (nested in "bl");
 * - batch "bs": subtask s1 (with its subtask s1a) of the live task p;
 * - batch "bg": tag urgent;
 * - batch "bx": a task whose list is gone from the store (being purged);
 * - batch "b2": two roots (corrupt).
 */
function trashEngine() {
  return fakeEngine({
    lists: [
      list("inbox"),
      list("work", { name: "Work", ...gone(50, "bl") }),
      list("sub", { name: "Sub", parentId: "work", ...gone(50, "bl") }),
      list("live", { name: "Live" }),
    ],
    tasks: [
      task("w1", { listId: "work", status: T, ...gone(50, "bl") }),
      task("w2", { listId: "sub", status: T, ...gone(50, "bl") }),
      task("w1a", { listId: "work", parentTaskId: "w1", status: DONE, ...gone(50, "bl") }),
      task("old", { listId: "sub", title: "Old", status: T, ...gone(40, "bt") }),
      task("p", { listId: "live", title: "Parent", status: T }),
      task("s1", { listId: "live", parentTaskId: "p", title: "", status: T, ...gone(60, "bs") }),
      task("s1a", { listId: "live", parentTaskId: "s1", status: T, ...gone(60, "bs") }),
      task("orphan", { listId: "vanished", status: T, ...gone(30, "bx") }),
      task("r1", { listId: "live", status: T, ...gone(20, "b2") }),
      task("r2", { listId: "live", status: T, ...gone(20, "b2") }),
    ],
    tags: [tag("urgent", { name: "urgent", ...gone(70, "bg") })],
  });
}

describe("batchInfo", () => {
  const e = trashEngine();

  it("a list batch: its root is the list whose parent is not in the batch; a top-level list's container is live", () => {
    const info = batchInfo(e, "bl");
    expect(info.root).toEqual({ kind: "list", id: "work", batch: "bl" });
    expect(info.container).toBe("live");
    expect(info.deletedAt).toBe(50);
    expect(info.rows.lists.map((l) => l.id).sort()).toEqual(["sub", "work"]);
    expect(info.rows.tasks.map((t) => t.id).sort()).toEqual(["w1", "w1a", "w2"]);
  });

  it("a subtask root's container is its parent task", () => {
    const info = batchInfo(e, "bs");
    expect(info.root).toEqual({ kind: "task", id: "s1", batch: "bs" });
    expect(info.container).toBe("live");
  });

  it("a tag is always a root, its container live", () => {
    expect(batchInfo(e, "bg")).toMatchObject({ root: { kind: "tag", id: "urgent", batch: "bg" }, container: "live", deletedAt: 70 });
  });

  it("nested: a container in the trash is 'trashed', with its id", () => {
    expect(batchInfo(e, "bt")).toMatchObject({ root: { kind: "task", id: "old", batch: "bt" }, container: "trashed", containerId: "sub" });
  });

  it("a container missing from the store is 'missing'", () => {
    expect(batchInfo(e, "bx")).toMatchObject({ root: { kind: "task", id: "orphan" }, container: "missing" });
  });

  it("two roots, or an unknown batch: no root", () => {
    expect(batchInfo(e, "b2").root).toBeUndefined();
    expect(batchInfo(e, "nope").root).toBeUndefined();
  });

  it("a nested sublist root under a live parent list, and under a trashed one", () => {
    const g = fakeEngine({
      lists: [list("a"), list("b", { parentId: "a", ...gone(5, "x") }), list("c", { parentId: "b", ...gone(4, "y") })],
    });
    expect(batchInfo(g, "x")).toMatchObject({ root: { kind: "list", id: "b" }, container: "live" });
    expect(batchInfo(g, "y")).toMatchObject({ root: { kind: "list", id: "c" }, container: "trashed", containerId: "b" });
  });
});

describe("topRoots, hasNested, rootName", () => {
  const e = trashEngine();

  it("topRoots: the root of every batch whose container is live, newest deletion first", () => {
    expect(topRoots(e)).toEqual([
      { kind: "tag", id: "urgent", batch: "bg" },
      { kind: "task", id: "s1", batch: "bs" },
      { kind: "list", id: "work", batch: "bl" },
    ]);
    expect(topRoots(fakeEngine())).toEqual([]);
  });

  it("hasNested: whether another batch's container is a row of this batch", () => {
    expect(hasNested(e, "bl")).toBe(true);
    expect(hasNested(e, "bt")).toBe(false);
    expect(hasNested(e, "bs")).toBe(false);
  });

  it("rootName: the row's name, 'Untitled task' / 'Untitled list' when empty", () => {
    expect(rootName(e, { kind: "list", id: "work", batch: "bl" })).toBe("Work");
    expect(rootName(e, { kind: "task", id: "old", batch: "bt" })).toBe("Old");
    expect(rootName(e, { kind: "task", id: "s1", batch: "bs" })).toBe("Untitled task");
    expect(rootName(e, { kind: "tag", id: "urgent", batch: "bg" })).toBe("urgent");
    const g = fakeEngine({ lists: [list("l", { name: "", ...gone(1, "z") })] });
    expect(rootName(g, { kind: "list", id: "l", batch: "z" })).toBe("Untitled list");
  });
});

describe("restoreStep", () => {
  it("one batch RESTORE of the root", () => {
    const e = trashEngine();
    for (const r of [
      { kind: "list" as const, id: "work", batch: "bl", entity: EntityKind.LIST },
      { kind: "task" as const, id: "s1", batch: "bs", entity: EntityKind.TASK },
      { kind: "tag" as const, id: "urgent", batch: "bg", entity: EntityKind.TAG },
    ]) {
      const step = restoreStep(e, r)!;
      expect(step).toHaveLength(1);
      expect(step[0]).toMatchObject({ op: Op.RESTORE, entity: r.entity, id: r.id, trashBatchId: r.batch, clientMutId: "" });
    }
  });

  it("null for a non-root, a nested root, a missing container, a wrong batch or kind", () => {
    const e = trashEngine();
    expect(restoreStep(e, { kind: "list", id: "sub", batch: "bl" })).toBeNull();
    expect(restoreStep(e, { kind: "task", id: "old", batch: "bt" })).toBeNull();
    expect(restoreStep(e, { kind: "task", id: "orphan", batch: "bx" })).toBeNull();
    expect(restoreStep(e, { kind: "task", id: "s1", batch: "bl" })).toBeNull();
    expect(restoreStep(e, { kind: "list", id: "s1", batch: "bs" })).toBeNull();
    expect(restoreStep(e, { kind: "task", id: "r1", batch: "b2" })).toBeNull();
  });

  it("an open task under a done parent reopens the parent chain in the same step (A21)", () => {
    const e = fakeEngine({
      tasks: [
        task("gp", { status: DONE }),
        task("p", { parentTaskId: "gp", status: DONE }),
        task("c", { parentTaskId: "p", status: T, ...gone(5, "b") }),
        task("d", { parentTaskId: "p", status: DONE, ...gone(6, "bd") }),
      ],
    });
    const step = restoreStep(e, { kind: "task", id: "c", batch: "b" })!;
    expect(step.map((m) => [m.op, m.id])).toEqual([
      [Op.RESTORE, "c"],
      [Op.UPDATE, "p"],
      [Op.UPDATE, "gp"],
    ]);
    // A done task restored under a done parent is consistent: nothing reopens.
    expect(restoreStep(e, { kind: "task", id: "d", batch: "bd" })!.map((m) => m.op)).toEqual([Op.RESTORE]);
  });

  it("a won't-do task restored reopens nothing above it; an open one under a won't-do parent reopens it (Won't do 2026-11-22)", () => {
    const W = TaskStatus.WONT_DO;
    const e = fakeEngine({
      tasks: [
        task("gp", { status: DONE }),
        task("p", { parentTaskId: "gp", status: W }),
        task("w", { parentTaskId: "p", status: W, ...gone(5, "bw") }),
        task("c", { parentTaskId: "p", status: T, ...gone(6, "bc") }),
      ],
    });
    expect(restoreStep(e, { kind: "task", id: "w", batch: "bw" })!.map((m) => m.op)).toEqual([Op.RESTORE]);
    expect(restoreStep(e, { kind: "task", id: "c", batch: "bc" })!.map((m) => [m.op, m.id])).toEqual([
      [Op.RESTORE, "c"],
      [Op.UPDATE, "p"],
      [Op.UPDATE, "gp"],
    ]);
  });

  it("an open task restored under a backlog parent (or a done one under a backlog grandparent) becomes backlog with its open batch rows, schedules cleared (A9, C2)", () => {
    const allDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
    const e = fakeEngine({
      tasks: [
        task("bp", { status: TaskStatus.BACKLOG }),
        task("c", { parentTaskId: "bp", status: T, ...allDay, ...gone(5, "b") }),
        task("c1", { parentTaskId: "c", status: T, ...gone(5, "b") }),
        task("c2", { parentTaskId: "c", status: DONE, ...gone(5, "b") }),
        task("c3", { parentTaskId: "c", status: TaskStatus.BACKLOG, ...gone(5, "b") }),
        task("dp", { parentTaskId: "bp", status: DONE }),
        task("e", { parentTaskId: "dp", status: T, ...gone(7, "be") }),
      ],
    });
    const step = restoreStep(e, { kind: "task", id: "c", batch: "b" })!;
    expect(step.map((m) => [m.op, m.id])).toEqual([
      [Op.RESTORE, "c"],
      [Op.UPDATE, "c"],
      [Op.UPDATE, "c1"],
    ]);
    expect([...step[1]!.mask!.paths]).toEqual(["status", ...SCHEDULE_PATHS]);
    expect(step[1]!.patch.value).toMatchObject({ status: TaskStatus.BACKLOG, scheduleKind: ScheduleKind.NONE });
    expect([...step[2]!.mask!.paths]).toEqual(["status"]);
    // The done parent reopens as backlog (its parent is backlog), so its restored child is backlog.
    const under = restoreStep(e, { kind: "task", id: "e", batch: "be" })!;
    expect(under.map((m) => [m.op, m.id, m.op === Op.UPDATE ? (m.patch.value as { status: TaskStatus }).status : undefined])).toEqual([
      [Op.RESTORE, "e", undefined],
      [Op.UPDATE, "dp", TaskStatus.BACKLOG],
      [Op.UPDATE, "e", TaskStatus.BACKLOG],
    ]);
  });

  it("a note restored under a done parent reopens nothing; a to-do restored there still reopens the chain (notes spec §5.4)", () => {
    const e = fakeEngine({
      tasks: [
        task("gp", { status: DONE }),
        task("p", { parentTaskId: "gp", status: DONE }),
        task("n", { parentTaskId: "p", status: TaskStatus.NOTE, ...gone(5, "bn") }),
        task("n1", { parentTaskId: "n", status: T, ...gone(5, "bn") }),
        task("c", { parentTaskId: "p", status: T, ...gone(6, "bc") }),
      ],
    });
    expect(restoreStep(e, { kind: "task", id: "n", batch: "bn" })!.map((m) => [m.op, m.id])).toEqual([[Op.RESTORE, "n"]]);
    expect(restoreStep(e, { kind: "task", id: "c", batch: "bc" })!.map((m) => [m.op, m.id])).toEqual([
      [Op.RESTORE, "c"],
      [Op.UPDATE, "p"],
      [Op.UPDATE, "gp"],
    ]);
  });

  it("the sweep into the backlog skips a note: the root and a batch row stay notes (notes spec §5.4)", () => {
    const e = fakeEngine({
      tasks: [
        task("bp", { status: TaskStatus.BACKLOG }),
        task("c", { parentTaskId: "bp", status: T, ...gone(5, "b") }),
        task("cn", { parentTaskId: "c", status: TaskStatus.NOTE, ...gone(5, "b") }),
        task("c1", { parentTaskId: "c", status: T, ...gone(5, "b") }),
        task("n", { parentTaskId: "bp", status: TaskStatus.NOTE, ...gone(6, "bn") }),
        task("n1", { parentTaskId: "n", status: T, ...gone(6, "bn") }),
      ],
    });
    expect(restoreStep(e, { kind: "task", id: "c", batch: "b" })!.map((m) => [m.op, m.id])).toEqual([
      [Op.RESTORE, "c"],
      [Op.UPDATE, "c"],
      [Op.UPDATE, "c1"],
    ]);
    // A note root under a backlog parent: restored as a note; its open batch rows still join the backlog (A9).
    expect(restoreStep(e, { kind: "task", id: "n", batch: "bn" })!.map((m) => [m.op, m.id])).toEqual([
      [Op.RESTORE, "n"],
      [Op.UPDATE, "n1"],
    ]);
  });
});

describe("purgeBatch", () => {
  it("one PURGE of the root carrying the batch (ADR 0016)", () => {
    expect(purgeBatch({ kind: "list", id: "work", batch: "bl" })).toMatchObject({ op: Op.PURGE, entity: EntityKind.LIST, id: "work", trashBatchId: "bl", clientMutId: "" });
    expect(purgeBatch({ kind: "task", id: "t", batch: "b" }).entity).toBe(EntityKind.TASK);
    expect(purgeBatch({ kind: "tag", id: "g", batch: "b" }).entity).toBe(EntityKind.TAG);
    expect(purgeBatch({ kind: "goal", id: "g", batch: "b" }).entity).toBe(EntityKind.GOAL);
  });
});

describe("a goal's batch (goals spec §4.4)", () => {
  // Batch "bg": the goal Run with its three check-ins; batch "bt": a tag and a goal (two roots, corrupt).
  const e = fakeEngine({
    goals: [goal("run", { title: "Run", ...gone(80, "bg") }), goal("", { ...gone(1, "x") }), goal("two", gone(9, "bt")), goal("live")],
    goalCheckins: ["c1", "c2", "c3"].map((id) => goalCheckin(id, "run", gone(80, "bg"))),
    tags: [tag("t", gone(9, "bt"))],
  });
  const RUN = { kind: "goal" as const, id: "run", batch: "bg" };

  it("batchInfo: the goal is the root, its container live; the check-ins are rows of the batch, not roots", () => {
    const info = batchInfo(e, "bg");
    expect(info).toMatchObject({ root: RUN, container: "live", deletedAt: 80 });
    expect(info.row?.id).toBe("run");
    expect(info.rows.goals.map((g) => g.id)).toEqual(["run"]);
    expect(info.rows.goalCheckins.map((c) => c.id).sort()).toEqual(["c1", "c2", "c3"]);
    expect(batchInfo(e, "bt").root).toBeUndefined();
  });

  it("topRoots lists it; rootName names it, 'Untitled goal' when empty", () => {
    expect(topRoots(e)).toContainEqual(RUN);
    expect(rootName(e, RUN)).toBe("Run");
    expect(rootName(e, { kind: "goal", id: "", batch: "x" })).toBe("Untitled goal");
  });

  it("restoreStep: one batch RESTORE of the goal (its check-ins come back with the batch)", () => {
    expect(restoreStep(e, RUN)).toEqual([expect.objectContaining({ op: Op.RESTORE, entity: EntityKind.GOAL, id: "run", trashBatchId: "bg" })]);
  });
});
