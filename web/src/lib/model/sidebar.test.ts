import { describe, expect, it } from "vitest";
import { ListKind, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { hiddenInSidebar, listFacts, placeable, priorityKey, scheduledIds, shownOpen, sidebarRows as buildRows, tagGroupKey, underNote, type Row, type SidebarRowsOptions } from "./sidebar";
import { fakeEngine } from "../../../test/commands-fixtures";
import { list, tag, task, taskTag, ts } from "../../../test/sync-fixtures";

const inbox = list("inbox", { kind: ListKind.INBOX, sortKey: "a0", color: "green" });
const todo = (id: string, listId: string, sortKey: string, over: Parameters<typeof task>[1] = {}) =>
  task(id, { listId, sortKey, status: TaskStatus.TODO, ...over });
const done = (id: string, listId: string, sortKey: string, ms: number, over: Parameters<typeof task>[1] = {}) =>
  task(id, { listId, sortKey, status: TaskStatus.DONE, completedAt: ts(ms), ...over });

// The tests below were written with closed subtasks hidden (before owner 2026-11-24 made showing them the default):
// they keep that mode, and "closed subtasks shown" below covers the default.
const opts = (o: Partial<SidebarRowsOptions> = {}): SidebarRowsOptions => ({
  groupBy: "list",
  collapsed: new Set(),
  doneOpen: new Set(),
  lingering: new Set(),
  hideCompletedSubtasks: true,
  ...o,
});
const keys = (rows: Row[]) => rows.map((r) => r.key);
const isAdd = (r: Row) => r.kind === "add-task" || r.kind === "task-draft";
/** The rows without the add rows and task drafts: the tests of everything else do not mention them (see "add-task rows"). */
// The fixtures complete tasks at a few thousand ms: the clock stands at 0, inside the Completed window.
const early = { now: () => 0 };
const sidebarRows = (e: Parameters<typeof buildRows>[0], o: SidebarRowsOptions) => buildRows(e, o, early).filter((r) => !isAdd(r));
const withAdd = (e: Parameters<typeof buildRows>[0], o: SidebarRowsOptions) => buildRows(e, o, early);

describe("sidebarRows, list mode", () => {
  it("shows the Inbox first, then lists depth-first with their open tasks", () => {
    const e = fakeEngine({
      lists: [
        inbox,
        list("work", { sortKey: "b", color: "red" }),
        list("deep", { parentId: "work", sortKey: "a" }),
        list("home", { sortKey: "c", color: "teal" }),
      ],
      tasks: [
        todo("t1", "inbox", "a"),
        todo("t2", "work", "b"),
        todo("t3", "work", "a"),
        todo("t4", "deep", "a"),
        todo("t5", "home", "a"),
      ],
    });
    const rows = sidebarRows(e, opts());
    expect(keys(rows)).toEqual([
      "l:inbox", "t:t1",
      "l:work", "t:t3", "t:t2",
      "l:deep", "t:t4",
      "l:home", "t:t5",
      "new-list",
    ]);
    expect(rows[0]).toEqual({ kind: "list", key: "l:inbox", id: "inbox", depth: 1, inbox: true, collapsed: false, openCount: 1, topCount: 1, hue: "green" });
    expect(rows[2]).toMatchObject({ kind: "list", id: "work", depth: 1, inbox: false, openCount: 2, hue: "red" });
    expect(rows[5]).toMatchObject({ kind: "list", id: "deep", depth: 2, openCount: 1, hue: "neutral" });
    expect(rows[7]).toMatchObject({ id: "home", hue: "neutral" });
    expect(rows[1]).toEqual({ kind: "task", key: "t:t1", id: "t1", depth: 1, parent: "inbox", done: false, lingering: false, hasChildren: false, collapsed: false });
    expect(rows[6]).toMatchObject({ kind: "task", id: "t4", depth: 2, parent: "deep" });
  });

  it("hides the tasks and sublists of a collapsed list", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" }), list("deep", { parentId: "work" })],
      tasks: [todo("t1", "work", "a"), todo("t2", "deep", "a")],
    });
    const rows = sidebarRows(e, opts({ collapsed: new Set(["work"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "new-list"]);
    expect(rows[1]).toMatchObject({ collapsed: true, openCount: 1 });
  });

  it("skips trashed lists with their subtrees and trashed tasks", () => {
    const e = fakeEngine({
      lists: [
        inbox,
        list("gone", { sortKey: "b", deletedAt: ts(1) }),
        list("under", { parentId: "gone" }),
        list("ok", { sortKey: "c" }),
      ],
      tasks: [
        todo("t1", "ok", "a"),
        todo("t2", "ok", "b", { deletedAt: ts(1) }),
        todo("t3", "ok", "c", { parentTaskId: "t1" }),
        todo("t4", "under", "a"),
      ],
    });
    expect(keys(sidebarRows(e, opts()))).toEqual(["l:inbox", "l:ok", "t:t1", "t:t3", "new-list"]);
  });

  it("lists the Inbox once", () => {
    const e = fakeEngine({ lists: [inbox, list("a", { sortKey: "b" })] });
    expect(keys(sidebarRows(e, opts())).filter((k) => k === "l:inbox")).toHaveLength(1);
  });

  it("has a done-toggle only when the list has done tasks, with the done rows only when open", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [
        todo("t1", "work", "a"),
        done("d1", "work", "b", 1000),
        done("d2", "work", "c", 2000),
        done("d3", "work", "d", 500, { deletedAt: ts(1) }),
      ],
    });
    const closed = sidebarRows(e, opts());
    expect(keys(closed)).toEqual(["l:inbox", "l:work", "t:t1", "d:work", "new-list"]);
    expect(closed[3]).toEqual({ kind: "done-toggle", key: "d:work", listId: "work", depth: 1, count: 2, open: false });

    const open = sidebarRows(e, opts({ doneOpen: new Set(["work"]) }));
    expect(keys(open)).toEqual(["l:inbox", "l:work", "t:t1", "d:work", "t:d2", "t:d1", "new-list"]);
    expect(open[3]).toMatchObject({ open: true, count: 2 });
    expect(open[4]).toEqual({ kind: "task", key: "t:d2", id: "d2", depth: 1, parent: "work", done: true, lingering: false, hasChildren: false, collapsed: false });
  });

  it("hideCompleted drops the Completed row and its done rows, open or not", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [todo("t1", "work", "a"), done("d1", "work", "b", 1000), done("d2", "work", "c", 2000)],
    });
    const rows = sidebarRows(e, opts({ doneOpen: new Set(["work"]), hideCompleted: true }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "t:t1", "new-list"]);
    expect(rows[1]).toMatchObject({ openCount: 1 });
  });

  it("hideCompleted keeps a lingering done task in place", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [todo("a", "work", "a"), done("b", "work", "b", 5000), done("d", "work", "d", 1000)],
    });
    const rows = sidebarRows(e, opts({ lingering: new Set(["b"]), doneOpen: new Set(["work"]), hideCompleted: true }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "t:a", "t:b", "new-list"]);
  });

  it("a list of only done tasks keeps its list row and add row under hideCompleted", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [done("d1", "work", "a", 1000)],
    });
    const rows = buildRows(e, opts({ hideCompleted: true }), early); // with the add rows
    expect(rows.find((r) => r.kind === "list" && r.id === "work")).toMatchObject({ openCount: 0 });
    expect(rows.some((r) => r.kind === "add-task" && r.group.by === "list" && r.group.listId === "work")).toBe(true);
    expect(rows.some((r) => r.kind === "done-toggle")).toBe(false);
  });

  it("keeps a lingering task in its open position, out of the done rows and of openCount", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [
        todo("a", "work", "a"),
        done("b", "work", "b", 5000),
        todo("c", "work", "c"),
        done("d", "work", "d", 1000),
      ],
    });
    const rows = sidebarRows(e, opts({ lingering: new Set(["b"]), doneOpen: new Set(["work"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "t:a", "t:b", "t:c", "d:work", "t:d", "new-list"]);
    expect(rows[1]).toMatchObject({ openCount: 2 });
    expect(rows[3]).toMatchObject({ id: "b", done: true, lingering: true });
    expect(rows[5]).toMatchObject({ count: 1 });
  });

  it("shows a lingering id once when it is open again, and not at all when it was deleted", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [todo("a", "work", "a"), todo("b", "work", "b"), done("c", "work", "c", 1, { deletedAt: ts(2) })],
    });
    const rows = sidebarRows(e, opts({ lingering: new Set(["b", "c"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "t:a", "t:b", "new-list"]);
    expect(rows[3]).toMatchObject({ done: false, lingering: false });
    expect(rows[1]).toMatchObject({ openCount: 2 });
  });

  it("places the draft row under its parent list, after the sublists, and at top level before new-list", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" }), list("deep", { parentId: "work" }), list("home", { sortKey: "c" })],
    });
    const under = sidebarRows(e, opts({ draft: { list: { parentId: "work" } } }));
    expect(keys(under)).toEqual(["l:inbox", "l:work", "l:deep", "draft", "l:home", "new-list"]);
    expect(under[3]).toEqual({ kind: "list-draft", key: "draft", parentId: "work", depth: 2 });

    const top = sidebarRows(e, opts({ draft: { list: { parentId: null } } }));
    expect(keys(top)).toEqual(["l:inbox", "l:work", "l:deep", "l:home", "draft", "new-list"]);
    expect(top.at(-2)).toEqual({ kind: "list-draft", key: "draft", parentId: null, depth: 1 });
  });

  it("does not show the draft of a collapsed parent", () => {
    const e = fakeEngine({ lists: [inbox, list("work", { sortKey: "b" })] });
    const rows = sidebarRows(e, opts({ draft: { list: { parentId: "work" } }, collapsed: new Set(["work"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "new-list"]);
  });

  it("returns without throwing on a cycle in the lists (a pending move over a remote one)", () => {
    const e = fakeEngine({
      lists: [
        inbox,
        list("x", { parentId: "y" }),
        list("y", { parentId: "x" }),
        list("ok", { sortKey: "c" }),
      ],
      tasks: [todo("t1", "ok", "a")],
    });
    const rows = sidebarRows(e, opts());
    expect(keys(rows)).toEqual(["l:inbox", "l:ok", "t:t1", "new-list"]);
  });

  it("walks a cycle that hangs under a reachable list once", () => {
    const e = fakeEngine({
      lists: [inbox, list("a", { sortKey: "b" }), list("b", { parentId: "a" }), list("c", { parentId: "b" })],
    });
    // simulate a pending local move of "a" under "c" over the confirmed tree
    e.lists.set("a", list("a", { sortKey: "b", parentId: "c" }));
    expect(() => sidebarRows(e, opts())).not.toThrow();
  });
});

describe("sidebarRows, list mode subtask tree", () => {
  // work: a (a2 (a2x), a1), b, in sort-key order; home: h
  const tree = (more: ReturnType<typeof task>[] = []) =>
    fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" }), list("home", { sortKey: "c" })],
      tasks: [
        todo("a", "work", "a"),
        todo("b", "work", "b"),
        todo("a1", "work", "b", { parentTaskId: "a" }),
        todo("a2", "work", "a", { parentTaskId: "a" }),
        todo("a2x", "work", "a", { parentTaskId: "a2" }),
        todo("h", "home", "a"),
        ...more,
      ],
    });

  it("puts open children after their parent, depth-first by sort key, one level deeper", () => {
    const rows = sidebarRows(tree(), opts());
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "t:a", "t:a2", "t:a2x", "t:a1", "t:b", "l:home", "t:h", "new-list"]);
    expect(rows[1]).toMatchObject({ openCount: 2 }); // top-level tasks only
    expect(rows[2]).toEqual({ kind: "task", key: "t:a", id: "a", depth: 1, parent: "work", done: false, lingering: false, hasChildren: true, collapsed: false });
    expect(rows[3]).toMatchObject({ id: "a2", depth: 2, parent: "work", hasChildren: true });
    expect(rows[4]).toMatchObject({ id: "a2x", depth: 3, parent: "work", hasChildren: false });
    expect(rows[5]).toMatchObject({ id: "a1", depth: 2, hasChildren: false });
    expect(rows[6]).toMatchObject({ id: "b", depth: 1, hasChildren: false });
  });

  it("nests under the list's depth", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" }), list("deep", { parentId: "work" })],
      tasks: [todo("p", "deep", "a"), todo("c", "deep", "a", { parentTaskId: "p" })],
    });
    const rows = sidebarRows(e, opts());
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "l:deep", "t:p", "t:c", "new-list"]);
    expect(rows[3]).toMatchObject({ depth: 2 });
    expect(rows[4]).toMatchObject({ depth: 3, parent: "deep" });
  });

  it("a collapsed task hides its whole subtree; a collapsed leaf id changes nothing", () => {
    const e = tree();
    const inner = sidebarRows(e, opts({ collapsed: new Set(["a2"]) }));
    expect(keys(inner)).toEqual(["l:inbox", "l:work", "t:a", "t:a2", "t:a1", "t:b", "l:home", "t:h", "new-list"]);
    expect(inner[3]).toMatchObject({ id: "a2", collapsed: true, hasChildren: true });
    expect(inner[2]).toMatchObject({ id: "a", collapsed: false });
    const outer = sidebarRows(e, opts({ collapsed: new Set(["a", "a2"]) }));
    expect(keys(outer)).toEqual(["l:inbox", "l:work", "t:a", "t:b", "l:home", "t:h", "new-list"]);
    expect(outer[2]).toMatchObject({ collapsed: true });
    const leaf = sidebarRows(e, opts({ collapsed: new Set(["b"]) }));
    expect(leaf.find((r) => r.key === "t:b")).toMatchObject({ collapsed: false, hasChildren: false });
  });

  it("hides done subtasks and what hangs under them; hasChildren counts open children", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [
        todo("p", "work", "a"),
        done("c1", "work", "a", 1, { parentTaskId: "p" }),
        todo("c1x", "work", "a", { parentTaskId: "c1" }),
        todo("q", "work", "b"),
        todo("q1", "work", "a", { parentTaskId: "q" }),
        done("q2", "work", "b", 2, { parentTaskId: "q" }),
      ],
    });
    const rows = sidebarRows(e, opts({ doneOpen: new Set(["work"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "t:p", "t:q", "t:q1", "new-list"]);
    expect(rows[2]).toMatchObject({ id: "p", hasChildren: false });
    expect(rows[3]).toMatchObject({ id: "q", hasChildren: true });
  });

  it("closed subtasks shown (the default, owner 2026-11-24): in place under an open parent, with what hangs under them; hasChildren counts them", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [
        todo("p", "work", "a"),
        done("c1", "work", "a", 1, { parentTaskId: "p" }),
        todo("c1x", "work", "a", { parentTaskId: "c1" }),
        todo("q", "work", "b"),
        todo("q1", "work", "a", { parentTaskId: "q" }),
        done("q2", "work", "b", 2, { parentTaskId: "q" }),
      ],
    });
    const rows = sidebarRows(e, opts({ hideCompletedSubtasks: undefined }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "t:p", "t:c1", "t:c1x", "t:q", "t:q1", "t:q2", "new-list"]);
    expect(rows[2]).toMatchObject({ id: "p", hasChildren: true });
    expect(rows[3]).toMatchObject({ id: "c1", depth: 2, done: true, lingering: false });
    expect(rows[7]).toMatchObject({ id: "q2", done: true });
    // The list counts its open top-level tasks only, closed subtasks or not; a hidden one is back under "hide".
    expect(rows[1]).toMatchObject({ openCount: 2 });
    expect(keys(sidebarRows(e, opts({ hideCompletedSubtasks: true })))).toEqual(["l:inbox", "l:work", "t:p", "t:q", "t:q1", "new-list"]);
  });

  it("closed subtasks shown: a done parent still sits in Completed without its children", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [done("p", "work", "b", 5), done("c", "work", "a", 5, { parentTaskId: "p" })],
    });
    const rows = sidebarRows(e, opts({ hideCompletedSubtasks: false, doneOpen: new Set(["work"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "d:work", "t:p", "new-list"]);
  });

  it("shows a done parent in Completed without its children, which count nowhere", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [
        todo("o", "work", "a"),
        done("p", "work", "b", 5),
        todo("c", "work", "a", { parentTaskId: "p" }),
        done("c2", "work", "b", 6, { parentTaskId: "p" }),
      ],
    });
    const rows = sidebarRows(e, opts({ doneOpen: new Set(["work"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "t:o", "d:work", "t:p", "new-list"]);
    expect(rows[1]).toMatchObject({ openCount: 1 });
    expect(rows[3]).toMatchObject({ count: 1 });
    expect(rows[4]).toEqual({ kind: "task", key: "t:p", id: "p", depth: 1, parent: "work", done: true, lingering: false, hasChildren: false, collapsed: false });
  });

  it("a lingering subtask stays in place; a lingering parent keeps its lingering subtree", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [
        todo("a", "work", "a"),
        done("a1", "work", "a", 5, { parentTaskId: "a" }),
        todo("a2", "work", "b", { parentTaskId: "a" }),
        done("a3", "work", "c", 4, { parentTaskId: "a" }),
        done("p", "work", "b", 6),
        done("p1", "work", "a", 6, { parentTaskId: "p" }),
        done("p0", "work", "b", 1, { parentTaskId: "p" }),
      ],
    });
    const rows = sidebarRows(e, opts({ lingering: new Set(["a1", "p", "p1"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "t:a", "t:a1", "t:a2", "t:p", "t:p1", "new-list"]);
    expect(rows[3]).toMatchObject({ id: "a1", depth: 2, done: true, lingering: true });
    expect(rows[5]).toMatchObject({ id: "p", done: true, lingering: true, hasChildren: true });
    expect(rows[6]).toMatchObject({ id: "p1", depth: 2, done: true, lingering: true });
    expect(rows[1]).toMatchObject({ openCount: 1 });
  });

  it("hides trashed subtasks and the subtree of a trashed parent", () => {
    const e = tree([
      todo("x", "work", "c", { deletedAt: ts(1) }),
      todo("x1", "work", "a", { parentTaskId: "x" }),
      todo("b1", "work", "a", { parentTaskId: "b", deletedAt: ts(1) }),
    ]);
    const rows = sidebarRows(e, opts());
    expect(keys(rows)).toEqual(["l:inbox", "l:work", "t:a", "t:a2", "t:a2x", "t:a1", "t:b", "l:home", "t:h", "new-list"]);
    expect(rows[6]).toMatchObject({ id: "b", hasChildren: false });
  });

  it("returns on a cycle in the parent links (a pending move over a remote one)", () => {
    const e = tree([todo("y", "work", "c", { parentTaskId: "z" }), todo("z", "work", "d", { parentTaskId: "y" })]);
    expect(keys(sidebarRows(e, opts()))).toEqual(["l:inbox", "l:work", "t:a", "t:a2", "t:a2x", "t:a1", "t:b", "l:home", "t:h", "new-list"]);
  });

  it("Priority mode stays flat: top-level tasks only, without children", () => {
    const rows = sidebarRows(tree(), opts({ groupBy: "priority" }));
    expect(keys(rows)).toEqual(["g:p3", "g:p2", "g:p1", "g:p0", "t:a", "t:b", "t:h"]);
    expect(rows[4]).toMatchObject({ id: "a", depth: 1, hasChildren: false, collapsed: false });
    const collapsed = sidebarRows(tree(), opts({ groupBy: "priority", collapsed: new Set(["a"]) }));
    expect(collapsed[4]).toMatchObject({ id: "a", collapsed: false });
  });
});

describe("sidebarRows, priority mode", () => {
  const e = () =>
    fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" }), list("deep", { parentId: "work" }), list("gone", { sortKey: "c", deletedAt: ts(1) })],
      tasks: [
        todo("t1", "inbox", "a", { priority: 3 }),
        todo("t2", "work", "b", { priority: 3 }),
        todo("t3", "work", "a", { priority: 3 }),
        todo("t4", "deep", "a", { priority: 3 }),
        todo("t5", "deep", "b", { priority: 1 }),
        todo("t6", "gone", "a", { priority: 3 }),
        todo("t7", "work", "c", { priority: 3, parentTaskId: "t2" }),
        done("d1", "work", "d", 1, { priority: 3 }),
        todo("t8", "work", "e", { priority: 0 }),
      ],
    });

  it("shows four groups High to None, even empty, with tasks across lists in tree order", () => {
    const rows = sidebarRows(e(), opts({ groupBy: "priority" }));
    expect(keys(rows)).toEqual([
      "g:p3", "t:t1", "t:t3", "t:t2", "t:t4",
      "g:p2",
      "g:p1", "t:t5",
      "g:p0", "t:t8",
    ]);
    expect(rows[0]).toEqual({ kind: "group", key: "g:p3", group: { by: "priority", priority: 3 }, collapsed: false, openCount: 4 });
    expect(rows[5]).toEqual({ kind: "group", key: "g:p2", group: { by: "priority", priority: 2 }, collapsed: false, openCount: 0 });
    expect(rows[1]).toEqual({ kind: "task", key: "t:t1", id: "t1", depth: 1, parent: "p3", done: false, lingering: false, hasChildren: false, collapsed: false });
  });

  it("hides the tasks of a collapsed group, keeps its count, and ignores list collapse and draft", () => {
    const rows = sidebarRows(
      e(),
      opts({ groupBy: "priority", collapsed: new Set(["p3", "work"]), draft: { list: { parentId: null } } }),
    );
    expect(keys(rows)).toEqual(["g:p3", "g:p2", "g:p1", "t:t5", "g:p0", "t:t8"]);
    expect(rows[0]).toMatchObject({ collapsed: true, openCount: 4 });
  });

  it("keeps a lingering task in its group, out of the group's open count", () => {
    const eng = fakeEngine({
      lists: [inbox],
      tasks: [
        todo("a", "inbox", "a", { priority: 2 }),
        done("b", "inbox", "b", 5000, { priority: 2 }),
        todo("c", "inbox", "c", { priority: 2 }),
        done("d", "inbox", "d", 1000, { priority: 2 }),
      ],
    });
    const rows = sidebarRows(eng, opts({ groupBy: "priority", lingering: new Set(["b"]) }));
    expect(keys(rows)).toEqual(["g:p3", "g:p2", "t:a", "t:b", "t:c", "g:p1", "g:p0"]);
    expect(rows[1]).toMatchObject({ openCount: 2 });
    expect(rows[3]).toEqual({ kind: "task", key: "t:b", id: "b", depth: 1, parent: "p2", done: true, lingering: true, hasChildren: false, collapsed: false });
  });

  it("is fine on an empty store", () => {
    const rows = sidebarRows(fakeEngine(), opts({ groupBy: "priority" }));
    expect(keys(rows)).toEqual(["g:p3", "g:p2", "g:p1", "g:p0"]);
  });

  it("survives a list cycle", () => {
    const eng = fakeEngine({
      lists: [inbox, list("x", { parentId: "y" }), list("y", { parentId: "x" })],
      tasks: [todo("t1", "inbox", "a", { priority: 2 })],
    });
    expect(keys(sidebarRows(eng, opts({ groupBy: "priority" })))).toEqual(["g:p3", "g:p2", "t:t1", "g:p1", "g:p0"]);
  });
});

describe("priorityKey", () => {
  it("is p<n>", () => {
    expect(priorityKey(3)).toBe("p3");
    expect(priorityKey(0)).toBe("p0");
  });
});

describe("sidebarRows, tag mode", () => {
  // Tags: "work" (g1), "Home" (g2), "alpha" (g4, unused), "zzz" (g3, trashed). Alphabetical by
  // localeCompare: alpha, Home, work; then "No tags".
  const e = () =>
    fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tags: [
        tag("g1", { name: "work" }),
        tag("g2", { name: "Home" }),
        tag("g3", { name: "zzz", deletedAt: ts(1) }),
        tag("g4", { name: "alpha" }),
      ],
      tasks: [
        todo("t1", "inbox", "a"),
        todo("t2", "work", "a"),
        todo("t3", "inbox", "c"),
        todo("t4", "inbox", "b"),
        todo("t5", "inbox", "d", { deletedAt: ts(1) }),
        todo("t6", "inbox", "a", { parentTaskId: "t1" }),
        done("d1", "inbox", "e", 1),
        done("d2", "work", "b", 2),
      ],
      taskTags: [
        taskTag("t1", "g1"),
        taskTag("t1", "g2"),
        taskTag("t2", "g1"),
        taskTag("t4", "g3"),
        taskTag("t5", "g1"),
        taskTag("t6", "g1"),
        taskTag("d1", "g1"),
        taskTag("d2", "g2"),
        taskTag("t3", "gone"),
      ],
    });

  it("one group per live tag, alphabetical, then No tags; open top-level tasks in tree order", () => {
    const rows = sidebarRows(e(), opts({ groupBy: "tag" }));
    expect(keys(rows)).toEqual([
      "g:t:g4",
      "g:t:g2", "t:g2:t1",
      "g:t:g1", "t:g1:t1", "t:g1:t2",
      "g:t:none", "t:none:t4", "t:none:t3",
    ]);
    expect(rows[0]).toEqual({ kind: "group", key: "g:t:g4", group: { by: "tag", tagId: "g4" }, collapsed: false, openCount: 0 });
    expect(rows[3]).toEqual({ kind: "group", key: "g:t:g1", group: { by: "tag", tagId: "g1" }, collapsed: false, openCount: 2 });
    expect(rows[6]).toEqual({ kind: "group", key: "g:t:none", group: { by: "tag", tagId: null }, collapsed: false, openCount: 2 });
    expect(rows[4]).toEqual({ kind: "task", key: "t:g1:t1", id: "t1", depth: 1, parent: "t:g1", done: false, lingering: false, hasChildren: false, collapsed: false });
    expect(rows[7]).toMatchObject({ id: "t4", parent: "t:none" });
  });

  it("a task with two tags shows twice, and every row key is unique", () => {
    const rows = sidebarRows(e(), opts({ groupBy: "tag" }));
    expect(rows.filter((r) => r.kind === "task" && r.id === "t1")).toHaveLength(2);
    expect(new Set(keys(rows)).size).toBe(rows.length);
  });

  it("hides trashed tags (their tasks go to No tags when nothing else is left), trashed tasks and subtasks", () => {
    const rows = sidebarRows(e(), opts({ groupBy: "tag" }));
    expect(keys(rows).some((k) => k.includes("g3"))).toBe(false);
    expect(rows.some((r) => r.kind === "task" && (r.id === "t5" || r.id === "t6"))).toBe(false);
  });

  it("collapses a group by t:<id> or t:none, keeping its count; list and task ids are ignored", () => {
    const rows = sidebarRows(e(), opts({ groupBy: "tag", collapsed: new Set(["t:g1", "t:none", "work", "t1"]) }));
    expect(keys(rows)).toEqual(["g:t:g4", "g:t:g2", "t:g2:t1", "g:t:g1", "g:t:none"]);
    expect(rows[3]).toMatchObject({ collapsed: true, openCount: 2 });
    expect(rows[4]).toMatchObject({ collapsed: true, openCount: 2 });
  });

  it("keeps a lingering task in each of its groups, out of the open counts", () => {
    const rows = sidebarRows(e(), opts({ groupBy: "tag", lingering: new Set(["d1"]) }));
    expect(keys(rows)).toEqual([
      "g:t:g4",
      "g:t:g2", "t:g2:t1",
      "g:t:g1", "t:g1:t1", "t:g1:d1", "t:g1:t2",
      "g:t:none", "t:none:t4", "t:none:t3",
    ]);
    expect(rows[3]).toMatchObject({ openCount: 2 });
    expect(rows[5]).toMatchObject({ id: "d1", done: true, lingering: true, parent: "t:g1" });
  });

  it("has only No tags without tags, and ignores the draft", () => {
    const eng = fakeEngine({ lists: [inbox], tasks: [todo("t1", "inbox", "a")] });
    expect(keys(sidebarRows(eng, opts({ groupBy: "tag", draft: { list: { parentId: null } } })))).toEqual(["g:t:none", "t:none:t1"]);
  });
});

describe("tagGroupKey", () => {
  it("is t:<id>, or t:none for No tags", () => {
    expect(tagGroupKey("g1")).toBe("t:g1");
    expect(tagGroupKey(null)).toBe("t:none");
  });
});

describe("sidebarRows, add-task rows", () => {
  const add = (key: string, group: Extract<Row, { kind: "add-task" }>["group"], depth: number, empty: boolean): Row => ({ kind: "add-task", key, group, depth, empty });

  it("List mode: one after every expanded list's open tasks (subtree included), before Completed", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" }), list("deep", { parentId: "work" })],
      tasks: [todo("t1", "work", "a"), todo("t2", "work", "a", { parentTaskId: "t1" }), done("d1", "work", "b", 1000)],
    });
    const rows = withAdd(e, opts());
    expect(keys(rows)).toEqual(["l:inbox", "a:inbox", "l:work", "t:t1", "t:t2", "a:work", "d:work", "l:deep", "a:deep", "new-list"]);
    expect(rows[1]).toEqual(add("a:inbox", { by: "list", listId: "inbox" }, 1, true));
    expect(rows[5]).toEqual(add("a:work", { by: "list", listId: "work" }, 1, false));
    expect(rows[8]).toEqual(add("a:deep", { by: "list", listId: "deep" }, 2, true));
  });

  it("List mode: none in a collapsed list; one after a collapsed task's row; a lingering task alone leaves the list empty", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [todo("t1", "work", "a"), todo("t2", "work", "a", { parentTaskId: "t1" }), done("d1", "inbox", "a", 5000)],
    });
    expect(keys(withAdd(e, opts({ collapsed: new Set(["work"]) })))).toEqual(["l:inbox", "a:inbox", "d:inbox", "l:work", "new-list"]);
    expect(keys(withAdd(e, opts({ collapsed: new Set(["t1"]) })))).toEqual(["l:inbox", "a:inbox", "d:inbox", "l:work", "t:t1", "a:work", "new-list"]);
    const lingering = withAdd(e, opts({ lingering: new Set(["d1"]) }));
    expect(keys(lingering)).toEqual(["l:inbox", "t:d1", "a:inbox", "l:work", "t:t1", "t:t2", "a:work", "new-list"]);
    expect(lingering[2]).toMatchObject({ kind: "add-task", empty: true });
  });

  it("Priority mode: one at the end of every expanded group, empty groups included", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("t1", "inbox", "a", { priority: 2 }), todo("t2", "inbox", "b", { priority: 0 })] });
    const rows = withAdd(e, opts({ groupBy: "priority" }));
    expect(keys(rows)).toEqual(["g:p3", "a:p3", "g:p2", "t:t1", "a:p2", "g:p1", "a:p1", "g:p0", "t:t2", "a:p0"]);
    expect(rows[1]).toEqual(add("a:p3", { by: "priority", priority: 3 }, 1, true));
    expect(rows[4]).toEqual(add("a:p2", { by: "priority", priority: 2 }, 1, false));
    const collapsed = withAdd(e, opts({ groupBy: "priority", collapsed: new Set(["p2"]) }));
    expect(keys(collapsed)).toEqual(["g:p3", "a:p3", "g:p2", "g:p1", "a:p1", "g:p0", "t:t2", "a:p0"]);
  });

  it("Tag mode: one at the end of every expanded tag group and of No tags", () => {
    const e = fakeEngine({
      lists: [inbox],
      tags: [tag("g1", { name: "work" }), tag("g2", { name: "alpha" })],
      tasks: [todo("t1", "inbox", "a"), todo("t2", "inbox", "b")],
      taskTags: [taskTag("t1", "g1")],
    });
    const rows = withAdd(e, opts({ groupBy: "tag" }));
    expect(keys(rows)).toEqual(["g:t:g2", "a:t:g2", "g:t:g1", "t:g1:t1", "a:t:g1", "g:t:none", "t:none:t2", "a:t:none"]);
    expect(rows[1]).toEqual(add("a:t:g2", { by: "tag", tagId: "g2" }, 1, true));
    expect(rows[4]).toEqual(add("a:t:g1", { by: "tag", tagId: "g1" }, 1, false));
    expect(rows[7]).toEqual(add("a:t:none", { by: "tag", tagId: null }, 1, false));
    expect(keys(withAdd(e, opts({ groupBy: "tag", collapsed: new Set(["t:g1", "t:none"]) })))).toEqual(["g:t:g2", "a:t:g2", "g:t:g1", "g:t:none"]);
  });

  it("every row key stays unique with add rows, drafts and done toggles", () => {
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [todo("t1", "work", "a"), done("d1", "work", "b", 1000)],
      tags: [tag("g1", { name: "work" })],
      taskTags: [taskTag("t1", "g1")],
    });
    const draft = { task: { by: "list", listId: "work" } } as const;
    for (const groupBy of ["list", "priority", "tag"] as const) {
      const rows = withAdd(e, opts({ groupBy, doneOpen: new Set(["work"]), draft }));
      expect(new Set(keys(rows)).size, groupBy).toBe(rows.length);
    }
  });
});

describe("sidebarRows, task drafts", () => {
  const e = () =>
    fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tags: [tag("g1", { name: "work" })],
      tasks: [todo("t1", "work", "a", { priority: 3 }), done("d1", "work", "b", 1000)],
      taskTags: [taskTag("t1", "g1")],
    });

  it("a draft replaces its group's add row, with the group's depth", () => {
    const rows = withAdd(e(), opts({ doneOpen: new Set(["work"]), draft: { task: { by: "list", listId: "work" } } }));
    expect(keys(rows)).toEqual(["l:inbox", "a:inbox", "l:work", "t:t1", "n:work", "d:work", "t:d1", "new-list"]);
    expect(rows[4]).toEqual({ kind: "task-draft", key: "n:work", group: { by: "list", listId: "work" }, depth: 1 });
  });

  it("works in Priority and Tag mode, for No tags too", () => {
    const p = withAdd(e(), opts({ groupBy: "priority", draft: { task: { by: "priority", priority: 3 } } }));
    expect(keys(p)).toEqual(["g:p3", "t:t1", "n:p3", "g:p2", "a:p2", "g:p1", "a:p1", "g:p0", "a:p0"]);
    const t = withAdd(e(), opts({ groupBy: "tag", draft: { task: { by: "tag", tagId: null } } }));
    expect(keys(t)).toEqual(["g:t:g1", "t:g1:t1", "a:t:g1", "g:t:none", "n:t:none"]);
    expect(t.at(-1)).toEqual({ kind: "task-draft", key: "n:t:none", group: { by: "tag", tagId: null }, depth: 1 });
  });

  it("shows nothing for a collapsed group or a group of another mode, and the add rows stay", () => {
    expect(keys(withAdd(e(), opts({ collapsed: new Set(["work"]), draft: { task: { by: "list", listId: "work" } } })))).toEqual(["l:inbox", "a:inbox", "l:work", "new-list"]);
    expect(keys(withAdd(e(), opts({ draft: { task: { by: "priority", priority: 3 } } })))).toEqual(["l:inbox", "a:inbox", "l:work", "t:t1", "a:work", "d:work", "new-list"]);
  });

  it("a list draft and a task draft are one option: the list draft leaves every add row", () => {
    const rows = withAdd(e(), opts({ draft: { list: { parentId: null } } }));
    expect(keys(rows)).toEqual(["l:inbox", "a:inbox", "l:work", "t:t1", "a:work", "d:work", "draft", "new-list"]);
  });
});

describe("sidebarRows, a list's top draft (UX polish 4, the list row's +)", () => {
  const e = () =>
    fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" }), list("deep", { parentId: "work" })],
      tasks: [todo("t1", "work", "a"), done("d1", "work", "b", 1000), todo("x1", "deep", "a")],
    });
  const top = (listId: string) => ({ task: { by: "list", listId } as const, top: true } as const);

  it("comes right after the list row, keyed o:<listId>, at the list's depth; the list's add row stays", () => {
    const rows = withAdd(e(), opts({ draft: top("work") }));
    expect(keys(rows)).toEqual(["l:inbox", "a:inbox", "l:work", "o:work", "t:t1", "a:work", "d:work", "l:deep", "t:x1", "a:deep", "new-list"]);
    expect(rows[3]).toEqual({ kind: "task-draft", key: "o:work", group: { by: "list", listId: "work" }, depth: 1 });
    const deep = withAdd(e(), opts({ draft: top("deep") }));
    expect(keys(deep).slice(6, 9)).toEqual(["l:deep", "o:deep", "t:x1"]);
    expect(deep[7]).toMatchObject({ key: "o:deep", depth: 2 });
    expect(new Set(keys(rows)).size).toBe(rows.length);
  });

  it("an empty list gets it before its add row", () => {
    const empty = fakeEngine({ lists: [inbox] });
    expect(keys(withAdd(empty, opts({ draft: top("inbox") })))).toEqual(["l:inbox", "o:inbox", "a:inbox", "new-list"]);
  });

  it("is absent for a collapsed list, a list of a collapsed parent, and in Priority and Tag mode", () => {
    expect(keys(withAdd(e(), opts({ draft: top("work"), collapsed: new Set(["work"]) })))).toEqual(["l:inbox", "a:inbox", "l:work", "new-list"]);
    expect(withAdd(e(), opts({ draft: top("deep"), collapsed: new Set(["work"]) })).some((r) => r.key === "o:deep")).toBe(false);
    for (const groupBy of ["priority", "tag"] as const) {
      expect(withAdd(e(), opts({ groupBy, draft: top("work") })).some((r) => r.kind === "task-draft"), groupBy).toBe(false);
    }
  });

  it("the backlog shows the draft's list (and its add row) though it has no backlog task", () => {
    const b = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [task("b1", { listId: "inbox", sortKey: "a", status: TaskStatus.BACKLOG }), todo("w1", "work", "a")],
    });
    expect(keys(withAdd(b, opts({ mode: "backlog" })))).toEqual(["l:inbox", "t:b1", "a:inbox"]);
    expect(keys(withAdd(b, opts({ mode: "backlog", draft: top("work") })))).toEqual(["l:inbox", "t:b1", "a:inbox", "l:work", "o:work", "a:work"]);
  });
});

describe("sidebarRows, subtask drafts (add-subtask spec 2026-11-20)", () => {
  // work: a (a2 (a2x), a1), b, in sort-key order; done: d (with c, done); home: h
  const e = (more: ReturnType<typeof task>[] = []) =>
    fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" }), list("home", { sortKey: "c" })],
      tasks: [
        todo("a", "work", "a"),
        todo("b", "work", "b"),
        todo("a1", "work", "b", { parentTaskId: "a" }),
        todo("a2", "work", "a", { parentTaskId: "a" }),
        todo("a2x", "work", "a", { parentTaskId: "a2" }),
        done("d", "work", "c", 1000),
        todo("h", "home", "a"),
        ...more,
      ],
    });
  const sub = (parentId: string, depth: number): Row => ({ kind: "subtask-draft", key: `s:${parentId}`, parentId, depth });
  const draftOf = (rows: Row[]) => rows.filter((r) => r.kind === "subtask-draft");

  it("lands after the parent's last shown descendant, nested ones included, one level deeper than the parent", () => {
    const top = withAdd(e(), opts({ draft: { subtask: "a" } }));
    expect(keys(top).slice(2, 9)).toEqual(["l:work", "t:a", "t:a2", "t:a2x", "t:a1", "s:a", "t:b"]);
    expect(top.find((r) => r.key === "s:a")).toEqual(sub("a", 2));
    const inner = withAdd(e(), opts({ draft: { subtask: "a2" } }));
    expect(keys(inner).slice(3, 8)).toEqual(["t:a", "t:a2", "t:a2x", "s:a2", "t:a1"]);
    expect(inner.find((r) => r.key === "s:a2")).toEqual(sub("a2", 3));
  });

  it("comes right after a childless parent, also the list's last task, before the add row; the add rows stay", () => {
    const leaf = withAdd(e(), opts({ draft: { subtask: "a2x" } }));
    expect(keys(leaf).slice(5, 8)).toEqual(["t:a2x", "s:a2x", "t:a1"]);
    expect(leaf.find((r) => r.key === "s:a2x")).toEqual(sub("a2x", 4));
    const last = withAdd(e(), opts({ draft: { subtask: "b" } }));
    expect(keys(last).slice(7, 10)).toEqual(["t:b", "s:b", "a:work"]);
    expect(last.find((r) => r.key === "s:b")).toEqual(sub("b", 2));
    expect(last.filter((r) => r.kind === "add-task").map((r) => r.key)).toEqual(["a:inbox", "a:work", "a:home"]);
    expect(new Set(keys(last)).size).toBe(last.length);
  });

  it("nests under the list's depth", () => {
    const deep = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" }), list("deep", { parentId: "work" })],
      tasks: [todo("p", "deep", "a"), todo("c", "deep", "a", { parentTaskId: "p" })],
    });
    expect(draftOf(withAdd(deep, opts({ draft: { subtask: "p" } })))).toEqual([sub("p", 3)]);
  });

  it("is absent when the parent has no row: a collapsed list, a collapsed ancestor task, hidden as scheduled, missing", () => {
    expect(draftOf(withAdd(e(), opts({ draft: { subtask: "a" }, collapsed: new Set(["work"]) })))).toEqual([]);
    expect(draftOf(withAdd(e(), opts({ draft: { subtask: "a2x" }, collapsed: new Set(["a"]) })))).toEqual([]);
    const allDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
    const scheduled = e([todo("s", "home", "b", allDay)]);
    expect(draftOf(withAdd(scheduled, opts({ draft: { subtask: "s" } })))).toEqual([sub("s", 2)]);
    expect(draftOf(withAdd(scheduled, opts({ draft: { subtask: "s" }, hideScheduled: true })))).toEqual([]);
    expect(draftOf(withAdd(e(), opts({ draft: { subtask: "nope" } })))).toEqual([]);
  });

  it("is absent for a done parent, lingering in place or in the Completed block", () => {
    expect(draftOf(withAdd(e(), opts({ draft: { subtask: "d" }, doneOpen: new Set(["work"]) })))).toEqual([]);
    const rows = withAdd(e(), opts({ draft: { subtask: "d" }, lingering: new Set(["d"]) }));
    expect(rows.some((r) => r.key === "t:d")).toBe(true);
    expect(draftOf(rows)).toEqual([]);
  });

  it("is absent in Priority and Tag mode (their subtasks are flat)", () => {
    for (const groupBy of ["priority", "tag"] as const) {
      const rows = withAdd(e(), opts({ groupBy, draft: { subtask: "a" } }));
      expect(draftOf(rows), groupBy).toEqual([]);
      expect(rows.some((r) => r.kind === "task-draft"), groupBy).toBe(false);
    }
  });

  it("works in the backlog's List mode", () => {
    const backlogTask = (id: string, over: Parameters<typeof task>[1] = {}) => task(id, { listId: "inbox", sortKey: "a", status: TaskStatus.BACKLOG, ...over });
    const b = fakeEngine({ lists: [inbox], tasks: [backlogTask("p"), backlogTask("c", { parentTaskId: "p" })] });
    expect(keys(withAdd(b, opts({ mode: "backlog", draft: { subtask: "p" } })))).toEqual(["l:inbox", "t:p", "t:c", "s:p", "a:inbox"]);
  });

  it("one draft at a time: a task draft or a list draft shows no subtask draft", () => {
    const byTask = withAdd(e(), opts({ draft: { task: { by: "list", listId: "work" } } }));
    expect(draftOf(byTask)).toEqual([]);
    expect(byTask.filter((r) => r.kind === "task-draft").map((r) => r.key)).toEqual(["n:work"]);
    expect(draftOf(withAdd(e(), opts({ draft: { list: { parentId: null } } })))).toEqual([]);
    const bySubtask = withAdd(e(), opts({ draft: { subtask: "a" } }));
    expect(bySubtask.some((r) => r.kind === "task-draft" || r.kind === "list-draft")).toBe(false);
  });
});

describe("sidebarRows, the Completed window", () => {
  const DAY = 86_400_000;
  const NOW = 1_800_000_000_000;
  const now = () => NOW;
  const e = () =>
    fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [
        todo("t1", "work", "a"),
        done("old", "work", "b", NOW - 91 * DAY),
        done("edge", "work", "c", NOW - 90 * DAY),
        done("recent", "work", "d", NOW - 89 * DAY),
        done("fresh", "work", "e", NOW - 1000),
        task("nodate", { listId: "work", sortKey: "f", status: TaskStatus.DONE }),
        done("ancient", "inbox", "a", NOW - 500 * DAY),
      ],
    });

  it("keeps the tasks completed within 90 days, a task without a completion time, and counts only them", () => {
    const rows = buildRows(e(), opts({ doneOpen: new Set(["work"]) }), { now });
    const ids = rows.filter((r) => r.kind === "task" && r.done).map((r) => (r as { id: string }).id);
    expect(ids).toEqual(["nodate", "fresh", "recent", "edge"]);
    expect(rows.find((r) => r.kind === "done-toggle")).toMatchObject({ listId: "work", count: 4 });
  });

  it("drops the toggle of a list whose done tasks are all older", () => {
    const rows = buildRows(e(), opts({ doneOpen: new Set(["inbox"]) }), { now });
    expect(rows.some((r) => r.kind === "done-toggle" && r.listId === "inbox")).toBe(false);
  });

  it("reads the clock when the rows are built; the default is Date.now", () => {
    const later = () => NOW + 2 * DAY;
    const rows = buildRows(e(), opts(), { now: later });
    expect(rows.find((r) => r.kind === "done-toggle")).toMatchObject({ count: 2 }); // "edge" and "recent" are 92 and 91 days old by then
    const t = Date.now();
    const fresh = fakeEngine({ lists: [inbox], tasks: [done("a", "inbox", "a", t - DAY), done("b", "inbox", "b", t - 100 * DAY)] });
    expect(buildRows(fresh, opts()).find((r) => r.kind === "done-toggle")).toMatchObject({ count: 1 });
  });
});

describe("sidebarRows, backlog mode", () => {
  const backlog = (id: string, listId: string, sortKey: string, over: Parameters<typeof task>[1] = {}) =>
    task(id, { listId, sortKey, status: TaskStatus.BACKLOG, ...over });
  const bl = (o: Partial<SidebarRowsOptions> = {}) => opts({ mode: "backlog", ...o });
  // work: b1 (backlog) > b1a (backlog) > b1d (backlog); b1 > b1b (todo: the tolerated state of A9);
  // b1 > b1c (done); t1 (todo) > s1 (backlog, moved alone); d1 (done, top level).
  // deep (under work): b2. home: only to-do tasks. inbox: b3.
  const e = () =>
    fakeEngine({
      lists: [
        inbox,
        list("work", { sortKey: "b" }),
        list("deep", { parentId: "work", sortKey: "a" }),
        list("home", { sortKey: "c" }),
        list("outer", { sortKey: "d" }),
        list("inner", { parentId: "outer", sortKey: "a" }),
      ],
      tasks: [
        backlog("b3", "inbox", "a", { priority: 2 }),
        todo("i1", "inbox", "b"),
        backlog("b1", "work", "a", { priority: 3 }),
        backlog("b1a", "work", "a", { parentTaskId: "b1" }),
        backlog("b1d", "work", "a", { parentTaskId: "b1a" }),
        todo("b1b", "work", "b", { parentTaskId: "b1" }),
        todo("t1", "work", "b"),
        backlog("s1", "work", "c", { parentTaskId: "t1", priority: 1 }),
        done("b1c", "work", "c", 1, { parentTaskId: "b1" }),
        done("d1", "work", "d", 1),
        backlog("gone", "work", "e", { deletedAt: ts(1) }),
        backlog("b2", "deep", "a"),
        todo("h1", "home", "a"),
        backlog("x1", "inner", "a"),
      ],
      tags: [tag("g1", { name: "alpha" }), tag("g2", { name: "beta" })],
      taskTags: [taskTag("b1", "g1"), taskTag("i1", "g2"), taskTag("s1", "g1")],
    });

  it("listFacts: backlog tasks and to-do tasks under them are open; a parent out of view makes a root", () => {
    const facts = listFacts(e(), "work", "backlog");
    expect(facts.map((f) => [f.id, f.parent, f.status])).toEqual([
      ["b1", null, TaskStatus.TODO],
      ["b1a", "b1", TaskStatus.TODO],
      ["b1d", "b1a", TaskStatus.TODO],
      ["b1b", "b1", TaskStatus.TODO],
      ["b1c", "b1", TaskStatus.DONE],
      ["s1", null, TaskStatus.TODO],
      ["d1", null, TaskStatus.DONE],
    ]);
    // The lists mode is unchanged: backlog tasks are no facts.
    expect(listFacts(e(), "work").map((f) => f.id)).toEqual(["b1b", "t1", "b1c", "d1"]);
    expect(listFacts(e(), "work", "lists").map((f) => f.id)).toEqual(["b1b", "t1", "b1c", "d1"]);
  });

  it("List mode: only lists with backlog rows and their ancestors, the tree under each backlog task, no Completed or New list", () => {
    const rows = withAdd(e(), bl());
    expect(keys(rows)).toEqual([
      "l:inbox", "t:b3", "a:inbox",
      "l:work", "t:b1", "t:b1a", "t:b1d", "t:b1b", "t:s1", "a:work",
      "l:deep", "t:b2", "a:deep",
      "l:outer", // an ancestor kept for the tree: no add row of its own
      "l:inner", "t:x1", "a:inner",
    ]);
    expect(rows.find((r) => r.key === "l:work")).toMatchObject({ openCount: 2, depth: 1 });
    expect(rows.find((r) => r.key === "t:b1")).toMatchObject({ depth: 1, parent: "work", hasChildren: true, done: false });
    expect(rows.find((r) => r.key === "t:b1d")).toMatchObject({ depth: 3, parent: "work" });
    expect(rows.find((r) => r.key === "t:s1")).toMatchObject({ depth: 1, hasChildren: false });
    expect(rows.find((r) => r.key === "a:work")).toMatchObject({ kind: "add-task", group: { by: "list", listId: "work" }, empty: false });
  });

  it("List mode: the done-open set, a list draft and lists without backlog rows change nothing", () => {
    const rows = sidebarRows(e(), bl({ doneOpen: new Set(["work"]), draft: { list: { parentId: null } } }));
    expect(rows.some((r) => r.kind === "done-toggle" || r.kind === "list-draft" || r.kind === "new-list")).toBe(false);
    expect(rows.some((r) => r.kind === "list" && r.id === "home")).toBe(false);
  });

  it("List mode: a task draft shows its group and the group's ancestors", () => {
    const rows = withAdd(e(), bl({ draft: { task: { by: "list", listId: "home" } } }));
    expect(keys(rows).slice(-6)).toEqual(["l:home", "n:home", "l:outer", "l:inner", "t:x1", "a:inner"]);
    const fresh = fakeEngine({ lists: [inbox, list("p", { sortKey: "b" }), list("c", { parentId: "p" })] });
    expect(keys(withAdd(fresh, bl({ draft: { task: { by: "list", listId: "c" } } })))).toEqual(["l:p", "l:c", "n:c"]);
  });

  it("List mode: collapse state is the lists' own (lists and tasks)", () => {
    expect(keys(sidebarRows(e(), bl({ collapsed: new Set(["work", "outer"]) })))).toEqual(["l:inbox", "t:b3", "l:work", "l:outer"]);
    expect(keys(sidebarRows(e(), bl({ collapsed: new Set(["b1"]) }))).slice(2, 6)).toEqual(["l:work", "t:b1", "t:s1", "l:deep"]);
  });

  it("a done backlog task shows only while it lingers, in place with its lingering subtree", () => {
    const e2 = fakeEngine({
      lists: [inbox],
      tasks: [done("r", "inbox", "a", 1), done("c", "inbox", "a", 1, { parentTaskId: "r" }), backlog("o", "inbox", "b")],
    });
    expect(keys(sidebarRows(e2, bl()))).toEqual(["l:inbox", "t:o"]);
    const rows = sidebarRows(e2, bl({ lingering: new Set(["r", "c"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "t:r", "t:c", "t:o"]);
    expect(rows[1]).toMatchObject({ done: true, lingering: true, hasChildren: true, depth: 1 });
    expect(rows[2]).toMatchObject({ depth: 2 });
    expect(rows[0]).toMatchObject({ openCount: 1 });
  });

  it("is empty without backlog tasks", () => {
    const e2 = fakeEngine({ lists: [inbox, list("w", { sortKey: "b" })], tasks: [todo("a", "w", "a"), done("b", "w", "b", 1)] });
    for (const groupBy of ["list", "priority", "tag"] as const) expect(withAdd(e2, bl({ groupBy }))).toEqual([]);
  });

  it("Priority mode: only groups with rows (backlog roots) plus the draft's group", () => {
    expect(keys(withAdd(e(), bl({ groupBy: "priority" })))).toEqual([
      "g:p3", "t:b1", "a:p3",
      "g:p2", "t:b3", "a:p2",
      "g:p1", "t:s1", "a:p1",
      "g:p0", "t:b2", "t:x1", "a:p0",
    ]);
    const only = fakeEngine({ lists: [inbox], tasks: [backlog("a", "inbox", "a", { priority: 3 })] });
    expect(keys(withAdd(only, bl({ groupBy: "priority", draft: { task: { by: "priority", priority: 1 } } })))).toEqual(["g:p3", "t:a", "a:p3", "g:p1", "n:p1"]);
    expect(keys(withAdd(only, bl({ groupBy: "priority", collapsed: new Set(["p3"]) })))).toEqual(["g:p3"]);
  });

  it("Tag mode: only tag groups (and No tags) with rows plus the draft's group", () => {
    expect(keys(withAdd(e(), bl({ groupBy: "tag" })))).toEqual([
      "g:t:g1", "t:g1:b1", "t:g1:s1", "a:t:g1",
      "g:t:none", "t:none:b3", "t:none:b2", "t:none:x1", "a:t:none",
    ]);
    const rows = keys(withAdd(e(), bl({ groupBy: "tag", draft: { task: { by: "tag", tagId: "g2" } } })));
    expect(rows.slice(4, 6)).toEqual(["g:t:g2", "n:t:g2"]);
  });

  it("the lists mode hides every backlog task and its whole subtree", () => {
    expect(keys(sidebarRows(e(), opts()))).toEqual(["l:inbox", "t:i1", "l:work", "t:t1", "d:work", "l:deep", "l:home", "t:h1", "l:outer", "l:inner", "new-list"]);
  });
});

describe("sidebarRows, hide scheduled", () => {
  const allDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
  const timed = { scheduleKind: ScheduleKind.TIMED, startAt: ts(1_000_000), endAt: ts(2_000_000), tz: "Europe/Kyiv" };
  const hide = (o: Partial<SidebarRowsOptions> = {}) => opts({ hideScheduled: true, ...o });
  const taskKeys = (rows: Row[]) => rows.filter((r) => r.kind === "task").map((r) => r.key);

  it("is off unless asked: every open task shows", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("a", "inbox", "a"), todo("b", "inbox", "b", allDay), todo("c", "inbox", "c", timed)] });
    expect(taskKeys(sidebarRows(e, opts()))).toEqual(["t:a", "t:b", "t:c"]);
    expect(taskKeys(sidebarRows(e, opts({ hideScheduled: false })))).toEqual(["t:a", "t:b", "t:c"]);
  });

  it("hides open tasks with an all-day or a timed schedule, and counts what is listed", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("a", "inbox", "a"), todo("b", "inbox", "b", allDay), todo("c", "inbox", "c", timed), todo("d", "inbox", "d")] });
    const rows = sidebarRows(e, hide());
    expect(taskKeys(rows)).toEqual(["t:a", "t:d"]);
    expect(rows[0]).toMatchObject({ kind: "list", id: "inbox", openCount: 2 });
  });

  it("a list whose tasks are all scheduled stays with count 0 and an empty add row", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("b", "inbox", "b", allDay)] });
    const rows = withAdd(e, hide());
    expect(rows[0]).toMatchObject({ kind: "list", openCount: 0 });
    expect(rows[1]).toMatchObject({ kind: "add-task", empty: true });
  });

  it("a repeating task has a schedule: hidden", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("r", "inbox", "a", { ...allDay, rrule: "FREQ=DAILY" }), todo("a", "inbox", "b")] });
    expect(taskKeys(sidebarRows(e, hide()))).toEqual(["t:a"]);
  });

  it("a scheduled task with an open, unscheduled descendant stays, with its tree; a fully scheduled subtree goes with its root", () => {
    const e = fakeEngine({
      lists: [inbox],
      tasks: [
        // p (scheduled) > s1 (scheduled) > s2 (unscheduled): p and s1 are kept for s2
        todo("p", "inbox", "a", allDay),
        todo("s1", "inbox", "a", { parentTaskId: "p", ...allDay }),
        todo("s2", "inbox", "a", { parentTaskId: "s1" }),
        // q (scheduled) > q1 (scheduled): all hidden
        todo("q", "inbox", "b", allDay),
        todo("q1", "inbox", "a", { parentTaskId: "q", ...timed }),
        // u (unscheduled) > u1 (scheduled): u shows, u1 hidden, u has no children shown
        todo("u", "inbox", "c"),
        todo("u1", "inbox", "a", { parentTaskId: "u", ...allDay }),
      ],
    });
    const rows = sidebarRows(e, hide());
    expect(taskKeys(rows)).toEqual(["t:p", "t:s1", "t:s2", "t:u"]);
    expect(rows.find((r) => r.kind === "task" && r.id === "p")).toMatchObject({ depth: 1, hasChildren: true });
    expect(rows.find((r) => r.kind === "task" && r.id === "s2")).toMatchObject({ depth: 3 });
    expect(rows.find((r) => r.kind === "task" && r.id === "u")).toMatchObject({ hasChildren: false });
    expect(rows[0]).toMatchObject({ openCount: 2 }); // p and u
  });

  it("a done descendant does not keep its scheduled parent (a done subtask is not shown anyway)", () => {
    const e = fakeEngine({
      lists: [inbox],
      tasks: [todo("p", "inbox", "a", allDay), done("d", "inbox", "a", 1000, { parentTaskId: "p" })],
    });
    expect(taskKeys(sidebarRows(e, hide()))).toEqual([]);
    expect(taskKeys(sidebarRows(e, hide({ lingering: new Set(["d"]) })))).toEqual(["t:p", "t:d"]); // for the length of its linger
  });

  it("an open child under a done, non-lingering parent does not keep a scheduled grandparent", () => {
    const e = fakeEngine({
      lists: [inbox],
      tasks: [todo("g", "inbox", "a", allDay), done("p", "inbox", "a", 1000, { parentTaskId: "g" }), todo("c", "inbox", "a", { parentTaskId: "p" })],
    });
    expect(taskKeys(sidebarRows(e, hide()))).toEqual([]);
  });

  it("leaves Completed unfiltered: a done scheduled task is in the toggle's count and rows", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [done("d", "inbox", "a", 1000, allDay), done("e", "inbox", "b", 2000)] });
    const rows = sidebarRows(e, hide({ doneOpen: new Set(["inbox"]) }));
    expect(rows.find((r) => r.kind === "done-toggle")).toMatchObject({ count: 2 });
    expect(taskKeys(rows)).toEqual(["t:e", "t:d"]);
  });

  // Only a row shown before its completion lingers (`Sidebar`'s linger effect), so a dated lingering task is one the
  // completion moved to today (owner 2026-12-11): it keeps its place for the linger, as an undated one does.
  it("Priority and Tag modes: a lingering dated task keeps its place too", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [done("a", "inbox", "a", 1000, allDay), todo("b", "inbox", "b")] });
    for (const groupBy of ["priority", "tag"] as const) {
      expect(taskKeys(sidebarRows(e, hide({ groupBy, lingering: new Set(["a"]) }))).some((k) => k.endsWith(":a") || k === "t:a")).toBe(true);
      expect(taskKeys(sidebarRows(e, hide({ groupBy }))).some((k) => k.endsWith(":a") || k === "t:a")).toBe(false);
    }
  });

  it("a lingering task keeps its place, dated (moved to today by its completion) or not", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [done("a", "inbox", "a", 1000, allDay), done("b", "inbox", "b", 1000)] });
    expect(taskKeys(sidebarRows(e, hide({ lingering: new Set(["a", "b"]) })))).toEqual(["t:a", "t:b"]);
  });

  it("Priority mode: scheduled tasks leave their groups and the counts; a kept parent stays", () => {
    const e = fakeEngine({
      lists: [inbox],
      tasks: [
        todo("a", "inbox", "a", { priority: 3 }),
        todo("b", "inbox", "b", { priority: 3, ...allDay }),
        todo("p", "inbox", "c", { priority: 2, ...timed }),
        todo("s", "inbox", "a", { parentTaskId: "p" }),
        todo("c", "inbox", "d", { priority: 2, ...timed }),
      ],
    });
    const rows = sidebarRows(e, hide({ groupBy: "priority" }));
    expect(keys(rows)).toEqual(["g:p3", "t:a", "g:p2", "t:p", "g:p1", "g:p0"]);
    expect(rows[0]).toMatchObject({ openCount: 1 });
    expect(rows[2]).toMatchObject({ openCount: 1 });
  });

  it("Tag mode: scheduled tasks leave every tag group they are in and 'No tags'", () => {
    const e = fakeEngine({
      lists: [inbox],
      tags: [tag("g1", { name: "work" })],
      tasks: [todo("a", "inbox", "a"), todo("b", "inbox", "b", allDay), todo("c", "inbox", "c", allDay), todo("d", "inbox", "d")],
      taskTags: [taskTag("a", "g1"), taskTag("b", "g1")],
    });
    const rows = sidebarRows(e, hide({ groupBy: "tag" }));
    expect(keys(rows)).toEqual(["g:t:g1", "t:g1:a", "g:t:none", "t:none:d"]);
    expect(rows[0]).toMatchObject({ openCount: 1 });
    expect(rows[2]).toMatchObject({ openCount: 1 });
  });

  it("the backlog is not filtered", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("a", "inbox", "a", { status: TaskStatus.BACKLOG, ...allDay })] });
    expect(taskKeys(sidebarRows(e, hide({ mode: "backlog" })))).toEqual(["t:a"]);
  });

  it("scheduledIds lists the scheduled tasks of one list: all-day and timed, not a task without a schedule", () => {
    const e = fakeEngine({
      lists: [inbox, list("w", { sortKey: "b" })],
      tasks: [todo("a", "inbox", "a", allDay), todo("b", "inbox", "b"), todo("c", "inbox", "c", timed), todo("d", "w", "a", allDay)],
    });
    expect([...scheduledIds(e, "inbox")].sort()).toEqual(["a", "c"]);
    expect(scheduledIds(e, "nowhere").size).toBe(0);
  });

  it("hiddenInSidebar is the one-task form: scheduled with no open unscheduled descendant", () => {
    const e = fakeEngine({
      lists: [inbox],
      tasks: [
        todo("p", "inbox", "a", allDay),
        todo("s", "inbox", "a", { parentTaskId: "p", ...allDay }),
        todo("q", "inbox", "b", allDay),
        todo("q1", "inbox", "a", { parentTaskId: "q" }),
        todo("u", "inbox", "c"),
        // a parent cycle in the optimistic view must end
        todo("x", "inbox", "d", { parentTaskId: "y", ...allDay }),
        todo("y", "inbox", "e", { parentTaskId: "x", ...allDay }),
      ],
    });
    const t = (id: string) => e.tasks.get(id)!;
    expect(hiddenInSidebar(e, t("p"))).toBe(true);
    expect(hiddenInSidebar(e, t("s"))).toBe(true);
    expect(hiddenInSidebar(e, t("q"))).toBe(false);
    expect(hiddenInSidebar(e, t("u"))).toBe(false);
    expect(hiddenInSidebar(e, t("x"))).toBe(false); // the cap ends the walk; an unknown tree is shown
  });
});

describe("sidebarRows, notes (notes spec §5.2, §5.4)", () => {
  const note = (id: string, listId: string, sortKey: string, over: Parameters<typeof task>[1] = {}) =>
    task(id, { listId, sortKey, status: TaskStatus.NOTE, ...over });
  const allDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
  const taskKeys = (rows: Row[]) => rows.filter((r) => r.kind === "task").map((r) => r.key);
  const row = (rows: Row[], id: string) => rows.find((r) => r.kind === "task" && r.id === id);

  it("listFacts (lists mode) includes a note, as a note", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("a", "inbox", "a"), note("n", "inbox", "b"), done("d", "inbox", "c", 1000)] });
    expect(listFacts(e, "inbox").map((f) => [f.id, f.status])).toEqual([
      ["a", TaskStatus.TODO],
      ["n", TaskStatus.NOTE],
      ["d", TaskStatus.DONE],
    ]);
  });

  it("List mode: a top-level note is a row (not done, marked), never in Completed, and not counted (2 to-dos + 1 note → 2)", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("a", "inbox", "a"), note("n", "inbox", "b"), todo("b", "inbox", "c"), done("d", "inbox", "d", 1000)] });
    const rows = sidebarRows(e, opts({ doneOpen: new Set(["inbox"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "t:a", "t:n", "t:b", "d:inbox", "t:d", "new-list"]);
    expect(row(rows, "n")).toMatchObject({ done: false, lingering: false, note: true });
    expect(row(rows, "a")).not.toHaveProperty("note");
    expect(rows[0]).toMatchObject({ openCount: 2, topCount: 3 });
    expect(rows.find((r) => r.kind === "done-toggle")).toMatchObject({ count: 1 });
  });

  it("List mode: a note subtask shows under its parent; a note's subtasks show under it", () => {
    const e = fakeEngine({
      lists: [inbox],
      tasks: [todo("p", "inbox", "a"), note("n", "inbox", "a", { parentTaskId: "p" }), todo("c", "inbox", "a", { parentTaskId: "n" })],
    });
    const rows = sidebarRows(e, opts());
    expect(taskKeys(rows)).toEqual(["t:p", "t:n", "t:c"]);
    expect(row(rows, "p")).toMatchObject({ hasChildren: true });
    expect(row(rows, "n")).toMatchObject({ depth: 2, hasChildren: true, note: true });
  });

  it("Priority mode: a note sits in No priority and its count leaves it out", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("a", "inbox", "a"), note("n", "inbox", "b", { priority: 3 }), todo("b", "inbox", "c", { priority: 3 })] });
    const rows = sidebarRows(e, opts({ groupBy: "priority" }));
    expect(keys(rows)).toEqual(["g:p3", "t:b", "g:p2", "g:p1", "g:p0", "t:a", "t:n"]);
    expect(rows[4]).toMatchObject({ openCount: 1 });
    expect(row(rows, "n")).toMatchObject({ done: false, note: true });
  });

  it("Tag mode: a note has its rows and the group counts leave it out", () => {
    const e = fakeEngine({
      lists: [inbox],
      tags: [tag("g1", { name: "work" })],
      tasks: [todo("a", "inbox", "a"), note("n", "inbox", "b"), note("m", "inbox", "c")],
      taskTags: [taskTag("a", "g1"), taskTag("n", "g1")],
    });
    const rows = sidebarRows(e, opts({ groupBy: "tag" }));
    expect(keys(rows)).toEqual(["g:t:g1", "t:g1:a", "t:g1:n", "g:t:none", "t:none:m"]);
    expect(rows[0]).toMatchObject({ openCount: 1 });
    expect(rows[3]).toMatchObject({ openCount: 0 });
  });

  describe("hide scheduled", () => {
    const hide = (o: Partial<SidebarRowsOptions> = {}) => opts({ hideScheduled: true, ...o });

    // Owner 2026-12-11: completing moves a task to today, so a task completed here is dated as it lingers.
    it("a lingering completed task keeps its place though dated; once it stops lingering it is in Completed", () => {
      const e = fakeEngine({ lists: [inbox], tasks: [done("a", "inbox", "a", 5, allDay), todo("b", "inbox", "b")] });
      expect(taskKeys(sidebarRows(e, hide({ lingering: new Set(["a"]) })))).toEqual(["t:a", "t:b"]);
      expect(taskKeys(sidebarRows(e, hide({ doneOpen: new Set(["inbox"]) })))).toEqual(["t:b", "t:a"]);
    });

    it("a scheduled parent whose only child is a note is hidden (hiddenIds and hiddenInSidebar agree)", () => {
      const e = fakeEngine({ lists: [inbox], tasks: [todo("p", "inbox", "a", allDay), note("n", "inbox", "a", { parentTaskId: "p" })] });
      expect(taskKeys(sidebarRows(e, hide()))).toEqual([]);
      expect(hiddenInSidebar(e, e.tasks.get("p")!)).toBe(true);
    });

    it("a scheduled parent with a note child that has an open to-do child is kept, through the note", () => {
      const e = fakeEngine({
        lists: [inbox],
        tasks: [todo("p", "inbox", "a", allDay), note("n", "inbox", "a", { parentTaskId: "p" }), todo("c", "inbox", "a", { parentTaskId: "n" })],
      });
      expect(taskKeys(sidebarRows(e, hide()))).toEqual(["t:p", "t:n", "t:c"]);
      expect(hiddenInSidebar(e, e.tasks.get("p")!)).toBe(false);
      // Its to-do child scheduled too: nothing keeps the tree.
      const s = fakeEngine({
        lists: [inbox],
        tasks: [todo("p", "inbox", "a", allDay), note("n", "inbox", "a", { parentTaskId: "p" }), todo("c", "inbox", "a", { parentTaskId: "n", ...allDay })],
      });
      expect(taskKeys(sidebarRows(s, hide()))).toEqual([]);
      expect(hiddenInSidebar(s, s.tasks.get("p")!)).toBe(true);
    });

    it("a note child of a parent kept for another reason is shown; a top-level note is never hidden nor counted", () => {
      const e = fakeEngine({
        lists: [inbox],
        tasks: [
          todo("p", "inbox", "a", allDay),
          note("n", "inbox", "a", { parentTaskId: "p" }),
          todo("u", "inbox", "b", { parentTaskId: "p" }),
          todo("q", "inbox", "b"),
          note("n2", "inbox", "a", { parentTaskId: "q" }),
          note("top", "inbox", "c"),
          note("top2", "inbox", "d"),
          todo("s", "inbox", "a", { parentTaskId: "top2", ...allDay }),
        ],
      });
      const rows = sidebarRows(e, hide());
      expect(taskKeys(rows)).toEqual(["t:p", "t:n", "t:u", "t:q", "t:n2", "t:top", "t:top2"]);
      expect(rows[0]).toMatchObject({ openCount: 2, topCount: 4 }); // p and q; the notes have rows only
      expect(row(rows, "top2")).toMatchObject({ hasChildren: false }); // its scheduled child is hidden
      expect(hiddenInSidebar(e, e.tasks.get("top")!)).toBe(false);
      expect(hiddenInSidebar(e, e.tasks.get("top2")!)).toBe(false);
    });

    it("Priority and Tag mode hide and keep alike", () => {
      const e = fakeEngine({
        lists: [inbox],
        tasks: [todo("p", "inbox", "a", allDay), note("n", "inbox", "a", { parentTaskId: "p" }), note("top", "inbox", "b")],
      });
      expect(taskKeys(sidebarRows(e, hide({ groupBy: "priority" })))).toEqual(["t:top"]);
      expect(taskKeys(sidebarRows(e, hide({ groupBy: "tag" })))).toEqual(["t:none:top"]);
    });
  });

  describe("backlog mode", () => {
    const backlog = (id: string, listId: string, sortKey: string, over: Parameters<typeof task>[1] = {}) =>
      task(id, { listId, sortKey, status: TaskStatus.BACKLOG, ...over });

    it("a note child of a backlog task is an in-view fact under it (with its own subtasks); a note whose parent is not in view is no fact", () => {
      const e = fakeEngine({
        lists: [inbox],
        tasks: [
          backlog("b", "inbox", "a"),
          note("n", "inbox", "a", { parentTaskId: "b" }),
          todo("c", "inbox", "a", { parentTaskId: "n" }),
          todo("t", "inbox", "b"),
          note("m", "inbox", "a", { parentTaskId: "t" }),
          note("top", "inbox", "c"),
        ],
      });
      expect(listFacts(e, "inbox", "backlog").map((f) => [f.id, f.parent, f.status])).toEqual([
        ["b", null, TaskStatus.TODO],
        ["c", "n", TaskStatus.TODO],
        ["n", "b", TaskStatus.NOTE],
      ]); // store order (sort key, then id)
      const rows = sidebarRows(e, opts({ mode: "backlog" }));
      expect(taskKeys(rows)).toEqual(["t:b", "t:n", "t:c"]);
      expect(row(rows, "n")).toMatchObject({ depth: 2, note: true });
      expect(rows[0]).toMatchObject({ kind: "list", openCount: 1 });
    });
  });
});

describe("hide notes (notes 2026-11-21)", () => {
  const note = (id: string, listId: string, sortKey: string, over: Parameters<typeof task>[1] = {}) =>
    task(id, { listId, sortKey, status: TaskStatus.NOTE, ...over });
  // work: a; n (a note) with c (a task) under it and d (done) under c; b; p (a task) with m (a note subtask) under it.
  const tree = () =>
    fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [
        todo("a", "work", "a"),
        note("n", "work", "b"),
        todo("c", "work", "a", { parentTaskId: "n" }),
        done("d", "work", "a", 1000, { parentTaskId: "c" }),
        todo("b", "work", "c"),
        todo("p", "work", "d"),
        note("m", "work", "a", { parentTaskId: "p" }),
      ],
    });
  const taskKeys = (rows: Row[]) => rows.filter((r) => r.kind === "task").map((r) => r.key);

  it("hides every note with its whole subtree, in each grouping; the list's count follows what is listed", () => {
    const e = tree();
    expect(taskKeys(sidebarRows(e, opts()))).toEqual(["t:a", "t:n", "t:c", "t:b", "t:p", "t:m"]);
    const rows = sidebarRows(e, opts({ hideNotes: true, doneOpen: new Set(["work"]) }));
    expect(taskKeys(rows)).toEqual(["t:a", "t:b", "t:p"]);
    expect(rows.find((r) => r.key === "l:work")).toMatchObject({ openCount: 3 });
    expect(rows.find((r) => r.kind === "task" && r.id === "p")).toMatchObject({ hasChildren: false });
    for (const groupBy of ["priority", "tag"] as const) {
      const ids = taskKeys(sidebarRows(e, opts({ groupBy, hideNotes: true })));
      expect(ids, groupBy).not.toContain("t:n");
      expect(ids, groupBy).not.toContain("t:c");
      expect(ids, groupBy).not.toContain("t:m");
    }
  });

  it("underNote: a note or anything under one; shownOpen counts no hidden note with hideNotes", () => {
    const e = tree();
    const t = (id: string) => e.tasks.get(id)!;
    expect(["n", "c", "d", "m"].map((id) => underNote(e, t(id)))).toEqual([true, true, true, true]);
    expect(["a", "b", "p"].map((id) => underNote(e, t(id)))).toEqual([false, false, false]);
    const top = ["a", "n", "b", "p"].map(t);
    expect(top.filter(shownOpen(e, false)).map((x) => x.id)).toEqual(["a", "n", "b", "p"]);
    expect(top.filter(shownOpen(e, false, undefined, true)).map((x) => x.id)).toEqual(["a", "b", "p"]);
    expect(top.filter(shownOpen(e, false, "n", true)).map((x) => x.id)).toEqual(["a", "n", "b", "p"]); // the task acted on stays in
  });
});

describe("placeable (owner 2026-11-24: what a task-move index counts)", () => {
  // p > o1, d1 (done), s (done, scheduled), w (won't do), o2; top level: a, done t.
  const e = fakeEngine({
    tasks: [
      task("p", { listId: "l1", sortKey: "a", status: TaskStatus.TODO }),
      task("o1", { listId: "l1", parentTaskId: "p", sortKey: "a", status: TaskStatus.TODO }),
      task("d1", { listId: "l1", parentTaskId: "p", sortKey: "b", status: TaskStatus.DONE, completedAt: ts(1) }),
      task("s", { listId: "l1", parentTaskId: "p", sortKey: "c", status: TaskStatus.DONE, completedAt: ts(1), scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-20", endDate: "2026-11-20" }),
      task("w", { listId: "l1", parentTaskId: "p", sortKey: "d", status: TaskStatus.WONT_DO, completedAt: ts(1) }),
      task("o2", { listId: "l1", parentTaskId: "p", sortKey: "e", status: TaskStatus.TODO }),
      task("t", { listId: "l1", sortKey: "b", status: TaskStatus.DONE, completedAt: ts(1) }),
    ],
  });
  const kids = ["o1", "d1", "s", "w", "o2"].map((id) => e.tasks.get(id)!);
  const o = (over: Partial<{ hideScheduled: boolean; hideNotes: boolean; hideCompletedSubtasks: boolean }> = {}) => ({
    hideScheduled: false,
    hideNotes: false,
    hideCompletedSubtasks: false,
    ...over,
  });

  it("under a parent: the open and the closed subtasks the sidebar shows", () => {
    expect(kids.filter(placeable(e, o(), "p")).map((t) => t.id)).toEqual(["o1", "d1", "s", "w", "o2"]);
    expect(kids.filter(placeable(e, o({ hideScheduled: true }), "p")).map((t) => t.id)).toEqual(["o1", "d1", "w", "o2"]);
    expect(kids.filter(placeable(e, o({ hideCompletedSubtasks: true }), "p")).map((t) => t.id)).toEqual(["o1", "o2"]);
  });

  it("at the top level: the open tasks only", () => {
    const top = ["p", "t"].map((id) => e.tasks.get(id)!);
    expect(top.filter(placeable(e, o(), null)).map((t) => t.id)).toEqual(["p"]);
  });
});

describe("sidebarRows, won't do (Won't do 2026-11-22)", () => {
  const wont = (id: string, listId: string, sortKey: string, ms: number, over: Parameters<typeof task>[1] = {}) =>
    task(id, { listId, sortKey, status: TaskStatus.WONT_DO, completedAt: ts(ms), ...over });
  const row = (rows: Row[], id: string) => rows.find((r) => r.kind === "task" && r.id === id);

  it("listFacts (lists mode) includes a won't-do task, as won't do", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("a", "inbox", "a"), wont("w", "inbox", "b", 1000)] });
    expect(listFacts(e, "inbox").map((f) => [f.id, f.status])).toEqual([
      ["a", TaskStatus.TODO],
      ["w", TaskStatus.WONT_DO],
    ]);
  });

  it("List mode: a won't-do task sits in Completed, counted there and not open; its row is done and won't do", () => {
    const e = fakeEngine({
      lists: [inbox],
      tasks: [todo("a", "inbox", "a"), wont("w", "inbox", "b", 2000), done("d", "inbox", "c", 1000), wont("ws", "inbox", "a", 3000, { parentTaskId: "a" })],
    });
    const closed = sidebarRows(e, opts());
    expect(keys(closed)).toEqual(["l:inbox", "t:a", "d:inbox", "new-list"]);
    expect(closed[0]).toMatchObject({ openCount: 1, topCount: 1 });
    expect(closed[1]).toMatchObject({ hasChildren: false }); // a won't-do subtask has no row, as a done one
    expect(closed.find((r) => r.kind === "done-toggle")).toMatchObject({ count: 2 });
    const rows = sidebarRows(e, opts({ doneOpen: new Set(["inbox"]) }));
    expect(keys(rows)).toEqual(["l:inbox", "t:a", "d:inbox", "t:w", "t:d", "new-list"]);
    expect(row(rows, "w")).toEqual({ kind: "task", key: "t:w", id: "w", depth: 1, parent: "inbox", done: true, lingering: false, hasChildren: false, collapsed: false, wontDo: true });
    expect(row(rows, "d")).not.toHaveProperty("wontDo");
    expect(row(rows, "a")).not.toHaveProperty("wontDo");
  });

  it("hideCompleted leaves a won't-do task out", () => {
    const e = fakeEngine({ lists: [inbox], tasks: [todo("a", "inbox", "a"), wont("w", "inbox", "b", 1000)] });
    expect(keys(sidebarRows(e, opts({ doneOpen: new Set(["inbox"]), hideCompleted: true })))).toEqual(["l:inbox", "t:a", "new-list"]);
  });

  it("a freshly closed won't-do task lingers in place like a done one, in every grouping", () => {
    const e = fakeEngine({
      lists: [inbox],
      tags: [tag("g1", { name: "work" })],
      tasks: [todo("a", "inbox", "a"), wont("w", "inbox", "b", 1000), todo("b", "inbox", "c")],
      taskTags: [taskTag("w", "g1")],
    });
    const lingering = new Set(["w"]);
    const rows = sidebarRows(e, opts({ lingering }));
    expect(keys(rows)).toEqual(["l:inbox", "t:a", "t:w", "t:b", "new-list"]);
    expect(row(rows, "w")).toMatchObject({ done: true, lingering: true, wontDo: true });
    expect(rows[0]).toMatchObject({ openCount: 2 });
    expect(rows.find((r) => r.kind === "done-toggle")).toBeUndefined();
    const prio = sidebarRows(e, opts({ groupBy: "priority", lingering }));
    expect(row(prio, "w")).toMatchObject({ done: true, lingering: true, wontDo: true });
    expect(prio.find((r) => r.kind === "group" && r.key === "g:p0")).toMatchObject({ openCount: 2 });
    expect(sidebarRows(e, opts({ groupBy: "priority" })).some((r) => r.kind === "task" && r.id === "w")).toBe(false);
    const tags = sidebarRows(e, opts({ groupBy: "tag", lingering }));
    expect(row(tags, "w")).toMatchObject({ done: true, lingering: true, wontDo: true });
    expect(tags.find((r) => r.kind === "group" && r.key === "g:t:g1")).toMatchObject({ openCount: 0 });
  });

  it("backlog mode: a won't-do task is a closed fact that lingers like a done one", () => {
    const e = fakeEngine({
      lists: [inbox],
      tasks: [task("b", { listId: "inbox", sortKey: "a", status: TaskStatus.BACKLOG }), wont("w", "inbox", "b", 1000), wont("wc", "inbox", "a", 1000, { parentTaskId: "b" })],
    });
    expect(listFacts(e, "inbox", "backlog").map((f) => [f.id, f.parent, f.status])).toEqual([
      ["b", null, TaskStatus.TODO],
      ["wc", "b", TaskStatus.WONT_DO],
      ["w", null, TaskStatus.WONT_DO],
    ]);
    const rows = sidebarRows(e, opts({ mode: "backlog", lingering: new Set(["w"]) }));
    expect(row(rows, "w")).toMatchObject({ done: true, lingering: true, wontDo: true });
    expect(row(rows, "wc")).toBeUndefined();
  });
});
