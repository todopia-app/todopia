import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { EntityKind, Op, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { isValidKey } from "../core/order";
import { atWallTime, instantOf, parseIsoDate } from "../core/time";
import {
  cleanTitle,
  closedSet,
  closeTask,
  createTask,
  endSortKey,
  fitsDescription,
  isClosed,
  isNote,
  isOpenTask,
  isWontDo,
  canNest,
  liveTopLevel,
  moveTask,
  renameTask,
  setDescription,
  setCover,
  setDone,
  setPriority,
  setReminders,
  setTaskList,
  startSortKey,
  taskDepth,
  taskSubtreeHeight,
  trashTask,
} from "./task";
import { fakeEngine } from "../../../test/commands-fixtures";
import { cover, covered, list, reminder, reminders, repeating, task, ts } from "../../../test/sync-fixtures";
import { remindersOf } from "./reminders";

const paths = (m: { mask?: { paths: string[] } }) => [...(m.mask?.paths ?? [])].sort();

describe("createTask", () => {
  it("builds a CREATE with the client-settable defaults", () => {
    const m = createTask({ listId: "l1", title: "Buy milk", sortKey: "a" });
    expect(m.op).toBe(Op.CREATE);
    expect(m.entity).toBe(EntityKind.TASK);
    expect(m.clientMutId).toBe("");
    expect(m.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
    expect(m.patch.case).toBe("task");
    const t = m.patch.value as ReturnType<typeof task>;
    expect(t.id).toBe(m.id);
    expect(t.listId).toBe("l1");
    expect(t.title).toBe("Buy milk");
    expect(t.sortKey).toBe("a");
    expect(t.status).toBe(TaskStatus.TODO);
    expect(t.priority).toBe(0);
    expect(t.scheduleKind).toBe(ScheduleKind.NONE);
    expect(paths(m)).toEqual(
      ["list_id", "title", "status", "priority", "schedule_kind", "sort_key"].sort(),
    );
  });

  it("uses a client-made id when given one", () => {
    const id = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
    const m = createTask({ id, listId: "l1", title: "x", sortKey: "a" });
    expect(m.id).toBe(id);
    expect((m.patch.value as ReturnType<typeof task>).id).toBe(id);
  });

  it("gives each task its own id", () => {
    const a = createTask({ listId: "l1", title: "a", sortKey: "a" });
    const b = createTask({ listId: "l1", title: "b", sortKey: "b" });
    expect(a.id).not.toBe(b.id);
  });
});

describe("createTask with a status", () => {
  it("writes backlog when asked (M5a A16), to-do by default; status is always masked", () => {
    const m = createTask({ listId: "l1", title: "x", sortKey: "a", status: TaskStatus.BACKLOG });
    expect((m.patch.value as ReturnType<typeof task>).status).toBe(TaskStatus.BACKLOG);
    expect(paths(m)).toEqual(paths(createTask({ listId: "l1", title: "x", sortKey: "a" })));
    expect(paths(m)).toContain("status");
  });
});

describe("createTask for a repeat copy (M5b)", () => {
  it("writes done when asked; a description is written and masked only when not empty", () => {
    const m = createTask({ listId: "l1", title: "x", sortKey: "a", status: TaskStatus.DONE, descriptionMd: "# notes" });
    const v = m.patch.value as ReturnType<typeof task>;
    expect(v.status).toBe(TaskStatus.DONE);
    expect(v.descriptionMd).toBe("# notes");
    expect(paths(m)).toContain("description_md");
    expect(paths(m)).toContain("status");
    const empty = createTask({ listId: "l1", title: "x", sortKey: "a", descriptionMd: "" });
    expect(paths(empty)).toEqual(paths(createTask({ listId: "l1", title: "x", sortKey: "a" })));
    // Never a repeat: a copy has no rule (A16).
    expect(paths(m)).not.toContain("rrule");
    expect(v.rrule).toBe("");
  });
});

describe("createTask with a schedule", () => {
  const startAt = atWallTime(parseIsoDate("2026-11-16"), 600, "Europe/Berlin");
  const endAt = atWallTime(parseIsoDate("2026-11-16"), 660, "Europe/Berlin");

  it("a timed schedule writes the kind, both instants and the zone", () => {
    const m = createTask({ listId: "l1", title: "x", sortKey: "a", schedule: { kind: "timed", startAt, endAt, tz: "Europe/Berlin" } });
    const t = m.patch.value as ReturnType<typeof task>;
    expect(t.scheduleKind).toBe(ScheduleKind.TIMED);
    expect(t.startAt && instantOf(t.startAt).equals(startAt)).toBe(true);
    expect(t.endAt && instantOf(t.endAt).equals(endAt)).toBe(true);
    expect(t.tz).toBe("Europe/Berlin");
    expect(t.status).toBe(TaskStatus.TODO);
    expect(paths(m)).toEqual(["list_id", "title", "status", "priority", "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "sort_key"].sort());
  });

  it("an all-day schedule writes the dates and no instants", () => {
    const m = createTask({ listId: "l1", title: "x", sortKey: "a", schedule: { kind: "allDay", start: "2026-11-16", end: "2026-11-18" } });
    const t = m.patch.value as ReturnType<typeof task>;
    expect(t).toMatchObject({ scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-18", tz: "" });
    expect(t.startAt).toBeUndefined();
    expect(t.endAt).toBeUndefined();
    expect(paths(m)).toContain("start_date");
  });

  it("no schedule, or kind none, is as without one", () => {
    const plain = paths(createTask({ listId: "l1", title: "x", sortKey: "a" }));
    expect(paths(createTask({ listId: "l1", title: "x", sortKey: "a", schedule: { kind: "none" } }))).toEqual(plain);
  });
});

describe("update builders", () => {
  it("renameTask masks only title", () => {
    const m = renameTask(task("t1"), "New");
    expect(m.op).toBe(Op.UPDATE);
    expect(m.id).toBe("t1");
    expect(m.clientMutId).toBe("");
    expect(paths(m)).toEqual(["title"]);
    expect((m.patch.value as { title: string }).title).toBe("New");
  });

  it("setDone sets DONE or TODO and never sends completed_at", () => {
    const done = setDone(task("t1"), true);
    expect(done.op).toBe(Op.UPDATE);
    expect(paths(done)).toEqual(["status"]);
    expect((done.patch.value as { status: TaskStatus }).status).toBe(TaskStatus.DONE);
    const undone = setDone(task("t1", { status: TaskStatus.DONE }), false);
    expect(paths(undone)).toEqual(["status"]);
    expect((undone.patch.value as { status: TaskStatus }).status).toBe(TaskStatus.TODO);
  });
});

describe("trashTask", () => {
  it("builds a DELETE with an empty trash batch id", () => {
    const m = trashTask(task("t1"));
    expect(m.op).toBe(Op.DELETE);
    expect(m.entity).toBe(EntityKind.TASK);
    expect(m.id).toBe("t1");
    expect(m.trashBatchId).toBe("");
    expect(m.clientMutId).toBe("");
  });
});

describe("isOpenTask", () => {
  it("is true for a task with a row, to-do or note: not done, and not backlog (which has no sidebar row)", () => {
    expect(isOpenTask(task("a", { status: TaskStatus.TODO }))).toBe(true);
    expect(isOpenTask(task("a", { status: TaskStatus.NOTE }))).toBe(true);
    expect(isOpenTask(task("a", { status: TaskStatus.DONE }))).toBe(false);
    expect(isOpenTask(task("a", { status: TaskStatus.BACKLOG }))).toBe(false);
  });
});

describe("isClosed / isWontDo / closeTask (Won't do 2026-11-22)", () => {
  it("closed is done or won't do; won't do is that status only", () => {
    expect(isClosed(task("a", { status: TaskStatus.DONE }))).toBe(true);
    expect(isClosed(task("a", { status: TaskStatus.WONT_DO }))).toBe(true);
    for (const status of [TaskStatus.TODO, TaskStatus.BACKLOG, TaskStatus.NOTE]) expect(isClosed(task("a", { status }))).toBe(false);
    expect(isWontDo(task("a", { status: TaskStatus.WONT_DO }))).toBe(true);
    for (const status of [TaskStatus.TODO, TaskStatus.DONE, TaskStatus.BACKLOG, TaskStatus.NOTE]) expect(isWontDo(task("a", { status }))).toBe(false);
  });

  it("closeTask writes the closed status only (the server keeps completed_at)", () => {
    const m = closeTask(task("t1", { status: TaskStatus.DONE }), TaskStatus.WONT_DO);
    expect(m.op).toBe(Op.UPDATE);
    expect(m.id).toBe("t1");
    expect(paths(m)).toEqual(["status"]);
    expect((m.patch.value as { status: TaskStatus }).status).toBe(TaskStatus.WONT_DO);
    expect((closeTask(task("t1"), TaskStatus.DONE).patch.value as { status: TaskStatus }).status).toBe(TaskStatus.DONE);
  });

  it("createTask writes a won't-do status when asked", () => {
    const m = createTask({ listId: "l1", title: "x", sortKey: "a", status: TaskStatus.WONT_DO });
    expect((m.patch.value as ReturnType<typeof task>).status).toBe(TaskStatus.WONT_DO);
    expect(paths(m)).toContain("status");
  });

  it("closedSet: won't do when every live non-note task is, closed when every one is closed, else undefined; notes, gone and trashed tasks aside", () => {
    const w = task("w", { status: TaskStatus.WONT_DO });
    const d = task("d", { status: TaskStatus.DONE });
    const n = task("n", { status: TaskStatus.NOTE });
    expect(closedSet([w, task("w2", { status: TaskStatus.WONT_DO })])).toBe("wont_do");
    expect(closedSet([w, n, undefined, task("x", { deletedAt: ts(1) })])).toBe("wont_do");
    expect(closedSet([w, d])).toBe("closed");
    expect(closedSet([d, w])).toBe("closed");
    expect(closedSet([d, n])).toBe("closed");
    expect(closedSet([w, task("t")])).toBeUndefined();
    expect(closedSet([task("t"), d])).toBeUndefined();
    expect(closedSet([n, undefined])).toBeUndefined();
    expect(closedSet([])).toBeUndefined();
  });
});

describe("isNote", () => {
  it("is true for status note only", () => {
    expect(isNote(task("a", { status: TaskStatus.NOTE }))).toBe(true);
    for (const status of [TaskStatus.TODO, TaskStatus.DONE, TaskStatus.BACKLOG]) expect(isNote(task("a", { status }))).toBe(false);
  });
});

describe("cleanTitle", () => {
  it("trims and strips NUL", () => {
    expect(cleanTitle("  a\u0000b  ")).toBe("ab");
    expect(cleanTitle(" \u0000 ")).toBe("");
  });
});

describe("startSortKey (UX polish 4, a list row's +)", () => {
  it("is valid for an empty list", () => {
    expect(isValidKey(startSortKey([]))).toBe(true);
  });

  it("lands before the smallest key, whatever the order given, done or trashed rows included", () => {
    const rows = [
      task("a", { sortKey: "W" }),
      task("b", { sortKey: "M", status: TaskStatus.DONE }),
      task("c", { sortKey: "V", deletedAt: ts(1) }),
      task("d", { sortKey: "Y" }),
    ];
    const key = startSortKey(rows);
    expect(isValidKey(key)).toBe(true);
    expect(key < "M").toBe(true);
  });

  it("yields strictly decreasing valid keys when fed back (each new task on top)", () => {
    const rows: ReturnType<typeof task>[] = [task("a", { sortKey: "V" })];
    for (let i = 0; i < 50; i++) {
      const key = startSortKey(rows);
      expect(isValidKey(key)).toBe(true);
      expect(rows.every((r) => key < r.sortKey)).toBe(true);
      rows.push(task(`n${i}`, { sortKey: key }));
    }
  });
});

describe("endSortKey", () => {
  it("lands after every row of the list index, done or trashed ones included", () => {
    const rows = [
      task("a", { sortKey: "V" }),
      task("b", { sortKey: "W", status: TaskStatus.DONE }),
    ];
    const key = endSortKey(rows);
    expect(isValidKey(key)).toBe(true);
    expect(key > "W").toBe(true);
  });

  it("is valid for an empty list", () => {
    expect(isValidKey(endSortKey([]))).toBe(true);
  });

  it("yields strictly increasing valid keys when fed back (fast typing)", () => {
    const open: ReturnType<typeof task>[] = [];
    let prev = "";
    for (let i = 0; i < 5; i++) {
      const key = endSortKey(open);
      expect(isValidKey(key)).toBe(true);
      expect(key > prev).toBe(true);
      open.push(task(`t${i}`, { sortKey: key }));
      prev = key;
    }
  });
});

describe("moveTask / setPriority / createTask priority / liveTopLevel", () => {
  it("moveTask to another list masks list_id and sort_key", () => {
    const m = moveTask(task("t1", { listId: "l1" }), { listId: "l2", parentTaskId: null, sortKey: "b" });
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.TASK);
    expect(m.id).toBe("t1");
    expect(m.clientMutId).toBe("");
    expect(paths(m)).toEqual(["list_id", "sort_key"]);
    const v = m.patch.value as ReturnType<typeof task>;
    expect(v.listId).toBe("l2");
    expect(v.sortKey).toBe("b");
  });

  it("moveTask within the same list and parent masks only sort_key", () => {
    const top = moveTask(task("t1", { listId: "l1" }), { listId: "l1", parentTaskId: null, sortKey: "c" });
    expect(paths(top)).toEqual(["sort_key"]);
    expect((top.patch.value as ReturnType<typeof task>).sortKey).toBe("c");
    const sub = moveTask(task("t1", { listId: "l1", parentTaskId: "p" }), {
      listId: "l1",
      parentTaskId: "p",
      sortKey: "c",
    });
    expect(paths(sub)).toEqual(["sort_key"]);
  });

  it("moveTask to another list clears parent_task_id", () => {
    const m = moveTask(task("t1", { listId: "l1", parentTaskId: "p" }), {
      listId: "l2",
      parentTaskId: null,
      sortKey: "b",
    });
    expect(paths(m)).toEqual(["list_id", "parent_task_id", "sort_key"]);
    expect((m.patch.value as ReturnType<typeof task>).parentTaskId).toBe("");
  });

  it("moveTask uses the parent exactly as passed, even with another list", () => {
    const m = moveTask(task("t1", { listId: "l1", parentTaskId: "p" }), {
      listId: "l2",
      parentTaskId: "p",
      sortKey: "b",
    });
    expect(paths(m)).toEqual(["list_id", "sort_key"]);
    expect((m.patch.value as ReturnType<typeof task>).parentTaskId).toBe("p");
  });

  it("a subtask with a stale local listId reordered under the same parent keeps the parent", () => {
    // The parent moved to l2 (the server cascades; the optimistic view does not), the subtask
    // still says l1. Dropping it next to a sibling under the same parent pins l2, keeps p.
    const sub = task("c", { listId: "l1", parentTaskId: "p", sortKey: "a" });
    const m = moveTask(sub, { listId: "l2", parentTaskId: "p", sortKey: "b" });
    expect(paths(m)).toEqual(["list_id", "sort_key"]);
    expect(paths(m)).not.toContain("parent_task_id");
    expect((m.patch.value as ReturnType<typeof task>).parentTaskId).toBe("p");
    expect((m.patch.value as ReturnType<typeof task>).listId).toBe("l2");
  });

  it("a stale subtask un-nested onto its own old list pins that list", () => {
    const sub = task("c", { listId: "l2", parentTaskId: "p", sortKey: "a" });
    const m = moveTask(sub, { listId: "l1", parentTaskId: null, sortKey: "b" });
    expect(paths(m)).toEqual(["list_id", "parent_task_id", "sort_key"]);
    const v = m.patch.value as ReturnType<typeof task>;
    expect([v.listId, v.parentTaskId]).toEqual(["l1", ""]);
    // Even when the local listId happens to match, a parent change pins the list.
    const same = moveTask(task("c", { listId: "l1", parentTaskId: "p", sortKey: "a" }), {
      listId: "l1",
      parentTaskId: null,
      sortKey: "b",
    });
    expect(paths(same)).toEqual(["list_id", "parent_task_id", "sort_key"]);
  });

  it("moveTask masks sort_key only when it changes, but never sends an empty mask", () => {
    const t = task("t1", { listId: "l1", sortKey: "a" });
    expect(paths(moveTask(t, { listId: "l2", parentTaskId: null, sortKey: "a" }))).toEqual(["list_id"]);
    expect(paths(moveTask(t, { listId: "l1", parentTaskId: null, sortKey: "a" }))).toEqual(["sort_key"]);
  });

  it("moveTask under a new parent masks parent_task_id and pins the list", () => {
    const same = moveTask(task("t1", { listId: "l1" }), { listId: "l1", parentTaskId: "p", sortKey: "b" });
    expect(paths(same)).toEqual(["list_id", "parent_task_id", "sort_key"]);
    expect((same.patch.value as ReturnType<typeof task>).parentTaskId).toBe("p");
    const other = moveTask(task("t1", { listId: "l1" }), { listId: "l2", parentTaskId: "p", sortKey: "b" });
    expect(paths(other)).toEqual(["list_id", "parent_task_id", "sort_key"]);
    expect((other.patch.value as ReturnType<typeof task>).parentTaskId).toBe("p");
  });

  it("moveTask out of a parent within the list masks parent_task_id and list_id", () => {
    const m = moveTask(task("t1", { listId: "l1", parentTaskId: "p" }), {
      listId: "l1",
      parentTaskId: null,
      sortKey: "b",
    });
    expect(paths(m)).toEqual(["list_id", "parent_task_id", "sort_key"]);
    expect((m.patch.value as ReturnType<typeof task>).parentTaskId).toBe("");
  });

  it("setTaskList masks only list_id", () => {
    const m = setTaskList(task("t1", { listId: "l1" }), "l2");
    expect(m.op).toBe(Op.UPDATE);
    expect(paths(m)).toEqual(["list_id"]);
    expect((m.patch.value as ReturnType<typeof task>).listId).toBe("l2");
  });

  it("setPriority masks only priority", () => {
    const m = setPriority(task("t1"), 3);
    expect(m.op).toBe(Op.UPDATE);
    expect(paths(m)).toEqual(["priority"]);
    expect((m.patch.value as ReturnType<typeof task>).priority).toBe(3);
  });

  it("createTask takes an optional priority", () => {
    const m = createTask({ listId: "l1", title: "x", sortKey: "a", priority: 2 });
    expect((m.patch.value as ReturnType<typeof task>).priority).toBe(2);
    expect(paths(m)).toContain("priority");
  });

  it("liveTopLevel keeps live tasks without a parent, in order", () => {
    const index = [
      task("a"),
      task("b", { parentTaskId: "a" }),
      task("c", { deletedAt: timestampFromMs(1) }),
      task("d"),
    ];
    expect(liveTopLevel(index).map((t) => t.id)).toEqual(["a", "d"]);
  });

  it("endSortKey accepts any rows with a sortKey", () => {
    expect(isValidKey(endSortKey([{ sortKey: "a" }]))).toBe(true);
    expect(isValidKey(endSortKey([]))).toBe(true);
  });
});

describe("createTask with a parent / setDescription", () => {
  it("createTask with parentTaskId sets and masks parent_task_id", () => {
    const m = createTask({ listId: "l1", title: "sub", sortKey: "a", parentTaskId: "p" });
    expect((m.patch.value as ReturnType<typeof task>).parentTaskId).toBe("p");
    expect(paths(m)).toContain("parent_task_id");
  });

  it("createTask without a parent leaves parent_task_id out of the mask", () => {
    const m = createTask({ listId: "l1", title: "x", sortKey: "a" });
    expect(paths(m)).not.toContain("parent_task_id");
  });

  it("setDescription masks only description_md", () => {
    const m = setDescription(task("t1"), "# hi");
    expect(m.op).toBe(Op.UPDATE);
    expect(m.id).toBe("t1");
    expect(paths(m)).toEqual(["description_md"]);
    expect((m.patch.value as ReturnType<typeof task>).descriptionMd).toBe("# hi");
  });

  it("fitsDescription counts 100 KB of UTF-8, not characters", () => {
    const limit = 100 * 1024;
    expect(fitsDescription("a".repeat(limit))).toBe(true);
    expect(fitsDescription("a".repeat(limit + 1))).toBe(false);
    // "€" is 3 bytes: 34 133 fit, 34 134 do not.
    expect(fitsDescription("€".repeat(34_133))).toBe(true);
    expect(fitsDescription("€".repeat(34_134))).toBe(false);
  });
});

/** A chain t1 > t2 > ... > tN in list l1 (t1 top level). */
function chain(n: number, extra: ReturnType<typeof task>[] = []) {
  const tasks = Array.from({ length: n }, (_, i) =>
    task(`t${i + 1}`, i === 0 ? {} : { parentTaskId: `t${i}` }),
  );
  return fakeEngine({ lists: [list("l1"), list("l2")], tasks: [...tasks, ...extra] });
}

describe("taskDepth / taskSubtreeHeight", () => {
  it("a top-level task has depth 1 and a leaf height 1", () => {
    const e = chain(3);
    expect(taskDepth(e, "t1")).toBe(1);
    expect(taskDepth(e, "t3")).toBe(3);
    expect(taskSubtreeHeight(e, "t3")).toBe(1);
    expect(taskSubtreeHeight(e, "t1")).toBe(3);
  });

  it("the height counts live tasks only", () => {
    const e = chain(2, [task("x", { parentTaskId: "t2", deletedAt: timestampFromMs(1) })]);
    expect(taskSubtreeHeight(e, "t1")).toBe(2);
  });

  it("a cycle in the optimistic view terminates", () => {
    const e = fakeEngine({ tasks: [task("a", { parentTaskId: "b" }), task("b", { parentTaskId: "a" })] });
    // The depth walk stops at its guard (MAX_DEPTH * 10 + 1); the height visits each task once.
    expect(taskDepth(e, "a")).toBe(101);
    expect(taskSubtreeHeight(e, "a")).toBe(2);
  });
});

describe("canNest", () => {
  it("null parent = top level, in a live list", () => {
    const e = chain(3);
    expect(canNest(e, "t3", null, "l1")).toBe(true);
    expect(canNest(e, "t3", null, "l2")).toBe(true);
    expect(canNest(e, "t3", null, "missing")).toBe(false);
  });

  it("a non-null parent must be in the given list (a subtask's list is its parent's)", () => {
    const e = chain(2, [task("s"), task("o", { listId: "l2" })]);
    expect(canNest(e, "s", "t2", "l1")).toBe(true);
    expect(canNest(e, "s", "t2", "l2")).toBe(false);
    expect(canNest(e, "s", "o", "l2")).toBe(true);
    expect(canNest(e, "s", "o", "l1")).toBe(false);
  });

  it("refuses itself and its descendants", () => {
    const e = chain(3);
    expect(canNest(e, "t1", "t1", "l1")).toBe(false);
    expect(canNest(e, "t1", "t3", "l1")).toBe(false);
    expect(canNest(e, "t1", "t2", "l1")).toBe(false);
  });

  it("allows a sibling, an unrelated task and the current parent's ancestors", () => {
    const e = chain(3, [task("s"), task("s2", { parentTaskId: "t1" })]);
    expect(canNest(e, "s", "t3", "l1")).toBe(true);
    expect(canNest(e, "s2", "t2", "l1")).toBe(true);
    expect(canNest(e, "t3", "t1", "l1")).toBe(true);
  });

  it("refuses a missing, trashed or unknown task and a trashed parent", () => {
    const trashed = timestampFromMs(1);
    const e = chain(2, [task("s"), task("dead", { deletedAt: trashed })]);
    expect(canNest(e, "nope", null, "l1")).toBe(false);
    expect(canNest(e, "dead", null, "l1")).toBe(false);
    expect(canNest(e, "s", "dead", "l1")).toBe(false);
    expect(canNest(e, "s", "nope", "l1")).toBe(false);
  });

  it("a repeating task nests as any task does (ADR 0068, superseding M5b A6)", () => {
    const e = chain(2, [repeating("r", "FREQ=DAILY", "2026-11-16"), repeating("done", "FREQ=DAILY", "2026-11-16", { status: TaskStatus.DONE })]);
    expect(canNest(e, "r", "t2", "l1")).toBe(true);
    expect(canNest(e, "r", null, "l1")).toBe(true);
    expect(canNest(e, "done", "t1", "l1")).toBe(true);
    // A repeating task may be a parent, and the other rules still hold for it.
    expect(canNest(e, "t2", "r", "l1")).toBe(true);
    expect(canNest(e, "r", "r", "l1")).toBe(false);
  });

  it("enforces depth 10: depth(parent) + height(task) <= 10", () => {
    // t1..t8 chain: t8 has depth 8.
    const sub3 = [task("a", { sortKey: "a" }), task("b", { parentTaskId: "a" }), task("c", { parentTaskId: "b" })];
    const e = chain(8, sub3);
    expect(taskSubtreeHeight(e, "a")).toBe(3);
    expect(canNest(e, "a", "t8", "l1")).toBe(false); // 8 + 3 = 11
    expect(canNest(e, "b", "t8", "l1")).toBe(true); // 8 + 2 = 10
    expect(canNest(e, "c", "t8", "l1")).toBe(true); // 8 + 1 = 9
    expect(canNest(e, "a", "t7", "l1")).toBe(true); // 7 + 3 = 10
  });
});

describe("setCover / createTask with a cover (task cover)", () => {
  it("setCover masks only cover and writes a copy; undefined removes it", () => {
    const c = cover({ photoId: "p1" });
    const m = setCover(task("t1"), c);
    expect(m.op).toBe(Op.UPDATE);
    expect(paths(m)).toEqual(["cover"]);
    const sent = (m.patch.value as ReturnType<typeof task>).cover;
    expect(sent).toEqual(c);
    expect(sent).not.toBe(c);
    const none = setCover(covered("t1"), undefined);
    expect(paths(none)).toEqual(["cover"]);
    expect((none.patch.value as ReturnType<typeof task>).cover).toBeUndefined();
  });

  it("createTask writes and masks a cover only when given, as a copy", () => {
    const c = cover({ photoId: "p2" });
    const m = createTask({ listId: "l1", title: "x", sortKey: "a", cover: c });
    expect(paths(m)).toContain("cover");
    const sent = (m.patch.value as ReturnType<typeof task>).cover;
    expect(sent).toEqual(c);
    expect(sent).not.toBe(c);
    expect(paths(createTask({ listId: "l1", title: "x", sortKey: "a" }))).not.toContain("cover");
  });
});

describe("reminders (M5c)", () => {
  const startAt = atWallTime(parseIsoDate("2026-11-16"), 600, "Europe/Berlin");
  const timedSchedule = { kind: "timed" as const, startAt, endAt: startAt.add({ minutes: 60 }), tz: "Europe/Berlin" };
  const timedTask = (over: Parameters<typeof task>[1] = {}) =>
    task("t", { scheduleKind: ScheduleKind.TIMED, startAt: ts(1_800_000_000_000), endAt: ts(1_800_003_600_000), tz: "Europe/Berlin", ...over });
  const v = (m: { patch: { value?: unknown } }) => m.patch.value as ReturnType<typeof task>;

  it("createTask with a schedule writes and masks a non-empty list, not an empty one (O3)", () => {
    const m = createTask({ listId: "l1", title: "x", sortKey: "a", schedule: timedSchedule, reminders: [reminder("b15")] });
    expect(paths(m)).toContain("reminders");
    expect(remindersOf(v(m).reminders)).toEqual([reminder("b15")]);
    const none = createTask({ listId: "l1", title: "x", sortKey: "a", schedule: timedSchedule, reminders: [] });
    expect(paths(none)).not.toContain("reminders");
    expect(v(none).reminders).toEqual([]);
  });

  it("createTask without a schedule writes no reminders (O2)", () => {
    const m = createTask({ listId: "l1", title: "x", sortKey: "a", reminders: [reminder("b15")] });
    expect(paths(m)).not.toContain("reminders");
    expect(v(m).reminders).toEqual([]);
  });

  it("createTask writes a list in canonical order and drops an invalid one or one of the other kind", () => {
    const sorted = createTask({ listId: "l1", title: "x", sortKey: "a", schedule: timedSchedule, reminders: [reminder("b0"), reminder("b15")] });
    expect(remindersOf(v(sorted).reminders)).toEqual([reminder("b15"), reminder("b0")]);
    for (const bad of [[reminder("b15"), reminder("b15")], [reminder("b40321")], [reminder("d0m540")]]) {
      const m = createTask({ listId: "l1", title: "x", sortKey: "a", schedule: timedSchedule, reminders: bad });
      expect(paths(m)).not.toContain("reminders");
      expect(v(m).reminders).toEqual([]);
    }
    const allDay = createTask({ listId: "l1", title: "x", sortKey: "a", schedule: { kind: "allDay", start: "2026-11-16", end: "2026-11-16" }, reminders: [reminder("b15")] });
    expect(paths(allDay)).not.toContain("reminders");
  });

  it("setReminders is one UPDATE masking only reminders, in canonical order", () => {
    const m = setReminders(timedTask(), [reminder("b0"), reminder("b15")])!;
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.TASK);
    expect(m.clientMutId).toBe("");
    expect(paths(m)).toEqual(["reminders"]);
    expect(remindersOf(v(m).reminders)).toEqual([reminder("b15"), reminder("b0")]);
    expect(paths(setReminders(timedTask({ reminders: reminders("b15") }), [])!)).toEqual(["reminders"]);
  });

  it("setReminders is null for an unchanged list and for an invalid one", () => {
    const t = timedTask({ reminders: reminders("b15", "b0") });
    expect(setReminders(t, [reminder("b0"), reminder("b15")])).toBeNull();
    expect(setReminders(timedTask(), [])).toBeNull();
    expect(setReminders(timedTask(), [reminder("b15"), reminder("b15")])).toBeNull();
    expect(setReminders(timedTask(), ["b0", "b5", "b10", "b15", "b30", "b60"].map(reminder))).toBeNull();
    expect(setReminders(timedTask(), [reminder("b40321")])).toBeNull();
    // Another kind than the schedule's, or any reminder without a schedule, is refused by the server.
    expect(setReminders(timedTask(), [reminder("d0m540")])).toBeNull();
    expect(setReminders(task("u", { scheduleKind: ScheduleKind.NONE }), [reminder("b15")])).toBeNull();
  });
});
