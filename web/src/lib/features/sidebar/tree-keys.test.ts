import { describe, expect, it } from "vitest";
import { ListKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { sidebarRows, type Row, type SidebarRowsOptions } from "../../model/sidebar";
import { fakeEngine } from "../../../../test/commands-fixtures";
import { list, tag, task, taskTag, ts } from "../../../../test/sync-fixtures";
import { nextTaskRow } from "./rows";
import { rowLevel, treeKey } from "./tree-keys";

// The sidebar's keyboard over its flat rows (M4c spec §6.2, §6.3), built with `model/sidebar`'s
// own builder in each grouping.

const inbox = list("inbox", { kind: ListKind.INBOX, sortKey: "a0", name: "Inbox" });
const todo = (id: string, listId: string, sortKey: string, over: Parameters<typeof task>[1] = {}) =>
  task(id, { listId, sortKey, status: TaskStatus.TODO, ...over });
const done = (id: string, listId: string, sortKey: string, ms: number) =>
  task(id, { listId, sortKey, status: TaskStatus.DONE, completedAt: ts(ms) });

const opts = (o: Partial<SidebarRowsOptions> = {}): SidebarRowsOptions => ({
  groupBy: "list",
  collapsed: new Set(),
  doneOpen: new Set(),
  lingering: new Set(),
  ...o,
});
const early = { now: () => 0 };

// Inbox: i1. Work: w1 > (w2 > w3), w4, done d1, d2; sublist Deep: x1. Then Empty.
const engine = () =>
  fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" }), list("deep", { parentId: "work", sortKey: "a" }), list("empty", { sortKey: "c" })],
    tasks: [
      todo("i1", "inbox", "a"),
      todo("w1", "work", "a"),
      todo("w2", "work", "b", { parentTaskId: "w1" }),
      todo("w3", "work", "c", { parentTaskId: "w2" }),
      todo("w4", "work", "d"),
      done("d1", "work", "e", 1000),
      done("d2", "work", "f", 2000),
      todo("x1", "deep", "a"),
    ],
  });
const rowsOf = (o: Partial<SidebarRowsOptions> = {}) => sidebarRows(engine(), opts(o), early);
const at = (rows: readonly Row[], key: string) => rows.findIndex((r) => r.key === key);
const keyAt = (rows: readonly Row[], i: number | undefined) => (i === undefined ? undefined : rows[i]?.key);
/** `treeKey` from row `key`, with a focus index read back as its row key. */
const press = (rows: readonly Row[], key: string, k: string) => {
  const a = treeKey(rows, at(rows, key), k);
  return a && "focus" in a ? { focus: rows[a.focus]!.key } : a;
};
const collapse = (key: string) => ({ command: "sidebar.toggleCollapsed", args: { key } });
const doneToggle = (listId: string) => ({ command: "sidebar.toggleDone", args: { listId } });

describe("rowLevel", () => {
  it("is the indent as rendered: a list its depth, a task, toggle or add row one deeper, a group 0", () => {
    const rows = rowsOf({ doneOpen: new Set(["work"]) });
    const level = (key: string) => rowLevel(rows[at(rows, key)]!);
    expect(level("l:work")).toBe(1);
    expect(level("t:w1")).toBe(2);
    expect(level("t:w2")).toBe(3);
    expect(level("a:work")).toBe(2);
    expect(level("d:work")).toBe(2);
    expect(level("t:d1")).toBe(2);
    expect(level("l:deep")).toBe(2);
    expect(level("new-list")).toBe(0);
    const p = rowsOf({ groupBy: "priority" });
    expect(rowLevel(p[0]!)).toBe(0);
    expect(rowLevel(p[1]!)).toBe(2);
  });
});

describe("rowLevel and the keys over a subtask draft (add-subtask spec 2026-11-20)", () => {
  it("indents the draft one deeper than its parent; ↓ / ↑, → and the task walk skip it (no row control)", () => {
    const rows = rowsOf({ draft: { subtask: "w4" } });
    expect(keyAt(rows, at(rows, "t:w4") + 1)).toBe("s:w4");
    expect(rowLevel(rows[at(rows, "s:w4")]!)).toBe(3);
    expect(rowLevel(rows[at(rows, "s:w4")]!)).toBe(rowLevel(rows[at(rows, "t:w4")]!) + 1);
    expect(press(rows, "t:w4", "ArrowDown")).toEqual({ focus: "a:work" });
    expect(press(rows, "a:work", "ArrowUp")).toEqual({ focus: "t:w4" });
    expect(press(rows, "t:w4", "ArrowRight")).toBeUndefined();
    expect(keyAt(rows, nextTaskRow(rows, at(rows, "t:w4"), 1))).toBe("t:x1");
  });
});

describe("nextTaskRow", () => {
  it("skips lists, toggles and add rows, and stops at the ends", () => {
    const rows = rowsOf();
    expect(keyAt(rows, nextTaskRow(rows, at(rows, "l:inbox"), 1))).toBe("t:i1");
    expect(keyAt(rows, nextTaskRow(rows, at(rows, "t:i1"), 1))).toBe("t:w1");
    expect(keyAt(rows, nextTaskRow(rows, at(rows, "t:w4"), 1))).toBe("t:x1");
    expect(keyAt(rows, nextTaskRow(rows, at(rows, "t:w1"), -1))).toBe("t:i1");
    expect(nextTaskRow(rows, at(rows, "t:i1"), -1)).toBeUndefined();
    expect(nextTaskRow(rows, at(rows, "t:x1"), 1)).toBeUndefined();
  });

  it("starts before the first row (-1) or after the last (length); a start past either end counts as that end", () => {
    const rows = rowsOf();
    expect(keyAt(rows, nextTaskRow(rows, -1, 1))).toBe("t:i1");
    expect(keyAt(rows, nextTaskRow(rows, rows.length, -1))).toBe("t:x1");
    // k in a scroller taller than its rows starts below the last row.
    expect(keyAt(rows, nextTaskRow(rows, rows.length + 9, -1))).toBe("t:x1");
    expect(keyAt(rows, nextTaskRow(rows, -5, 1))).toBe("t:i1");
  });

  it("includes the done rows of an open Completed", () => {
    const rows = rowsOf({ doneOpen: new Set(["work"]) });
    expect(keyAt(rows, nextTaskRow(rows, at(rows, "t:w4"), 1))).toBe("t:d2");
    expect(keyAt(rows, nextTaskRow(rows, at(rows, "t:d1"), 1))).toBe("t:x1");
  });

  it("skips a task draft", () => {
    const rows = rowsOf({ draft: { task: { by: "list", listId: "inbox" } } });
    expect(keyAt(rows, nextTaskRow(rows, at(rows, "t:i1"), 1))).toBe("t:w1");
  });

  it("walks the flat modes' task rows across groups", () => {
    const rows = rowsOf({ groupBy: "priority" });
    const ids: string[] = [];
    for (let i = nextTaskRow(rows, -1, 1); i !== undefined; i = nextTaskRow(rows, i, 1)) ids.push(rows[i]!.key);
    expect(ids).toEqual(["t:i1", "t:w1", "t:w4", "t:x1"]);
  });
});

describe("treeKey", () => {
  it("↓ / ↑ move to the next / previous row that has a control, skipping drafts", () => {
    const rows = rowsOf({ draft: { task: { by: "list", listId: "inbox" } } });
    expect(press(rows, "l:inbox", "ArrowDown")).toEqual({ focus: "t:i1" });
    expect(press(rows, "t:i1", "ArrowDown")).toEqual({ focus: "l:work" });
    expect(press(rows, "l:work", "ArrowUp")).toEqual({ focus: "t:i1" });
    expect(press(rows, "l:inbox", "ArrowUp")).toBeUndefined();
    expect(press(rows, "new-list", "ArrowDown")).toBeUndefined();
    const listDraft = rowsOf({ draft: { list: { parentId: null } } });
    expect(press(listDraft, "new-list", "ArrowUp")).toEqual({ focus: "a:empty" });
  });

  it("Home / End go to the first / last row", () => {
    const rows = rowsOf();
    expect(press(rows, "t:w2", "Home")).toEqual({ focus: "l:inbox" });
    expect(press(rows, "t:w2", "End")).toEqual({ focus: "new-list" });
  });

  it("→ expands a collapsed list, task, closed Completed or group, else goes to the first child", () => {
    const rows = rowsOf();
    expect(press(rows, "l:work", "ArrowRight")).toEqual({ focus: "t:w1" });
    expect(press(rows, "t:w1", "ArrowRight")).toEqual({ focus: "t:w2" });
    expect(press(rows, "d:work", "ArrowRight")).toEqual(doneToggle("work"));
    expect(press(rowsOf({ doneOpen: new Set(["work"]) }), "d:work", "ArrowRight")).toEqual({ focus: "t:d2" });
    const collapsed = rowsOf({ collapsed: new Set(["work", "w1"]) });
    expect(press(collapsed, "l:work", "ArrowRight")).toEqual(collapse("work"));
    const task = rowsOf({ collapsed: new Set(["w1"]) });
    expect(press(task, "t:w1", "ArrowRight")).toEqual(collapse("w1"));
    const priority = rowsOf({ groupBy: "priority", collapsed: new Set(["p0"]) });
    expect(press(priority, "g:p0", "ArrowRight")).toEqual(collapse("p0"));
  });

  it("→ on a leaf, an add row or New list does nothing", () => {
    const rows = rowsOf();
    expect(press(rows, "t:w4", "ArrowRight")).toBeUndefined();
    expect(press(rows, "a:work", "ArrowRight")).toBeUndefined();
    expect(press(rows, "new-list", "ArrowRight")).toBeUndefined();
  });

  it("→ on an expanded list whose only child is its open draft does nothing (a draft has no row control)", () => {
    const rows = rowsOf({ draft: { task: { by: "list", listId: "empty" } } });
    expect(press(rows, "l:empty", "ArrowRight")).toBeUndefined();
  });

  it("← collapses an expanded list, task, open Completed or group", () => {
    const rows = rowsOf({ doneOpen: new Set(["work"]) });
    expect(press(rows, "l:work", "ArrowLeft")).toEqual(collapse("work"));
    expect(press(rows, "t:w2", "ArrowLeft")).toEqual(collapse("w2"));
    expect(press(rows, "d:work", "ArrowLeft")).toEqual(doneToggle("work"));
    const tags = rowsOf({ groupBy: "tag" });
    expect(press(tags, "g:t:none", "ArrowLeft")).toEqual(collapse("t:none"));
  });

  it("← goes to the parent row: a subtask's task, a task's list, a list's parent list, a toggle's list", () => {
    const rows = rowsOf({ doneOpen: new Set(["work"]), collapsed: new Set(["deep"]) });
    expect(press(rows, "t:w3", "ArrowLeft")).toEqual({ focus: "t:w2" });
    expect(press(rows, "t:w4", "ArrowLeft")).toEqual({ focus: "l:work" });
    expect(press(rows, "t:d1", "ArrowLeft")).toEqual({ focus: "l:work" });
    expect(press(rows, "a:work", "ArrowLeft")).toEqual({ focus: "l:work" });
    expect(press(rows, "l:deep", "ArrowLeft")).toEqual({ focus: "l:work" });
    expect(press(rows, "t:i1", "ArrowLeft")).toEqual({ focus: "l:inbox" });
  });

  it("← on a collapsed top-level list (the Inbox) has nowhere to go", () => {
    const rows = rowsOf({ collapsed: new Set(["inbox"]) });
    expect(press(rows, "l:inbox", "ArrowLeft")).toBeUndefined();
    expect(press(rows, "new-list", "ArrowLeft")).toBeUndefined();
  });

  it("← on a task in a flat mode goes to its group", () => {
    const p = rowsOf({ groupBy: "priority" });
    expect(press(p, "t:w4", "ArrowLeft")).toEqual({ focus: "g:p0" });
    expect(press(p, "a:p0", "ArrowLeft")).toEqual({ focus: "g:p0" });
    const e = fakeEngine({
      lists: [inbox],
      tags: [tag("g1", { name: "work" })],
      tasks: [todo("t1", "inbox", "a")],
      taskTags: [taskTag("t1", "g1")],
    });
    const t = sidebarRows(e, opts({ groupBy: "tag" }), early);
    expect(press(t, "t:g1:t1", "ArrowLeft")).toEqual({ focus: "g:t:g1" });
    expect(press(t, "g:t:g1", "ArrowRight")).toEqual({ focus: "t:g1:t1" });
  });

  it("answers nothing for an index outside the rows, and null for a key that is no tree key", () => {
    const rows = rowsOf();
    expect(treeKey(rows, -1, "ArrowDown")).toBeUndefined();
    expect(treeKey(rows, rows.length, "ArrowUp")).toBeUndefined();
    expect(treeKey(rows, 0, "j")).toBeNull();
    expect(treeKey(rows, 0, "Enter")).toBeNull();
  });
});
