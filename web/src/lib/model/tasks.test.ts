import { describe, expect, it } from "vitest";
import { ListKind, TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { doneTasks, inboxId, openTasks, subtaskProgress } from "./tasks";
import { list, task, ts } from "../../../test/sync-fixtures";

// The fakes key by the received id, so a selector asking for the wrong list gets nothing.
const listsEngine = (lists: ReturnType<typeof list>[]) => ({
  listsIn: (parentId: string | null) => (parentId === null ? lists : []),
});
const tasksEngine = (tasks: Task[], listId = "l1") => ({
  tasksIn: (id: string) => (id === listId ? tasks : []),
});

describe("inboxId", () => {
  it("is undefined with no lists", () => {
    expect(inboxId(listsEngine([]))).toBeUndefined();
  });

  it("finds the live INBOX among custom lists", () => {
    const e = listsEngine([
      list("c1", { kind: ListKind.CUSTOM }),
      list("inbox", { kind: ListKind.INBOX }),
      list("c2", { kind: ListKind.CUSTOM }),
    ]);
    expect(inboxId(e)).toBe("inbox");
  });

  it("ignores a trashed INBOX", () => {
    const e = listsEngine([list("inbox", { kind: ListKind.INBOX, deletedAt: ts(1000) })]);
    expect(inboxId(e)).toBeUndefined();
  });
});

describe("openTasks", () => {
  it("excludes trashed, subtasks, BACKLOG and DONE, keeping index order (a note has a row: in)", () => {
    const e = tasksEngine([
      task("a", { status: TaskStatus.TODO }),
      task("n", { status: TaskStatus.NOTE }),
      task("trashed", { status: TaskStatus.TODO, deletedAt: ts(1000) }),
      task("sub", { status: TaskStatus.TODO, parentTaskId: "a" }),
      task("backlog", { status: TaskStatus.BACKLOG }),
      task("done", { status: TaskStatus.DONE }),
      task("b", { status: TaskStatus.TODO }),
    ]);
    expect(openTasks(e, "l1").map((t) => t.id)).toEqual(["a", "n", "b"]);
    expect(openTasks(e, "other")).toEqual([]);
  });
});

describe("doneTasks", () => {
  it("keeps only DONE, completedAt descending, no completedAt first, ties by id", () => {
    const e = tasksEngine([
      task("old", { status: TaskStatus.DONE, completedAt: ts(1000) }),
      task("todo", { status: TaskStatus.TODO }),
      task("new", { status: TaskStatus.DONE, completedAt: ts(3000) }),
      task("tie-b", { status: TaskStatus.DONE, completedAt: ts(2000) }),
      task("tie-a", { status: TaskStatus.DONE, completedAt: ts(2000) }),
      task("pending", { status: TaskStatus.DONE }),
      task("gone", { status: TaskStatus.DONE, completedAt: ts(9000), deletedAt: ts(9500) }),
    ]);
    expect(doneTasks(e, "l1").map((t) => t.id)).toEqual(["pending", "new", "tie-a", "tie-b", "old"]);
    expect(doneTasks(e, "other")).toEqual([]);
  });
});

describe("doneTasks: won't do (Won't do 2026-11-22)", () => {
  it("returns the closed tasks, done and won't do, newest closing first", () => {
    const e = tasksEngine([
      task("d1", { status: TaskStatus.DONE, completedAt: ts(1000) }),
      task("w", { status: TaskStatus.WONT_DO, completedAt: ts(2000) }),
      task("todo", { status: TaskStatus.TODO }),
      task("d2", { status: TaskStatus.DONE, completedAt: ts(3000) }),
      task("wsub", { status: TaskStatus.WONT_DO, completedAt: ts(4000), parentTaskId: "d1" }),
    ]);
    expect(doneTasks(e, "l1").map((t) => t.id)).toEqual(["d2", "w", "d1"]);
  });
});

describe("subtaskProgress (UX polish 2)", () => {
  const kids = (tasks: Task[]) => ({ childrenOf: (id: string) => (id === "p" ? tasks : []) });

  it("counts the live direct subtasks and the done ones; undefined without any (or only trashed ones)", () => {
    const e = kids([
      task("a", { status: TaskStatus.DONE }),
      task("b"),
      task("c", { status: TaskStatus.DONE, deletedAt: ts(1) }),
    ]);
    expect(subtaskProgress(e, "p")).toEqual({ done: 1, total: 2 });
    expect(subtaskProgress(e, "other")).toBeUndefined();
    expect(subtaskProgress(kids([task("x", { deletedAt: ts(1) })]), "p")).toBeUndefined();
  });

  it("counts tasks only: a note subtask is in neither number; a parent of notes only has no progress (notes spec §5.2)", () => {
    const e = kids([task("a", { status: TaskStatus.TODO }), task("b", { status: TaskStatus.DONE }), task("n", { status: TaskStatus.NOTE })]);
    expect(subtaskProgress(e, "p")).toEqual({ done: 1, total: 2 });
    expect(subtaskProgress(kids([task("n", { status: TaskStatus.NOTE })]), "p")).toBeUndefined();
  });

  it("a won't-do subtask is in neither number (Won't do 2026-11-22)", () => {
    const e = kids([task("a", { status: TaskStatus.TODO }), task("b", { status: TaskStatus.DONE }), task("w", { status: TaskStatus.WONT_DO })]);
    expect(subtaskProgress(e, "p")).toEqual({ done: 1, total: 2 });
    expect(subtaskProgress(kids([task("w", { status: TaskStatus.WONT_DO })]), "p")).toBeUndefined();
  });
});
