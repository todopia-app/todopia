import { describe, expect, it } from "vitest";
import { fakeEngine } from "../../../test/commands-fixtures";
import { list, task } from "../../../test/sync-fixtures";
import { project } from "./projection";
import { createTask, endSortKey, moveTask, setPriority, trashTask } from "./task";

const base = () =>
  fakeEngine({
    lists: [list("l1"), list("l2", { sortKey: "b" })],
    tasks: [
      task("a", { listId: "l1", sortKey: "a" }),
      task("b", { listId: "l1", sortKey: "b" }),
      task("c", { listId: "l2", sortKey: "a" }),
      task("s", { listId: "l1", parentTaskId: "a", sortKey: "a" }),
    ],
  });

describe("project", () => {
  it("shows the base through until a step is added, and never mutates the base", () => {
    const e = base();
    const p = project(e);
    expect(p.tasks.get("a")).toBe(e.tasks.get("a"));
    expect(p.tasksIn("l1").map((t) => t.id)).toEqual(["a", "s", "b"]);
    p.add([setPriority(e.tasks.get("a")!, 3), createTask({ listId: "l1", title: "n", sortKey: "c" })]);
    expect(e.tasks.get("a")!.priority).toBe(0);
    expect(e.tasksIn("l1")).toHaveLength(3);
    expect(e.calls).toEqual([]);
  });

  it("shows an UPDATE added before (masked fields only) through tasks.get", () => {
    const e = base();
    const p = project(e);
    p.add([setPriority(e.tasks.get("a")!, 3)]);
    const a = p.tasks.get("a")!;
    expect(a.priority).toBe(3);
    expect(a.title).toBe("a");
    expect(a).not.toBe(e.tasks.get("a"));
    expect(p.tasks.has("a")).toBe(true);
    expect(p.tasks.get("zzz")).toBeUndefined();
  });

  it("shows a CREATE in tasksIn(list) and childrenOf(parent) in sort order", () => {
    const e = base();
    const p = project(e);
    const top = createTask({ id: "n1", listId: "l1", title: "n1", sortKey: "aV" });
    const sub = createTask({ id: "n2", listId: "l1", parentTaskId: "a", title: "n2", sortKey: "b" });
    p.add([top, sub]);
    // (sort key, id): a/a, s/a, n1/aV, b/b, n2/b
    expect(p.tasksIn("l1").map((t) => t.id)).toEqual(["a", "s", "n1", "b", "n2"]);
    expect(p.childrenOf("a").map((t) => t.id)).toEqual(["s", "n2"]);
    expect(p.tasks.has("n1")).toBe(true);
    expect(p.tasks.get("n2")!.parentTaskId).toBe("a");
  });

  it("leaves deletedAt set after a DELETE (the row stays in the reads, as in the engine)", () => {
    const e = base();
    const p = project(e);
    p.add([trashTask(e.tasks.get("b")!)]);
    expect(p.tasks.get("b")!.deletedAt).toBeDefined();
    expect(p.tasksIn("l1").find((t) => t.id === "b")!.deletedAt).toBeDefined();
    expect(e.tasks.get("b")!.deletedAt).toBeUndefined();
  });

  it("gives the second copy a key after the first (endSortKey over the projection)", () => {
    const e = base();
    const p = project(e);
    const k1 = endSortKey(p.tasksIn("l2"));
    p.add([createTask({ id: "n1", listId: "l2", title: "n1", sortKey: k1 })]);
    const k2 = endSortKey(p.tasksIn("l2"));
    expect(k2 > k1).toBe(true);
    expect(k1 > "a").toBe(true);
  });

  it("an UPDATE moving a task into L shows it in tasksIn(L) and removes it from its old list", () => {
    const e = base();
    const p = project(e);
    p.add([moveTask(e.tasks.get("b")!, { listId: "l2", parentTaskId: null, sortKey: "b" })]);
    expect(p.tasksIn("l2").map((t) => t.id)).toEqual(["c", "b"]);
    expect(p.tasksIn("l1").map((t) => t.id)).toEqual(["a", "s"]);
    expect(e.tasksIn("l2").map((t) => t.id)).toEqual(["c"]);
  });

  it("an UPDATE moving a task under a parent shows it in childrenOf(p) and drops it from its old parent", () => {
    const e = base();
    const p = project(e);
    p.add([moveTask(e.tasks.get("s")!, { listId: "l1", parentTaskId: "b", sortKey: "a" })]);
    expect(p.childrenOf("b").map((t) => t.id)).toEqual(["s"]);
    expect(p.childrenOf("a")).toEqual([]);
  });

  it("two successive moves to the end of L get increasing keys", () => {
    const e = base();
    const p = project(e);
    const k1 = endSortKey(p.tasksIn("l2"));
    p.add([moveTask(e.tasks.get("a")!, { listId: "l2", parentTaskId: null, sortKey: k1 })]);
    const k2 = endSortKey(p.tasksIn("l2"));
    p.add([moveTask(e.tasks.get("b")!, { listId: "l2", parentTaskId: null, sortKey: k2 })]);
    expect(k2 > k1).toBe(true);
    expect(p.tasksIn("l2").map((t) => t.id)).toEqual(["c", "a", "b"]);
  });

  it("iterates and counts base and created rows, with the overlay in place", () => {
    const e = base();
    const p = project(e);
    p.add([setPriority(e.tasks.get("a")!, 2), createTask({ id: "n1", listId: "l1", title: "n1", sortKey: "z" })]);
    expect(p.tasks.size).toBe(5);
    expect([...p.tasks.keys()].sort()).toEqual(["a", "b", "c", "n1", "s"]);
    expect(p.tasks.get("a")!.priority).toBe(2);
    expect([...p.tasks.values()].find((t) => t.id === "a")!.priority).toBe(2);
    expect([...p.tasks].find(([id]) => id === "n1")![1].title).toBe("n1");
    const seen: string[] = [];
    p.tasks.forEach((t, id) => seen.push(`${id}:${t.id}`));
    expect(seen.sort()).toEqual(["a:a", "b:b", "c:c", "n1:n1", "s:s"]);
  });

  it("keeps every added mutation in order, and passes lists and tags through", () => {
    const e = base();
    const p = project(e);
    const m1 = setPriority(e.tasks.get("a")!, 1);
    const m2 = setPriority(e.tasks.get("a")!, 2);
    p.add([m1]);
    p.add([m2]);
    expect(p.mutations).toEqual([m1, m2]);
    expect(p.tasks.get("a")!.priority).toBe(2);
    expect(p.lists).toBe(e.lists);
    expect(p.tags).toBe(e.tags);
    expect(p.tagsOf("a")).toEqual(e.tagsOf("a"));
  });

  it("keeps reads right when one row changes again between reads (moved in, re-keyed, moved out, trashed)", () => {
    const e = base();
    const p = project(e);
    const read = (l: string) => p.tasksIn(l).map((t) => t.id);
    expect(read("l2")).toEqual(["c"]);
    p.add([moveTask(e.tasks.get("a")!, { listId: "l2", parentTaskId: null, sortKey: "b" })]);
    expect(read("l2")).toEqual(["c", "a"]);
    p.add([moveTask(p.tasks.get("a")!, { listId: "l2", parentTaskId: null, sortKey: "0V" })]);
    expect(read("l2")).toEqual(["a", "c"]);
    p.add([moveTask(p.tasks.get("a")!, { listId: "l1", parentTaskId: null, sortKey: "a" })]);
    expect(read("l2")).toEqual(["c"]);
    expect(read("l1")).toEqual(["a", "s", "b"]);
    p.add([trashTask(p.tasks.get("a")!)]);
    expect(p.tasksIn("l1")[0]!.deletedAt).toBeDefined();
  });

  it("returns an earlier read unchanged by later adds, and the base's own array when nothing touches the key", () => {
    const e = base();
    const p = project(e);
    const l2 = p.tasksIn("l2");
    expect(l2.map((t) => t.id)).toEqual(["c"]);
    p.add([createTask({ id: "n1", listId: "l2", title: "n1", sortKey: "z" })]);
    expect(l2.map((t) => t.id)).toEqual(["c"]);
    expect(p.tasksIn("l2").map((t) => t.id)).toEqual(["c", "n1"]);
    expect(p.tasksIn("l1").map((t) => t.id)).toEqual(["a", "s", "b"]);
    const baseL1 = e.tasksIn("l1");
    expect(baseL1.map((t) => t.id)).toEqual(["a", "s", "b"]);
  });
});
