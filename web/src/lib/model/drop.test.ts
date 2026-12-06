import { describe, expect, it } from "vitest";
import { ListKind, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { list, repeating, tag, task, taskTag, ts } from "../../../test/sync-fixtures";
import { END_INDEX, groupItems, liftedRows, resolveDrop, taskPlace, type DragItem, type DragMember, type DropRules } from "./drop";
import { canMoveList } from "./list";
import { canNest } from "./task";
import { sidebarRows as buildRows, type Row, type SidebarRowsOptions } from "./sidebar";

const H = 32;
/** y inside row `i`, `f` of the way down it. */
const at = (i: number, f: number) => (i + f) * H;

const inbox = list("inbox", { kind: ListKind.INBOX, sortKey: "a0" });
const todo = (id: string, listId: string, sortKey: string, over: Parameters<typeof task>[1] = {}) =>
  task(id, { listId, sortKey, status: TaskStatus.TODO, ...over });
const opts = (o: Partial<SidebarRowsOptions> = {}): SidebarRowsOptions => ({
  groupBy: "list",
  collapsed: new Set(),
  doneOpen: new Set(),
  lingering: new Set(),
  ...o,
});
// The older tests are about the rest of the rows: they drop the add rows and task drafts (clock at 0,
// inside the Completed window of the fixtures); "resolveDrop, add rows" covers those.
const sidebarRows = (e: Parameters<typeof buildRows>[0], o: SidebarRowsOptions): Row[] =>
  buildRows(e, o, { now: () => 0 }).filter((r) => r.kind !== "add-task" && r.kind !== "task-draft");
const allowAll = { canMoveList: () => true, canNest: () => true };
type Engine = ReturnType<typeof fakeEngine>;
/** The real rules over an engine, as the sidebar passes them. */
const rulesOf = (e: Engine) => ({
  canMoveList: (id: string, p: string | null) => canMoveList(e, id, p),
  canNest: (id: string, p: string | null, l: string, copy = false) => canNest(e, id, p, l, copy),
});
const NONE = { target: { kind: "none" }, indicator: { kind: "none" } };
// No target because the rules refuse it: the only case the sidebar shows as "not allowed" (spec §5.4).
const BLOCKED = { target: { kind: "none" }, indicator: { kind: "blocked" } };

describe("resolveDrop, task in List mode", () => {
  // 0 l:inbox, 1 l:work, 2 t:t1, 3 t:t2, 4 d:work, 5 l:home, 6 t:t3, 7 new-list
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" }), list("home", { sortKey: "c" })],
    tasks: [
      todo("t1", "work", "a"),
      todo("t2", "work", "b"),
      task("d1", { listId: "work", sortKey: "c", status: TaskStatus.DONE, completedAt: ts(5) }),
      todo("t3", "home", "a"),
    ],
  });
  const rows = sidebarRows(e, opts());
  const rules = rulesOf(e);
  const drop = (id: string, y: number, r = rows) => resolveDrop(r, { kind: "task", id }, y, H, rules);

  it("over the bottom quarter of a task row: after it, same parent, with a line", () => {
    expect(drop("t3", at(2, 0.9))).toEqual({
      target: { kind: "task-move", listId: "work", parentTaskId: null, index: 1 },
      indicator: { kind: "line", beforeRow: 3, depth: 1 },
    });
    expect(drop("t3", at(2, 0.75)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: null, index: 1 });
  });

  it("over the top quarter: before it", () => {
    expect(drop("t3", at(2, 0.1))).toEqual({
      target: { kind: "task-move", listId: "work", parentTaskId: null, index: 0 },
      indicator: { kind: "line", beforeRow: 2, depth: 1 },
    });
  });

  it("over the middle half: inside it, at the end of its open children", () => {
    expect(drop("t3", at(2, 0.25))).toEqual({
      target: { kind: "task-move", listId: "work", parentTaskId: "t1", index: 0 },
      indicator: { kind: "inside", row: 2 },
    });
    expect(drop("t3", at(2, 0.74)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: "t1", index: 0 });
    expect(drop("t1", at(3, 0.5)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: "t2", index: 0 });
  });

  it("reorders inside a list; the index excludes the moved task (R4)", () => {
    expect(drop("t1", at(3, 0.9)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: null, index: 1 });
    expect(drop("t2", at(2, 0.1)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: null, index: 0 });
  });

  it("its own slot is none, wherever the pointer is around it", () => {
    for (const f of [0.1, 0.5, 0.9]) expect(drop("t1", at(2, f))).toEqual(NONE); // own row, inside itself included
    expect(drop("t1", at(3, 0.1))).toEqual(NONE); // before the next one
    expect(drop("t2", at(2, 0.9))).toEqual(NONE); // after the previous one
    expect(drop("t2", at(1, 0.5))).toEqual(NONE); // the header means the end, and t2 is already last
  });

  it("over a list header: the end of that list's top level, inside indicator", () => {
    expect(drop("t3", at(1, 0.5))).toEqual({
      target: { kind: "task-move", listId: "work", parentTaskId: null, index: 2 },
      indicator: { kind: "inside", row: 1 },
    });
    expect(drop("t1", at(1, 0.5)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: null, index: 1 });
    expect(drop("t3", at(0, 0.5)).target).toEqual({ kind: "task-move", listId: "inbox", parentTaskId: null, index: 0 });
  });

  it("over a collapsed list header: still its end", () => {
    const c = sidebarRows(e, opts({ collapsed: new Set(["work"]) }));
    expect(c.map((r) => r.key)).toEqual(["l:inbox", "l:work", "l:home", "t:t3", "new-list"]);
    expect(drop("t3", at(1, 0.5), c)).toEqual({
      target: { kind: "task-move", listId: "work", parentTaskId: null, index: 2 },
      indicator: { kind: "inside", row: 1 },
    });
  });

  it("over a done-toggle, a done task, new-list: none; a done task is not draggable", () => {
    expect(drop("t3", at(4, 0.5))).toEqual(NONE);
    expect(drop("t3", at(7, 0.5))).toEqual(NONE);
    const open = sidebarRows(e, opts({ doneOpen: new Set(["work"]) }));
    expect(open[5]).toMatchObject({ kind: "task", id: "d1", done: true });
    for (const f of [0.1, 0.5, 0.9]) expect(drop("t3", at(5, f), open)).toEqual(NONE);
    expect(drop("d1", at(1, 0.5), open)).toEqual(NONE);
  });

  it("lingering rows are neither targets nor sources", () => {
    const l = sidebarRows(e, opts({ lingering: new Set(["d1"]) }));
    expect(l.map((r) => r.key)).toEqual(["l:inbox", "l:work", "t:t1", "t:t2", "t:d1", "l:home", "t:t3", "new-list"]);
    for (const f of [0.1, 0.5, 0.9]) expect(drop("t3", at(4, f), l)).toEqual(NONE);
    expect(drop("d1", at(1, 0.5), l)).toEqual(NONE);
  });

  it("outside the rows, or an item that is not in them (trashed meanwhile): none", () => {
    expect(drop("t3", -5)).toEqual(NONE);
    expect(drop("t3", at(99, 0))).toEqual(NONE);
    expect(drop("gone", at(2, 0.75))).toEqual(NONE);
  });
});

describe("resolveDrop, task in the subtask tree", () => {
  // 0 l:inbox, 1 l:work, 2 t:a, 3 t:a1, 4 t:a2, 5 t:a2x, 6 t:b, 7 l:home, 8 t:h, 9 new-list
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" }), list("home", { sortKey: "c" })],
    tasks: [
      todo("a", "work", "a"),
      todo("b", "work", "b"),
      todo("a1", "work", "a", { parentTaskId: "a" }),
      todo("a2", "work", "b", { parentTaskId: "a" }),
      todo("a2x", "work", "a", { parentTaskId: "a2" }),
      todo("h", "home", "a"),
    ],
  });
  const rows = sidebarRows(e, opts());
  const rules = rulesOf(e);
  const drop = (id: string, y: number, r = rows) => resolveDrop(r, { kind: "task", id }, y, H, rules);
  const move = (listId: string, parentTaskId: string | null, index: number) => ({ kind: "task-move", listId, parentTaskId, index });

  it("has the rows the cases below assume", () => {
    expect(rows.map((r) => r.key)).toEqual(["l:inbox", "l:work", "t:a", "t:a1", "t:a2", "t:a2x", "t:b", "l:home", "t:h", "new-list"]);
  });

  it("nesting a repeating task under another task is blocked (M5b A6, through canNest)", () => {
    const r = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [todo("a", "work", "a"), repeating("rep", "FREQ=DAILY", "2026-11-16", { listId: "work", sortKey: "b" })],
    });
    const rrows = sidebarRows(r, opts());
    expect(rrows.map((x) => x.key)).toEqual(["l:inbox", "l:work", "t:a", "t:rep", "new-list"]);
    expect(resolveDrop(rrows, { kind: "task", id: "rep" }, at(2, 0.5), H, rulesOf(r))).toEqual(BLOCKED);
    // Between top-level rows it still moves.
    expect(resolveDrop(rrows, { kind: "task", id: "rep" }, at(2, 0.1), H, rulesOf(r)).target).toEqual(move("work", null, 0));
  });

  it("inside a parent: the end of its open children", () => {
    expect(drop("h", at(2, 0.5))).toEqual({ target: move("work", "a", 2), indicator: { kind: "inside", row: 2 } });
    expect(drop("a2x", at(2, 0.5)).target).toEqual(move("work", "a", 2));
    expect(drop("a1", at(2, 0.5)).target).toEqual(move("work", "a", 1)); // from first to last child
    expect(drop("a2", at(2, 0.5))).toEqual(NONE); // already its last child
    expect(drop("h", at(5, 0.5)).target).toEqual(move("work", "a2x", 0)); // a leaf
  });

  it("after a parent: its next sibling slot, the line below its whole subtree", () => {
    expect(drop("h", at(2, 0.9))).toEqual({ target: move("work", null, 1), indicator: { kind: "line", beforeRow: 6, depth: 1 } });
    expect(drop("h", at(4, 0.9))).toEqual({ target: move("work", "a", 2), indicator: { kind: "line", beforeRow: 6, depth: 2 } });
    expect(drop("h", at(5, 0.9))).toEqual({ target: move("work", "a2", 1), indicator: { kind: "line", beforeRow: 6, depth: 3 } });
  });

  it("before a subtask: same parent, counted among its siblings", () => {
    expect(drop("h", at(3, 0.1))).toEqual({ target: move("work", "a", 0), indicator: { kind: "line", beforeRow: 3, depth: 2 } });
    expect(drop("a2", at(3, 0.1)).target).toEqual(move("work", "a", 0));
    expect(drop("a1", at(4, 0.9)).target).toEqual(move("work", "a", 1));
    expect(drop("a1", at(4, 0.1))).toEqual(NONE); // its own slot
  });

  it("out of a parent: before a top-level task, or onto a list header (the end of its top level)", () => {
    expect(drop("a2x", at(6, 0.1)).target).toEqual(move("work", null, 1));
    expect(drop("a2x", at(7, 0.5))).toEqual({ target: move("home", null, 1), indicator: { kind: "inside", row: 7 } });
    expect(drop("a1", at(1, 0.5)).target).toEqual(move("work", null, 2)); // a subtask is not counted in openCount
  });

  it("into itself is plain none; into one of its descendants is blocked", () => {
    expect(drop("a", at(2, 0.5))).toEqual(NONE);
    expect(drop("a", at(3, 0.5))).toEqual(BLOCKED); // inside a1
    expect(drop("a", at(3, 0.9))).toEqual(BLOCKED); // after a1: parent a = itself
    expect(drop("a", at(5, 0.1))).toEqual(BLOCKED); // before a2x: parent a2
    expect(drop("a2", at(5, 0.5))).toEqual(BLOCKED); // inside its own child
  });

  it("a collapsed task is a leaf: after = right below it; inside = its end, whose size the rows do not know", () => {
    const c = sidebarRows(e, opts({ collapsed: new Set(["a"]) }));
    expect(c.map((r) => r.key)).toEqual(["l:inbox", "l:work", "t:a", "t:b", "l:home", "t:h", "new-list"]);
    expect(drop("h", at(2, 0.9), c)).toEqual({ target: move("work", null, 1), indicator: { kind: "line", beforeRow: 3, depth: 1 } });
    expect(drop("h", at(2, 0.5), c)).toEqual({ target: move("work", "a", END_INDEX), indicator: { kind: "inside", row: 2 } });
  });

  it("asks the rules about the final (id, parent, list)", () => {
    const seen: [string, string | null, string][] = [];
    const spy = { ...rules, canNest: (id: string, p: string | null, l: string) => (seen.push([id, p, l]), true) };
    resolveDrop(rows, { kind: "task", id: "h" }, at(4, 0.9), H, spy);
    resolveDrop(rows, { kind: "task", id: "h" }, at(1, 0.5), H, spy);
    expect(seen).toEqual([["h", "a", "work"], ["h", null, "work"]]);
    expect(resolveDrop(rows, { kind: "task", id: "h" }, at(2, 0.5), H, { ...rules, canNest: () => false })).toEqual(BLOCKED);
    expect(resolveDrop(rows, { kind: "task", id: "a1" }, at(4, 0.1), H, { ...rules, canNest: () => false })).toEqual(NONE); // own slot
  });

  it("deeper than 10 is blocked (Review Focus 5: a 3-level subtree under a depth-8 task)", () => {
    const chain = Array.from({ length: 8 }, (_, k) => todo(`c${k + 1}`, "deep", "a", k === 0 ? {} : { parentTaskId: `c${k}` }));
    const d = fakeEngine({
      lists: [inbox, list("deep", { sortKey: "b" })],
      tasks: [
        ...chain,
        todo("s", "deep", "b"),
        todo("s1", "deep", "a", { parentTaskId: "s" }),
        todo("s2", "deep", "a", { parentTaskId: "s1" }),
      ],
    });
    const r = sidebarRows(d, opts());
    // 0 l:inbox, 1 l:deep, 2..9 t:c1..t:c8 (depth 1..8), 10 t:s, 11 t:s1, 12 t:s2
    expect(r.map((x) => x.key).slice(2, 13)).toEqual(["t:c1", "t:c2", "t:c3", "t:c4", "t:c5", "t:c6", "t:c7", "t:c8", "t:s", "t:s1", "t:s2"]);
    expect(r[9]).toMatchObject({ id: "c8", depth: 8 });
    const dr = (y: number) => resolveDrop(r, { kind: "task", id: "s" }, y, H, rulesOf(d));
    expect(dr(at(9, 0.5))).toEqual(BLOCKED); // 8 + 3 = 11
    expect(dr(at(9, 0.9)).target).toEqual(move("deep", "c7", 1)); // after c8 = under c7: 7 + 3 = 10
    expect(dr(at(8, 0.5)).target).toEqual(move("deep", "c7", 1));
  });
});

describe("resolveDrop, task in Priority mode", () => {
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" })],
    tasks: [
      todo("t1", "work", "a", { priority: 3 }),
      todo("t2", "work", "b", { priority: 3 }),
      todo("t3", "inbox", "a", { priority: 0 }),
    ],
  });
  // 0 g:p3, 1 t1, 2 t2, 3 g:p2, 4 g:p1, 5 g:p0, 6 t3
  const rows = sidebarRows(e, opts({ groupBy: "priority" }));
  const drop = (id: string, y: number) => resolveDrop(rows, { kind: "task", id }, y, H, rulesOf(e));

  it("any row of a group sets its priority; the indicator is the group header", () => {
    expect(drop("t3", at(1, 0.5))).toEqual({ target: { kind: "task-priority", priority: 3 }, indicator: { kind: "inside", row: 0 } });
    expect(drop("t3", at(0, 0.5)).target).toEqual({ kind: "task-priority", priority: 3 });
    expect(drop("t3", at(4, 0.5))).toEqual({ target: { kind: "task-priority", priority: 1 }, indicator: { kind: "inside", row: 4 } });
    expect(drop("t3", at(3, 0.9)).target).toEqual({ kind: "task-priority", priority: 2 });
  });

  it("its own group is none; there is no reordering", () => {
    expect(drop("t3", at(5, 0.5))).toEqual(NONE);
    expect(drop("t3", at(6, 0.5))).toEqual(NONE);
    expect(drop("t1", at(2, 0.9))).toEqual(NONE);
  });
});

describe("resolveDrop, notes (notes spec §5.2, §5.3)", () => {
  const note = (id: string, listId: string, sortKey: string, over: Parameters<typeof task>[1] = {}) =>
    task(id, { listId, sortKey, status: TaskStatus.NOTE, ...over });
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" })],
    tasks: [todo("t1", "work", "a", { priority: 3 }), note("n", "work", "b"), todo("t2", "inbox", "a"), note("s", "work", "a", { parentTaskId: "t1" })],
  });
  const pr = sidebarRows(e, opts({ groupBy: "priority" })); // 0 g:p3, 1 t1, 2 g:p2, 3 g:p1, 4 g:p0, 5 t2, 6 n
  const ph = (p: number) => pr.findIndex((r) => r.kind === "group" && r.group.by === "priority" && r.group.priority === p);
  const rules = rulesOf(e);

  it("Priority mode: a note sits in No priority; on another group it is refused (not allowed), on group 0 allowed with no priority change", () => {
    expect(pr.map((r) => r.key)).toEqual(["g:p3", "t:t1", "g:p2", "g:p1", "g:p0", "t:t2", "t:n"]);
    expect(resolveDrop(pr, { kind: "task", id: "n" }, at(ph(3), 0.5), H, rules)).toEqual(BLOCKED);
    expect(resolveDrop(pr, { kind: "task", id: "n" }, at(1, 0.5), H, rules)).toEqual(BLOCKED);
    expect(resolveDrop(pr, { kind: "task", id: "n" }, at(ph(0), 0.5), H, rules)).toEqual(NONE); // its own group: nothing to change, not refused
    // A copy (⌥) of a note: group 0 is a target (the copy keeps priority 0), another group refused.
    const copy = { ...rules, copy: true };
    expect(resolveDrop(pr, { kind: "task", id: "n" }, at(ph(0), 0.5), H, copy).target).toEqual({ kind: "task-priority", priority: 0 });
    expect(resolveDrop(pr, { kind: "task", id: "n" }, at(ph(2), 0.5), H, copy)).toEqual(BLOCKED);
  });

  it("Priority mode, a group: every member a note is refused on another priority group; a mixed group is allowed; group 0 is not refused", () => {
    const g = fakeEngine({
      lists: [inbox],
      tasks: [todo("t1", "inbox", "a", { priority: 3 }), note("n1", "inbox", "b"), note("n2", "inbox", "c")],
    });
    const rows = sidebarRows(g, opts({ groupBy: "priority" }));
    const h = (p: number) => rows.findIndex((r) => r.kind === "group" && r.group.by === "priority" && r.group.priority === p);
    const member = (id: string): DragMember => ({ id, key: `t:${id}` });
    const notes: DragItem = { kind: "task", id: "n1", key: "t:n1", group: [member("n1"), member("n2")] };
    const mixed: DragItem = { kind: "task", id: "n1", key: "t:n1", group: [member("n1"), member("t1")] };
    const r = rulesOf(g);
    expect(resolveDrop(rows, notes, at(h(2), 0.5), H, r)).toEqual(BLOCKED);
    expect(resolveDrop(rows, notes, at(h(3), 0.5), H, r)).toEqual(BLOCKED);
    // A copy of notes is refused as well (a copy of a note has no priority either).
    expect(resolveDrop(rows, notes, at(h(2), 0.5), H, { ...r, copy: true })).toEqual(BLOCKED);
    expect(resolveDrop(rows, mixed, at(h(2), 0.5), H, r).target).toEqual({ kind: "task-priority", priority: 2 });
    // "No priority" is no refusal for notes.
    expect(resolveDrop(rows, notes, at(h(0), 0.5), H, r).indicator).not.toEqual({ kind: "blocked" });
  });

  it("an outside drag of a note subtask: another priority refused, group 0 nothing to change", () => {
    const outside: DropRules = { ...rules, source: (id) => taskPlace(e, id) };
    expect(taskPlace(e, "s")).toEqual({ listId: "work", parentTaskId: "t1", priority: 0, tagIds: [], hidden: false, note: true });
    expect(resolveDrop(pr, { kind: "task", id: "s" }, at(ph(3), 0.5), H, outside)).toEqual(BLOCKED);
    expect(resolveDrop(pr, { kind: "task", id: "s" }, at(ph(0), 0.5), H, outside)).toEqual(NONE);
    expect(resolveDrop(pr, { kind: "task", id: "s" }, at(ph(0), 0.5), H, { ...outside, copy: true }).target).toEqual({ kind: "task-priority", priority: 0 });
  });

  it("List mode: a note is a row the indexes count, so a list's end is after its notes", () => {
    const rows = sidebarRows(e, opts({ collapsed: new Set(["t1"]) })); // 0 l:inbox, 1 t:t2, 2 l:work, 3 t:t1, 4 t:n, 5 new-list
    expect(rows.map((r) => r.key)).toEqual(["l:inbox", "t:t2", "l:work", "t:t1", "t:n", "new-list"]);
    expect(rows[2]).toMatchObject({ openCount: 1, topCount: 2 });
    expect(resolveDrop(rows, { kind: "task", id: "t2" }, at(2, 0.5), H, rules).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: null, index: 2 });
    expect(resolveDrop(rows, { kind: "task", id: "n" }, at(2, 0.5), H, rules)).toEqual(NONE); // already the end
    expect(resolveDrop(rows, { kind: "task", id: "t1" }, at(2, 0.5), H, rules).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: null, index: 1 });
    expect(resolveDrop(rows, { kind: "task", id: "t2" }, at(4, 0.9), H, rules).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: null, index: 2 });
    // A note is a parent too: inside it.
    expect(resolveDrop(rows, { kind: "task", id: "t2" }, at(4, 0.5), H, rules).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: "n", index: 0 });
  });
});

describe("resolveDrop, task in Tag mode", () => {
  const e = fakeEngine({
    lists: [inbox],
    tags: [tag("g1", { name: "a" }), tag("g2", { name: "b" })],
    tasks: [todo("t1", "inbox", "a"), todo("t2", "inbox", "b"), todo("t3", "inbox", "c")],
    taskTags: [taskTag("t1", "g1"), taskTag("t2", "g1"), taskTag("t2", "g2")],
  });
  // 0 g:t:g1, 1 t:g1:t1, 2 t:g1:t2, 3 g:t:g2, 4 t:g2:t2, 5 g:t:none, 6 t:none:t3
  const rows = sidebarRows(e, opts({ groupBy: "tag" }));
  const drop = (id: string, key: string | undefined, y: number) => resolveDrop(rows, { kind: "task", id, key }, y, H, rulesOf(e));

  it("has the rows the cases below assume", () => {
    expect(rows.map((r) => r.key)).toEqual(["g:t:g1", "t:g1:t1", "t:g1:t2", "g:t:g2", "t:g2:t2", "g:t:none", "t:none:t3"]);
  });

  it("another group: retag from the source row's group to it; the indicator is its header", () => {
    expect(drop("t1", "t:g1:t1", at(3, 0.5))).toEqual({ target: { kind: "task-retag", from: "g1", to: "g2" }, indicator: { kind: "inside", row: 3 } });
    expect(drop("t1", "t:g1:t1", at(4, 0.1)).target).toEqual({ kind: "task-retag", from: "g1", to: "g2" });
    expect(drop("t2", "t:g2:t2", at(1, 0.5)).target).toEqual({ kind: "task-retag", from: "g2", to: "g1" });
    expect(drop("t2", "t:g1:t2", at(4, 0.5)).target).toEqual({ kind: "task-retag", from: "g1", to: "g2" });
    expect(drop("t3", "t:none:t3", at(0, 0.5)).target).toEqual({ kind: "task-retag", from: null, to: "g1" });
  });

  it("No tags is to: null", () => {
    expect(drop("t1", "t:g1:t1", at(5, 0.5))).toEqual({ target: { kind: "task-retag", from: "g1", to: null }, indicator: { kind: "inside", row: 5 } });
    expect(drop("t2", "t:g2:t2", at(6, 0.5)).target).toEqual({ kind: "task-retag", from: "g2", to: null });
  });

  it("its own group is none", () => {
    expect(drop("t1", "t:g1:t1", at(0, 0.5))).toEqual(NONE);
    expect(drop("t1", "t:g1:t1", at(2, 0.5))).toEqual(NONE);
    expect(drop("t2", "t:g2:t2", at(3, 0.5))).toEqual(NONE);
    expect(drop("t3", "t:none:t3", at(6, 0.5))).toEqual(NONE);
  });

  it("without a row key, the task's first row is the source; a stale key falls back the same way", () => {
    expect(drop("t2", undefined, at(1, 0.5))).toEqual(NONE); // first row: g1
    expect(drop("t2", undefined, at(4, 0.5)).target).toEqual({ kind: "task-retag", from: "g1", to: "g2" });
    expect(drop("t2", "t:gone:t2", at(4, 0.5)).target).toEqual({ kind: "task-retag", from: "g1", to: "g2" });
  });

  it("a lingering row is no source", () => {
    const d = fakeEngine({
      lists: [inbox],
      tags: [tag("g1", { name: "a" })],
      tasks: [task("t1", { listId: "inbox", status: TaskStatus.DONE, completedAt: ts(1) })],
      taskTags: [taskTag("t1", "g1")],
    });
    const r = sidebarRows(d, opts({ groupBy: "tag", lingering: new Set(["t1"]) }));
    expect(r.map((x) => x.key)).toEqual(["g:t:g1", "t:g1:t1", "g:t:none"]);
    expect(resolveDrop(r, { kind: "task", id: "t1", key: "t:g1:t1" }, at(2, 0.5), H, rulesOf(d))).toEqual(NONE);
  });
});

describe("resolveDrop, list", () => {
  // 0 l:inbox, 1 l:a, 2 l:a1, 3 l:a2, 4 l:b, 5 new-list
  const e = fakeEngine({
    lists: [
      inbox,
      list("a", { sortKey: "b" }),
      list("a1", { parentId: "a", sortKey: "a" }),
      list("a2", { parentId: "a", sortKey: "b" }),
      list("b", { sortKey: "c" }),
    ],
  });
  const rows = sidebarRows(e, opts());
  const rules = rulesOf(e);
  const drop = (id: string, y: number, r = rows, rl: DropRules = rules) => resolveDrop(r, { kind: "list", id }, y, H, rl);

  it("top quarter: before, in the row's parent (R3: the Inbox is not counted)", () => {
    expect(drop("b", at(1, 0.1))).toEqual({
      target: { kind: "list-move", parentId: null, index: 0 },
      indicator: { kind: "line", beforeRow: 1, depth: 1 },
    });
    expect(drop("a1", at(4, 0.1)).target).toEqual({ kind: "list-move", parentId: null, index: 1 });
    expect(drop("a2", at(2, 0.1))).toEqual({
      target: { kind: "list-move", parentId: "a", index: 0 },
      indicator: { kind: "line", beforeRow: 2, depth: 2 },
    });
  });

  it("bottom quarter: after", () => {
    expect(drop("a1", at(4, 0.9))).toEqual({
      target: { kind: "list-move", parentId: null, index: 2 },
      indicator: { kind: "line", beforeRow: 5, depth: 1 },
    });
    expect(drop("b", at(2, 0.9)).target).toEqual({ kind: "list-move", parentId: "a", index: 1 });
  });

  it("after a list with content: the line is below its whole section, not under its header", () => {
    // a has two child lists; the line for "after a" goes before b
    expect(drop("b", at(1, 0.9))).toEqual(NONE); // b is already right after a
    expect(drop("a2", at(1, 0.9)).indicator).toEqual({ kind: "line", beforeRow: 4, depth: 1 });
    expect(drop("a2", at(1, 0.9)).target).toEqual({ kind: "list-move", parentId: null, index: 1 });
    const t = fakeEngine({
      lists: [
        inbox,
        list("a", { sortKey: "b" }),
        list("a1", { parentId: "a", sortKey: "a" }),
        list("b", { sortKey: "c" }),
        list("c", { sortKey: "d" }),
      ],
      tasks: [
        todo("i1", "inbox", "a"),
        todo("i2", "inbox", "b"),
        todo("ta", "a", "a"),
        task("da", { listId: "a", sortKey: "b", status: TaskStatus.DONE, completedAt: ts(1) }),
        todo("ta1", "a1", "a"),
      ],
    });
    const r = sidebarRows(t, opts({ doneOpen: new Set(["a"]) }));
    expect(r.map((x) => x.key)).toEqual([
      "l:inbox", "t:i1", "t:i2", "l:a", "t:ta", "d:a", "t:da", "l:a1", "t:ta1", "l:b", "l:c", "new-list",
    ]);
    const rl = rulesOf(t);
    // after the expanded a: before b (row 9), at depth 1
    expect(drop("c", at(3, 0.9), r, rl)).toEqual({
      target: { kind: "list-move", parentId: null, index: 1 },
      indicator: { kind: "line", beforeRow: 9, depth: 1 },
    });
    // after the Inbox with its tasks: before a (row 3), first custom slot
    expect(drop("c", at(0, 0.9), r, rl)).toEqual({
      target: { kind: "list-move", parentId: null, index: 0 },
      indicator: { kind: "line", beforeRow: 3, depth: 1 },
    });
    // after the last list: before new-list; after a nested list with a subtree below it: before the next sibling
    expect(drop("a", at(10, 0.9), r, rl).indicator).toEqual({ kind: "line", beforeRow: 11, depth: 1 });
    expect(drop("b", at(7, 0.9), r, rl)).toEqual({
      target: { kind: "list-move", parentId: "a", index: 1 },
      indicator: { kind: "line", beforeRow: 9, depth: 2 },
    });
    // the bottom quarter of a and the top quarter of the next sibling share target and line
    expect(drop("c", at(9, 0.1), r, rl)).toEqual(drop("c", at(3, 0.9), r, rl));
  });

  it("after the last list, and before a draft, the line goes above new-list / the draft", () => {
    const t = fakeEngine({ lists: [inbox, list("a", { sortKey: "b" }), list("b", { sortKey: "c" })] });
    const withDraft = sidebarRows(t, opts({ draft: { list: { parentId: null } } }));
    expect(withDraft.map((x) => x.key)).toEqual(["l:inbox", "l:a", "l:b", "draft", "new-list"]);
    const rl = rulesOf(t);
    expect(drop("a", at(2, 0.9), withDraft, rl).indicator).toEqual({ kind: "line", beforeRow: 3, depth: 1 });
    const plain = sidebarRows(t, opts());
    expect(drop("a", at(2, 0.9), plain, rl).indicator).toEqual({ kind: "line", beforeRow: 3, depth: 1 });
  });

  it("middle half: inside, at the end of its children", () => {
    expect(drop("b", at(1, 0.5))).toEqual({
      target: { kind: "list-move", parentId: "a", index: 2 },
      indicator: { kind: "inside", row: 1 },
    });
    expect(drop("a1", at(4, 0.5)).target).toEqual({ kind: "list-move", parentId: "b", index: 0 });
  });

  it("a collapsed list: inside is its end, whose size the rows do not know", () => {
    const c = sidebarRows(e, opts({ collapsed: new Set(["a"]) }));
    expect(c.map((r) => r.key)).toEqual(["l:inbox", "l:a", "l:b", "new-list"]);
    expect(drop("b", at(1, 0.5), c)).toEqual({
      target: { kind: "list-move", parentId: "a", index: END_INDEX },
      indicator: { kind: "inside", row: 1 },
    });
  });

  it("a task or done-toggle row counts as its list's middle", () => {
    const t = fakeEngine({
      lists: [inbox, list("a", { sortKey: "b" }), list("b", { sortKey: "c" })],
      tasks: [
        todo("t1", "a", "a"),
        task("d1", { listId: "a", sortKey: "b", status: TaskStatus.DONE, completedAt: ts(1) }),
      ],
    });
    const r = sidebarRows(t, opts());
    expect(r.map((x) => x.key)).toEqual(["l:inbox", "l:a", "t:t1", "d:a", "l:b", "new-list"]);
    const rl = rulesOf(t);
    for (const row of [2, 3]) {
      expect(drop("b", at(row, 0.9), r, rl)).toEqual({
        target: { kind: "list-move", parentId: "a", index: 0 },
        indicator: { kind: "inside", row: 1 },
      });
    }
  });

  it("its own place is none: before or after itself, next to its neighbours, last child of the parent", () => {
    expect(drop("a", at(1, 0.1))).toEqual(NONE);
    expect(drop("a", at(1, 0.9))).toEqual(NONE);
    expect(drop("b", at(1, 0.9))).toEqual(NONE); // right after a
    expect(drop("a1", at(3, 0.1))).toEqual(NONE); // before a2 = own slot
    expect(drop("a", at(0, 0.9))).toEqual(NONE); // right after the Inbox = own slot
    expect(drop("a2", at(1, 0.5))).toEqual(NONE); // end of a, where it already is
  });

  it("inside itself is plain none; into one of its descendants is blocked (the rules say no)", () => {
    expect(drop("a", at(1, 0.5))).toEqual(NONE);
    expect(drop("a", at(2, 0.5))).toEqual(BLOCKED);
    expect(drop("a", at(3, 0.9))).toEqual(BLOCKED);
  });

  it("a target the rules refuse is blocked; its own slot stays plain none even under refusing rules", () => {
    expect(drop("b", at(1, 0.5), rows, { ...allowAll, canMoveList: () => false })).toEqual(BLOCKED);
    expect(drop("a", at(1, 0.9), rows, { ...allowAll, canMoveList: () => false })).toEqual(NONE);
    const seen: [string, string | null][] = [];
    drop("a1", at(4, 0.1), rows, { ...allowAll, canMoveList: (id, p) => (seen.push([id, p]), true) });
    expect(seen).toEqual([["a1", null]]);
  });

  it("nothing goes before the Inbox or into it; after it is the first custom slot", () => {
    expect(drop("b", at(0, 0.1))).toEqual(NONE);
    expect(drop("b", at(0, 0.5))).toEqual(BLOCKED); // `canMoveList` refuses the Inbox as a parent
    expect(drop("b", at(0, 0.9)).target).toEqual({ kind: "list-move", parentId: null, index: 0 });
    // even where the rules would allow everything the Inbox keeps its place
    expect(resolveDrop(rows, { kind: "list", id: "b" }, at(0, 0.1), H, allowAll)).toEqual(NONE);
  });

  it("the Inbox is never dragged; a missing item, new-list and out-of-range y are none", () => {
    expect(drop("inbox", at(4, 0.9))).toEqual(NONE);
    expect(resolveDrop(rows, { kind: "list", id: "inbox" } as DragItem, at(4, 0.9), H, allowAll)).toEqual(NONE);
    expect(drop("gone", at(1, 0.1))).toEqual(NONE);
    expect(drop("b", at(5, 0.5))).toEqual(NONE);
    expect(drop("b", -1)).toEqual(NONE);
    expect(drop("b", at(40, 0))).toEqual(NONE);
  });

  it("a list dragged in Priority mode has no row: none", () => {
    const p = sidebarRows(e, opts({ groupBy: "priority" }));
    expect(drop("b", at(1, 0.5), p)).toEqual(NONE);
  });
});

describe("resolveDrop, a list group (list multi-selection spec §4.3)", () => {
  const lists = (...more: ReturnType<typeof list>[]) => fakeEngine({ lists: [inbox, ...more] });
  const flat = (order: string[]) => lists(...order.map((id, i) => list(id, { sortKey: String.fromCharCode(98 + i) })));
  const group = (rows: Row[], ids: string[], y: number, rl: DropRules = allowAll) =>
    resolveDrop(rows, { kind: "list", id: ids[0]!, group: ids }, y, H, rl);

  // 0 l:inbox, 1 l:A, 2 l:B, 3 l:C, 4 l:D, 5 new-list
  const engine = flat(["A", "B", "C", "D"]);
  const rows = sidebarRows(engine, opts());
  const AC = ["A", "C"];

  it("a group before a non-member: index counts no member", () => {
    expect(group(rows, AC, at(4, 0.1))).toEqual({
      target: { kind: "list-move", parentId: null, index: 1 },
      indicator: { kind: "line", beforeRow: 4, depth: 1 },
    });
    // After D: A and C are moved out of the count, B and D remain.
    expect(group(rows, AC, at(4, 0.9)).target).toEqual({ kind: "list-move", parentId: null, index: 2 });
  });

  it("a group before / after a member is valid against its neighbours", () => {
    expect(group(rows, AC, at(3, 0.1)).target).toEqual({ kind: "list-move", parentId: null, index: 1 });
    // After a member: the member is no neighbour to count.
    expect(group(rows, AC, at(3, 0.9)).target).toEqual({ kind: "list-move", parentId: null, index: 1 });
    expect(group(rows, AC, at(1, 0.9)).target).toEqual({ kind: "list-move", parentId: null, index: 0 });
    expect(group(rows, AC, at(1, 0.1)).target).toEqual({ kind: "list-move", parentId: null, index: 0 });
  });

  it("a group inside a member or a member's descendant is blocked", () => {
    expect(group(rows, AC, at(1, 0.5))).toEqual(BLOCKED);
    expect(group(rows, AC, at(3, 0.5))).toEqual(BLOCKED);
    // A1 sits in member A, B under non-member: Inbox, A, A1, B, C.
    const nested = sidebarRows(
      lists(list("A", { sortKey: "b" }), list("A1", { parentId: "A", sortKey: "a" }), list("B", { sortKey: "c" }), list("C", { sortKey: "d" })),
      opts(),
    );
    expect(group(nested, AC, at(2, 0.5))).toEqual(BLOCKED); // inside A1, a descendant of member A
    expect(group(nested, AC, at(2, 0.1))).toEqual(BLOCKED); // before A1: its parent is member A
    expect(group(nested, AC, at(2, 0.9))).toEqual(BLOCKED);
    expect(group(nested, AC, at(3, 0.5)).target).toEqual({ kind: "list-move", parentId: "B", index: 0 }); // inside B
    expect(group(nested, AC, at(3, 0.9)).target).toEqual({ kind: "list-move", parentId: null, index: 1 }); // after B: A (member) is not counted
  });

  it("a group inside the Inbox, or before it, is blocked / none as for one list; after it index 0", () => {
    expect(group(rows, AC, at(0, 0.5), rulesOf(engine))).toEqual(BLOCKED); // the real rules refuse the Inbox as a parent
    expect(group(rows, AC, at(0, 0.1))).toEqual(NONE);
    expect(group(rows, AC, at(0, 0.9)).target).toEqual({ kind: "list-move", parentId: null, index: 0 });
  });

  it("a group is blocked when canMoveList refuses any topmost member", () => {
    const refuse = (id: string) => ({ ...allowAll, canMoveList: (m: string) => m !== id });
    expect(group(rows, AC, at(4, 0.1), refuse("C"))).toEqual(BLOCKED);
    expect(group(rows, AC, at(4, 0.1), refuse("A"))).toEqual(BLOCKED);
    expect(group(rows, AC, at(4, 0.1), refuse("D")).target.kind).toBe("list-move");
  });

  it("canMoveList is asked per topmost member, not for a member inside another", () => {
    const nested = sidebarRows(lists(list("A", { sortKey: "b" }), list("A1", { parentId: "A", sortKey: "a" }), list("B", { sortKey: "c" })), opts());
    const asked: string[] = [];
    const spy = { ...allowAll, canMoveList: (m: string) => (asked.push(m), true) };
    // Inbox, A, A1, B: the group A + A1 moves after B; A1 travels inside A.
    expect(group(nested, ["A", "A1"], at(3, 0.9), spy).target).toEqual({ kind: "list-move", parentId: null, index: 1 });
    expect(asked).toEqual(["A"]);
  });

  it("a group where it already sits is none", () => {
    const sit = sidebarRows(flat(["A", "C", "B"]), opts()); // Inbox, A, C, B
    expect(group(sit, AC, at(2, 0.9))).toEqual(NONE); // after C
    expect(group(sit, AC, at(1, 0.1))).toEqual(NONE); // before A
    expect(group(sit, AC, at(3, 0.1))).toEqual(NONE); // before B: the same slot
    expect(group(sit, AC, at(3, 0.9)).target).toEqual({ kind: "list-move", parentId: null, index: 1 }); // after B
    // Not consecutive: a non-member between them is no "already there".
    expect(group(rows, AC, at(1, 0.1)).target.kind).toBe("list-move");
  });

  it("only the grabbed list is lifted: the other members stay in place", () => {
    expect(liftedRows(rows, { kind: "list", id: "C", group: AC })).toEqual({ start: 3, count: 1 });
  });

  it("a group of one list given as a group of two with a missing member still resolves", () => {
    // A member that is not a row (collapsed away) is checked by canMoveList but has no row to count.
    expect(group(rows, ["A", "ghost"], at(4, 0.1)).target).toEqual({ kind: "list-move", parentId: null, index: 2 });
  });
});

describe("resolveDrop, add rows", () => {
  const all = (e: Engine, o: Partial<SidebarRowsOptions> = {}) => buildRows(e, opts(o), { now: () => 0 });
  const drop = (rows: Row[], item: DragItem, y: number, rules: DropRules = allowAll) => resolveDrop(rows, item, y, H, rules);

  describe("List mode", () => {
    // 0 l:inbox, 1 a:inbox, 2 l:work, 3 t:t1, 4 t:t2, 5 a:work, 6 l:home, 7 t:t3, 8 a:home, 9 new-list
    const e = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" }), list("home", { sortKey: "c" })],
      tasks: [todo("t1", "work", "a"), todo("t2", "work", "b"), todo("t3", "home", "a")],
    });
    const rows = all(e);
    const rules = rulesOf(e);
    const task = (id: string): DragItem => ({ kind: "task", id });

    it("an add row is the end of its list's open tasks", () => {
      expect(rows.map((r) => r.key)).toEqual(["l:inbox", "a:inbox", "l:work", "t:t1", "t:t2", "a:work", "l:home", "t:t3", "a:home", "new-list"]);
      for (const f of [0.1, 0.5, 0.9]) {
        expect(drop(rows, task("t3"), at(5, f), rules)).toEqual({
          target: { kind: "task-move", listId: "work", parentTaskId: null, index: 2 },
          indicator: { kind: "line", beforeRow: 5, depth: 1 },
        });
      }
      expect(drop(rows, task("t3"), at(1, 0.5), rules).target).toEqual({ kind: "task-move", listId: "inbox", parentTaskId: null, index: 0 });
    });

    it("the end of the list it is already at is none; from the middle of its list it moves to the end", () => {
      expect(drop(rows, task("t2"), at(5, 0.5), rules)).toEqual(NONE);
      expect(drop(rows, task("t1"), at(5, 0.5), rules).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: null, index: 1 });
    });

    it("a task draft resolves like its add row; the rules still apply", () => {
      const d = all(e, { draft: { task: { by: "list", listId: "work" } } });
      expect(d[5]).toMatchObject({ kind: "task-draft" });
      expect(drop(d, task("t3"), at(5, 0.5), rules)).toEqual(drop(rows, task("t3"), at(5, 0.5), rules));
      expect(drop(rows, task("t3"), at(5, 0.5), { ...allowAll, canNest: () => false })).toEqual(BLOCKED);
    });

    it("a list dropped on an add row goes inside that list", () => {
      expect(drop(rows, { kind: "list", id: "home" }, at(5, 0.5), rules)).toEqual({
        target: { kind: "list-move", parentId: "work", index: 0 },
        indicator: { kind: "inside", row: 2 },
      });
    });
  });

  describe("Priority and Tag mode", () => {
    const e = fakeEngine({
      lists: [inbox],
      tags: [tag("g1", { name: "a" }), tag("g2", { name: "b" })],
      tasks: [todo("t1", "inbox", "a", { priority: 3 }), todo("t2", "inbox", "b", { priority: 0 }), todo("t3", "inbox", "c")],
      taskTags: [taskTag("t1", "g1"), taskTag("t2", "g2")],
    });

    it("Priority: an add row is its group", () => {
      // 0 g:p3, 1 t:t1, 2 a:p3, 3 g:p2, 4 a:p2, 5 g:p1, 6 a:p1, 7 g:p0, 8 t:t2, 9 t:t3, 10 a:p0
      const rows = all(e, { groupBy: "priority" });
      expect(drop(rows, { kind: "task", id: "t2" }, at(2, 0.5))).toEqual({
        target: { kind: "task-priority", priority: 3 },
        indicator: { kind: "inside", row: 0 },
      });
      expect(drop(rows, { kind: "task", id: "t1" }, at(4, 0.5)).target).toEqual({ kind: "task-priority", priority: 2 });
      expect(drop(rows, { kind: "task", id: "t1" }, at(2, 0.5))).toEqual(NONE); // its own group
      const d = all(e, { groupBy: "priority", draft: { task: { by: "priority", priority: 2 } } });
      expect(d[4]).toMatchObject({ kind: "task-draft" });
      expect(drop(d, { kind: "task", id: "t1" }, at(4, 0.5)).target).toEqual({ kind: "task-priority", priority: 2 });
    });

    it("Tag: an add row is its group, No tags included", () => {
      // 0 g:t:g1, 1 t:g1:t1, 2 a:t:g1, 3 g:t:g2, 4 t:g2:t2, 5 a:t:g2, 6 g:t:none, 7 t:none:t3, 8 a:t:none
      const rows = all(e, { groupBy: "tag" });
      expect(drop(rows, { kind: "task", id: "t1", key: "t:g1:t1" }, at(5, 0.5))).toEqual({
        target: { kind: "task-retag", from: "g1", to: "g2" },
        indicator: { kind: "inside", row: 3 },
      });
      expect(drop(rows, { kind: "task", id: "t1", key: "t:g1:t1" }, at(8, 0.5)).target).toEqual({ kind: "task-retag", from: "g1", to: null });
      expect(drop(rows, { kind: "task", id: "t1", key: "t:g1:t1" }, at(2, 0.5))).toEqual(NONE);
      const d = all(e, { groupBy: "tag", draft: { task: { by: "tag", tagId: null } } });
      expect(d[8]).toMatchObject({ kind: "task-draft" });
      expect(drop(d, { kind: "task", id: "t1", key: "t:g1:t1" }, at(8, 0.5)).target).toEqual({ kind: "task-retag", from: "g1", to: null });
    });
  });
});

describe("resolveDrop, an outside drag (rules.source: the task editor's subtasks)", () => {
  // 0 l:inbox, 1 l:work, 2 t:a (collapsed: a1, a2 have no rows), 3 t:b, 4 l:home, 5 t:h, 6 new-list
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" }), list("home", { sortKey: "c" })],
    tags: [tag("g1", { name: "a" }), tag("g2", { name: "b" })],
    tasks: [
      todo("a", "work", "a"),
      todo("b", "work", "b"),
      todo("a1", "work", "a", { parentTaskId: "a", priority: 2 }),
      todo("a2", "work", "b", { parentTaskId: "a" }),
      task("ad", { listId: "work", sortKey: "c", parentTaskId: "a", status: TaskStatus.DONE, completedAt: ts(5) }),
      todo("h", "home", "a"),
    ],
    taskTags: [taskTag("a1", "g1")],
  });
  const rows = sidebarRows(e, opts({ collapsed: new Set(["a"]) }));
  const rules: DropRules = { ...rulesOf(e), source: (id) => taskPlace(e, id) };
  const drop = (id: string, y: number, r = rows) => resolveDrop(r, { kind: "task", id }, y, H, rules);
  const move = (listId: string, parentTaskId: string | null, index: number) => ({ kind: "task-move", listId, parentTaskId, index });

  it("has the rows the cases below assume", () => {
    expect(rows.map((r) => r.key)).toEqual(["l:inbox", "l:work", "t:a", "t:b", "l:home", "t:h", "new-list"]);
  });

  it("taskPlace: a live open task's place and live tags; a done or unknown task has none", () => {
    expect(taskPlace(e, "a1")).toEqual({ listId: "work", parentTaskId: "a", priority: 2, tagIds: ["g1"], hidden: false });
    expect(taskPlace(e, "a")).toEqual({ listId: "work", parentTaskId: null, priority: 0, tagIds: [], hidden: false });
    expect(taskPlace(e, "ad")).toBeUndefined();
    expect(taskPlace(e, "nope")).toBeUndefined();
  });

  it("a subtask without a row lands at a list's top level: the end, nothing counted out", () => {
    expect(drop("a1", at(4, 0.5))).toEqual({ target: move("home", null, 1), indicator: { kind: "inside", row: 4 } });
    expect(drop("a1", at(1, 0.5)).target).toEqual(move("work", null, 2));
  });

  it("before / after / inside a task row, as a row would", () => {
    expect(drop("a1", at(3, 0.1))).toEqual({ target: move("work", null, 1), indicator: { kind: "line", beforeRow: 3, depth: 1 } });
    expect(drop("a1", at(5, 0.5))).toEqual({ target: move("home", "h", 0), indicator: { kind: "inside", row: 5 } });
    // Inside its own collapsed parent: the end of its children (a reorder, the index passed through).
    expect(drop("a1", at(2, 0.5)).target).toEqual(move("work", "a", END_INDEX));
  });

  it("into its own subtree is blocked; a done or unknown task resolves to nothing", () => {
    expect(drop("a", at(5, 0.5)).target).toEqual(move("home", "h", 0));
    const nested = sidebarRows(e, opts());
    expect(resolveDrop(nested, { kind: "task", id: "a" }, at(3, 0.5), H, rules)).toEqual(BLOCKED); // inside a1
    expect(drop("ad", at(4, 0.5))).toEqual(NONE);
    expect(drop("nope", at(4, 0.5))).toEqual(NONE);
  });

  it("with a row, a list counts it out only when it is a top-level task there", () => {
    expect(drop("a", at(1, 0.5)).target).toEqual(move("work", null, 1)); // the end, a counted out
    expect(drop("b", at(1, 0.5))).toEqual(NONE); // already the end
    expect(drop("b", at(3, 0.5))).toEqual(NONE); // its own row
    expect(drop("b", at(3, 0.1))).toEqual(NONE); // where it already is
  });

  it("Priority mode: another priority than its own", () => {
    const p = sidebarRows(e, opts({ groupBy: "priority" }));
    const ph = (pr: number) => p.findIndex((r) => r.kind === "group" && r.group.by === "priority" && r.group.priority === pr);
    expect(resolveDrop(p, { kind: "task", id: "a1" }, at(ph(3), 0.5), H, rules)).toEqual({
      target: { kind: "task-priority", priority: 3 },
      indicator: { kind: "inside", row: ph(3) },
    });
    expect(resolveDrop(p, { kind: "task", id: "a1" }, at(ph(2), 0.5), H, rules)).toEqual(NONE);
  });

  it("Tag mode: from No tags (adds the tag), none when there is nothing to change", () => {
    const t = sidebarRows(e, opts({ groupBy: "tag" }));
    const th = (id: string | null) => t.findIndex((r) => r.kind === "group" && r.group.by === "tag" && r.group.tagId === id);
    const tagDrop = (id: string, row: number) => resolveDrop(t, { kind: "task", id }, at(row, 0.5), H, rules);
    expect(tagDrop("a1", th("g2"))).toEqual({ target: { kind: "task-retag", from: null, to: "g2" }, indicator: { kind: "inside", row: th("g2") } });
    expect(tagDrop("a1", th("g1"))).toEqual(NONE);
    expect(tagDrop("a1", th(null)).target).toEqual({ kind: "task-retag", from: null, to: null });
    expect(tagDrop("a2", th(null))).toEqual(NONE);
  });
});

describe("resolveDrop, rules.samePlace (a task dragged off the calendar: the drop also removes its date)", () => {
  // 0 l:inbox, 1 l:work, 2 t:a, 3 t:b, 4 l:home, 5 t:h, 6 new-list
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" }), list("home", { sortKey: "c" })],
    tags: [tag("g1", { name: "a" })],
    tasks: [todo("a", "work", "a", { priority: 2 }), todo("b", "work", "b"), todo("h", "home", "a")],
    taskTags: [taskTag("a", "g1")],
  });
  const rows = sidebarRows(e, opts());
  const rules: DropRules = { ...rulesOf(e), source: (id) => taskPlace(e, id), samePlace: true };
  const drop = (id: string, y: number, r = rows) => resolveDrop(r, { kind: "task", id }, y, H, rules);
  const move = (listId: string, parentTaskId: string | null, index: number) => ({ kind: "task-move", listId, parentTaskId, index });

  it("has the rows the cases below assume", () => {
    expect(rows.map((r) => r.key)).toEqual(["l:inbox", "l:work", "t:a", "t:b", "l:home", "t:h", "new-list"]);
  });

  it("where it already is, its own row and its own list's end are its own place", () => {
    expect(drop("b", at(3, 0.1)).target).toEqual(move("work", null, 1));
    expect(drop("b", at(3, 0.5))).toEqual({ target: move("work", null, 1), indicator: { kind: "inside", row: 3 } });
    expect(drop("b", at(1, 0.5)).target).toEqual(move("work", null, 1));
    // Elsewhere nothing changes.
    expect(drop("b", at(5, 0.5)).target).toEqual(move("home", "h", 0));
  });

  it("Priority mode: its own priority is a target", () => {
    const p = sidebarRows(e, opts({ groupBy: "priority" }));
    const ph = (pr: number) => p.findIndex((r) => r.kind === "group" && r.group.by === "priority" && r.group.priority === pr);
    expect(resolveDrop(p, { kind: "task", id: "a" }, at(ph(2), 0.5), H, rules).target).toEqual({ kind: "task-priority", priority: 2 });
  });

  it("Tag mode: a tag it already has (or No tags without tags) is a target", () => {
    const t = sidebarRows(e, opts({ groupBy: "tag" }));
    const th = (id: string | null) => t.findIndex((r) => r.kind === "group" && r.group.by === "tag" && r.group.tagId === id);
    expect(resolveDrop(t, { kind: "task", id: "a" }, at(th("g1"), 0.5), H, rules).target).toEqual({ kind: "task-retag", from: null, to: "g1" });
    expect(resolveDrop(t, { kind: "task", id: "b" }, at(th(null), 0.5), H, rules).target).toEqual({ kind: "task-retag", from: null, to: null });
  });

  it("hidden as scheduled, it is in no openCount: on its own list it lands at the end, nothing counted out", () => {
    const hid = fakeEngine({ lists: [inbox], tasks: [todo("x", "inbox", "a"), todo("c", "inbox", "b", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" })] });
    const r = sidebarRows(hid, opts({ hideScheduled: true }));
    expect(r.map((x) => x.key)).toEqual(["l:inbox", "t:x", "new-list"]);
    const hiding: DropRules = { ...rulesOf(hid), source: (id) => taskPlace(hid, id, true), samePlace: true };
    expect(taskPlace(hid, "c", true)).toMatchObject({ listId: "inbox", hidden: true });
    expect(taskPlace(hid, "c", false)?.hidden).toBe(false);
    expect(resolveDrop(r, { kind: "task", id: "c" }, at(0, 0.5), H, hiding).target).toEqual(move("inbox", null, 1));
  });

  it("the rules still refuse: into its own subtree is blocked", () => {
    const sub = fakeEngine({ lists: [inbox], tasks: [todo("p", "inbox", "a"), todo("c", "inbox", "a", { parentTaskId: "p" })] });
    const r = sidebarRows(sub, opts());
    const own: DropRules = { ...rulesOf(sub), source: (id) => taskPlace(sub, id), samePlace: true };
    expect(resolveDrop(r, { kind: "task", id: "p" }, at(2, 0.5), H, own)).toEqual(BLOCKED); // inside c
  });
});

// ⌥ makes the drop a copy (duplicate spec §6.1, plan R9): the originals stay and count, the own place is a target.
describe("resolveDrop, rules.copy", () => {
  // 0 l:inbox, 1 l:work, 2 t:a, 3 t:a1, 4 t:a2, 5 t:a2x, 6 t:b, 7 l:home, 8 t:h, 9 new-list
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" }), list("home", { sortKey: "c" })],
    tasks: [
      todo("a", "work", "a"),
      todo("b", "work", "b"),
      todo("c", "work", "c"),
      todo("a1", "work", "a", { parentTaskId: "a" }),
      todo("a2", "work", "b", { parentTaskId: "a" }),
      todo("a2x", "work", "a", { parentTaskId: "a2" }),
      todo("h", "home", "a"),
    ],
  });
  // 0 l:inbox, 1 l:work, 2 t:a, 3 t:a1, 4 t:a2, 5 t:a2x, 6 t:b, 7 t:c, 8 l:home, 9 t:h, 10 new-list
  const rows = sidebarRows(e, opts());
  const copy: DropRules = { ...rulesOf(e), copy: true };
  const drop = (id: string, y: number, ru: DropRules = copy, r = rows) => resolveDrop(r, { kind: "task", id }, y, H, ru);
  const move = (listId: string, parentTaskId: string | null, index: number) => ({ kind: "task-move", listId, parentTaskId, index });

  it("has the rows the cases below assume", () => {
    expect(rows.map((r) => r.key)).toEqual(["l:inbox", "l:work", "t:a", "t:a1", "t:a2", "t:a2x", "t:b", "t:c", "l:home", "t:h", "new-list"]);
  });

  it("the index counts the dragged row (after the row above it: index + 1 of the move's)", () => {
    // `a` after `b`: the move counts a out (1); the copy counts it (2).
    expect(drop("a", at(6, 0.9), rulesOf(e)).target).toEqual(move("work", null, 1));
    expect(drop("a", at(6, 0.9))).toEqual({ target: move("work", null, 2), indicator: { kind: "line", beforeRow: 7, depth: 1 } });
    // `c` before `b`: the row it sits behind is no longer "where it already is".
    expect(drop("c", at(6, 0.1), rulesOf(e)).target).toEqual(move("work", null, 1));
    expect(drop("b", at(7, 0.1), rulesOf(e))).toEqual(NONE);
    expect(drop("b", at(7, 0.1))).toEqual({ target: move("work", null, 2), indicator: { kind: "line", beforeRow: 7, depth: 1 } });
    // Onto a list: its open count, the original included; inside a task: its open children.
    expect(drop("h", at(1, 0.5)).target).toEqual(move("work", null, 3));
    expect(drop("h", at(2, 0.5)).target).toEqual(move("work", "a", 2));
    expect(drop("a1", at(2, 0.5)).target).toEqual(move("work", "a", 2));
  });

  it("its own row is a target: right after it", () => {
    expect(drop("b", at(6, 0.5), rulesOf(e))).toEqual(NONE);
    expect(drop("b", at(6, 0.5))).toEqual({ target: move("work", null, 2), indicator: { kind: "line", beforeRow: 7, depth: 1 } });
    // After its visible subtree; a subtask's own row too.
    expect(drop("a", at(2, 0.1))).toEqual({ target: move("work", null, 1), indicator: { kind: "line", beforeRow: 6, depth: 1 } });
    expect(drop("a2", at(4, 0.5))).toEqual({ target: move("work", "a", 2), indicator: { kind: "line", beforeRow: 6, depth: 2 } });
  });

  it("its own place in Priority / Tag mode is a target", () => {
    const p = fakeEngine({
      lists: [inbox],
      tags: [tag("g1", { name: "a" })],
      tasks: [todo("t1", "inbox", "a", { priority: 3 }), todo("t2", "inbox", "b")],
      taskTags: [taskTag("t1", "g1")],
    });
    const pr = sidebarRows(p, opts({ groupBy: "priority" })); // 0 g:p3, 1 t1, 2 g:p2, 3 g:p1, 4 g:p0, 5 t2
    const pc: DropRules = { ...rulesOf(p), copy: true };
    expect(resolveDrop(pr, { kind: "task", id: "t1" }, at(1, 0.5), H, rulesOf(p))).toEqual(NONE);
    expect(resolveDrop(pr, { kind: "task", id: "t1" }, at(1, 0.5), H, pc)).toEqual({ target: { kind: "task-priority", priority: 3 }, indicator: { kind: "inside", row: 0 } });
    const tg = sidebarRows(p, opts({ groupBy: "tag" })); // 0 g:t:g1, 1 t:g1:t1, 2 g:t:none, 3 t:none:t2
    expect(resolveDrop(tg, { kind: "task", id: "t1", key: "t:g1:t1" }, at(0, 0.5), H, rulesOf(p))).toEqual(NONE);
    expect(resolveDrop(tg, { kind: "task", id: "t1", key: "t:g1:t1" }, at(0, 0.5), H, pc)).toEqual({
      target: { kind: "task-retag", from: "g1", to: "g1" },
      indicator: { kind: "inside", row: 0 },
    });
    expect(resolveDrop(tg, { kind: "task", id: "t2", key: "t:none:t2" }, at(2, 0.5), H, pc).target).toEqual({ kind: "task-retag", from: null, to: null });
  });

  it("inside its own descendant is blocked (canNest on the original)", () => {
    expect(drop("a", at(3, 0.5))).toEqual(BLOCKED); // inside a1
    expect(drop("a", at(3, 0.9))).toEqual(BLOCKED); // after a1: under a
    expect(drop("a", at(5, 0.5))).toEqual(BLOCKED); // inside a2x
    // Everything else the move allows.
    expect(drop("a", at(7, 0.9)).target).toEqual(move("work", null, 3));
  });

  it("onto a list row or its add row: the end counts the original (the move's minus nothing)", () => {
    const all = buildRows(e, opts(), { now: () => 0 });
    const key = (k: string) => all.findIndex((r) => r.key === k);
    const item: DragItem = { kind: "task", id: "a" };
    const at3 = (k: string) => resolveDrop(all, item, at(key(k), 0.5), H, copy).target;
    expect(at3("l:work")).toEqual(move("work", null, 3));
    expect(at3("a:work")).toEqual(move("work", null, 3));
    // The move counts the original out.
    expect(resolveDrop(all, item, at(key("l:work"), 0.5), H, rulesOf(e)).target).toEqual(move("work", null, 2));
    expect(resolveDrop(all, item, at(key("a:work"), 0.5), H, rulesOf(e)).target).toEqual(move("work", null, 2));
  });

  it("canNest is asked as a copy: a repeating task's copy may go inside a task", () => {
    const stub = (copy?: boolean): DropRules => ({ canMoveList: () => true, canNest: (_id, _p, _l, c) => c, ...(copy ? { copy } : {}) });
    expect(drop("a", at(6, 0.5), stub(true)).target).toEqual(move("work", "b", 0));
    expect(drop("a", at(6, 0.5), stub())).toEqual(BLOCKED);
    const r = fakeEngine({
      lists: [inbox, list("work", { sortKey: "b" })],
      tasks: [todo("a", "work", "a"), repeating("rep", "FREQ=DAILY", "2026-11-16", { listId: "work", sortKey: "b" })],
    });
    const rr = sidebarRows(r, opts()); // 0 l:inbox, 1 l:work, 2 t:a, 3 t:rep
    expect(resolveDrop(rr, { kind: "task", id: "rep" }, at(2, 0.5), H, rulesOf(r))).toEqual(BLOCKED);
    expect(resolveDrop(rr, { kind: "task", id: "rep" }, at(2, 0.5), H, { ...rulesOf(r), copy: true }).target).toEqual(move("work", "a", 0));
  });

  it("a group's index counts every member; onto a list END_INDEX", () => {
    const g: DragItem = { kind: "task", id: "h", key: "t:h", group: ["a", "b", "h"].map((m) => ({ id: m, key: `t:${m}` })) };
    // After c: a, b, c are all counted (the move counts only c).
    expect(resolveDrop(rows, g, at(7, 0.9), H, copy)).toEqual({ target: move("work", null, 3), indicator: { kind: "line", beforeRow: 8, depth: 1 } });
    expect(resolveDrop(rows, g, at(7, 0.9), H, rulesOf(e)).target).toEqual(move("work", null, 1));
    // Before c, and after another member's row: the members count.
    expect(resolveDrop(rows, g, at(7, 0.1), H, copy).target).toEqual(move("work", null, 2));
    expect(resolveDrop(rows, g, at(6, 0.9), H, copy).target).toEqual(move("work", null, 2));
    expect(resolveDrop(rows, g, at(1, 0.5), H, copy)).toEqual({ target: move("work", null, END_INDEX), indicator: { kind: "inside", row: 1 } });
    // Inside a member's descendant: blocked (canNest on the original), as for the move.
    expect(resolveDrop(rows, g, at(3, 0.5), H, copy)).toEqual(BLOCKED); // inside a's descendant
  });

  it("a group whose rows are all in the target group is a target in Priority / Tag mode (the move's none)", () => {
    const p = fakeEngine({
      lists: [inbox],
      tags: [tag("g1", { name: "a" })],
      tasks: [todo("t1", "inbox", "a", { priority: 3 }), todo("t2", "inbox", "b", { priority: 3 }), todo("t3", "inbox", "c")],
      taskTags: [taskTag("t1", "g1"), taskTag("t2", "g1")],
    });
    const pc: DropRules = { ...rulesOf(p), copy: true };
    const pr = sidebarRows(p, opts({ groupBy: "priority" })); // 0 g:p3, 1 t1, 2 t2, 3 g:p2, 4 g:p1, 5 g:p0, 6 t3
    const pg: DragItem = { kind: "task", id: "t1", key: "t:t1", group: [{ id: "t1", key: "t:t1" }, { id: "t2", key: "t:t2" }] };
    expect(resolveDrop(pr, pg, at(0, 0.5), H, rulesOf(p))).toEqual(NONE);
    expect(resolveDrop(pr, pg, at(0, 0.5), H, pc)).toEqual({ target: { kind: "task-priority", priority: 3 }, indicator: { kind: "inside", row: 0 } });
    // Another group still is, copy or move.
    expect(resolveDrop(pr, pg, at(5, 0.5), H, pc).target).toEqual({ kind: "task-priority", priority: 0 });
    const tg = sidebarRows(p, opts({ groupBy: "tag" })); // 0 g:t:g1, 1 t:g1:t1, 2 t:g1:t2, 3 g:t:none, 4 t:none:t3
    const gg: DragItem = { kind: "task", id: "t1", key: "t:g1:t1", group: [{ id: "t1", key: "t:g1:t1" }, { id: "t2", key: "t:g1:t2" }] };
    expect(resolveDrop(tg, gg, at(0, 0.5), H, rulesOf(p))).toEqual(NONE);
    expect(resolveDrop(tg, gg, at(0, 0.5), H, pc)).toEqual({ target: { kind: "task-retag", from: "g1", to: "g1" }, indicator: { kind: "inside", row: 0 } });
  });
});

// The sidebar's drag preview (ADR 0021's make-room, reused): the dragged row and its visible subtree are
// lifted out and their hole moves to the drop.
describe("liftedRows", () => {
  // 0 l:inbox, 1 l:work, 2 t:t1, 3 t:s1 (subtask of t1), 4 t:t2, 5 l:sub (child of work), 6 t:t4, 7 l:home, 8 t:t3, 9 new-list
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" }), list("sub", { sortKey: "a", parentId: "work" }), list("home", { sortKey: "c" })],
    tasks: [
      todo("t1", "work", "a"),
      todo("s1", "work", "a", { parentTaskId: "t1" }),
      todo("t2", "work", "b"),
      todo("t4", "sub", "a"),
      todo("t3", "home", "a"),
    ],
  });
  const rows = sidebarRows(e, opts());
  const keys = rows.map((r) => r.key);

  it("the rows are as the fixture says", () => {
    expect(keys).toEqual(["l:inbox", "l:work", "t:t1", "t:s1", "t:t2", "l:sub", "t:t4", "l:home", "t:t3", "new-list"]);
  });

  it("a task with an expanded subtask lifts both; a leaf lifts itself", () => {
    expect(liftedRows(rows, { kind: "task", id: "t1" })).toEqual({ start: 2, count: 2 });
    expect(liftedRows(rows, { kind: "task", id: "t2" })).toEqual({ start: 4, count: 1 });
  });

  it("a list lifts everything under it up to its next sibling: its tasks and sublists", () => {
    expect(liftedRows(rows, { kind: "list", id: "work" })).toEqual({ start: 1, count: 6 });
    expect(liftedRows(rows, { kind: "list", id: "home" })).toEqual({ start: 7, count: 2 });
  });

  it("a row that is not shown lifts nothing", () => {
    expect(liftedRows(rows, { kind: "task", id: "nope" })).toBeUndefined();
  });

  it("in Tag mode the dragged row is the one with the item's key", () => {
    const tg = fakeEngine({ lists: [inbox], tasks: [todo("x", "inbox", "a")], tags: [tag("g1", { sortKey: "a" }), tag("g2", { sortKey: "b" })], taskTags: [taskTag("x", "g1"), taskTag("x", "g2")] });
    const r = sidebarRows(tg, opts({ groupBy: "tag" }));
    const second = r.findIndex((row) => row.kind === "task" && row.key.endsWith(":x") && row.key !== r.find((q) => q.kind === "task")!.key);
    expect(liftedRows(r, { kind: "task", id: "x", key: r[second]!.key })).toEqual({ start: second, count: 1 });
  });

});

describe("resolveDrop, a group (multi-selection spec §7, R10)", () => {
  // 0 l:inbox, 1 l:work, 2 t:a, 3 t:a1, 4 t:b, 5 t:c, 6 t:d, 7 l:home, 8 t:h, 9 new-list
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" }), list("home", { sortKey: "c" })],
    tasks: [
      todo("a", "work", "a"),
      todo("a1", "work", "a", { parentTaskId: "a" }),
      todo("b", "work", "b"),
      todo("c", "work", "c"),
      todo("d", "work", "d"),
      todo("h", "home", "a"),
    ],
  });
  const rows = sidebarRows(e, opts());
  const rules = rulesOf(e);
  /** `id` grabbed with the set `ids` (each keyed by its List-mode row). */
  const grab = (id: string, ids: string[]): DragItem => ({ kind: "task", id, key: `t:${id}`, group: ids.map((m) => ({ id: m, key: `t:${m}` })) });
  const drop = (item: DragItem, y: number, r = rows, ru: DropRules = rules) => resolveDrop(r, item, y, H, ru);
  const move = (listId: string, parentTaskId: string | null, index: number) => ({ kind: "task-move", listId, parentTaskId, index });

  it("has the rows the cases below assume", () => {
    expect(rows.map((r) => r.key)).toEqual(["l:inbox", "l:work", "t:a", "t:a1", "t:b", "t:c", "t:d", "l:home", "t:h", "new-list"]);
  });

  it("a group's index counts the open siblings without any member", () => {
    const g = grab("h", ["a", "b", "h"]);
    expect(drop(g, at(6, 0.9))).toEqual({ target: move("work", null, 2), indicator: { kind: "line", beforeRow: 7, depth: 1 } }); // after d: c, d
    expect(drop(g, at(5, 0.1)).target).toEqual(move("work", null, 0)); // before c: a and b are members
    expect(drop(g, at(6, 0.1)).target).toEqual(move("work", null, 1)); // before d: c
    // Before or after another member's row is the place between its non-member neighbours.
    expect(drop(g, at(4, 0.1)).target).toEqual(move("work", null, 0));
    expect(drop(g, at(4, 0.9)).target).toEqual(move("work", null, 0));
    expect(drop(g, at(5, 0.5)).target).toEqual(move("work", "c", 0)); // inside c
    // Onto a list: its end, the members counted out whether its rows are shown or not.
    expect(drop(g, at(1, 0.5))).toEqual({ target: move("work", null, END_INDEX), indicator: { kind: "inside", row: 1 } });
    // The item alone counts itself out only.
    expect(drop({ kind: "task", id: "h", key: "t:h" }, at(6, 0.9)).target).toEqual(move("work", null, 4));
    expect(drop({ kind: "task", id: "h", key: "t:h" }, at(1, 0.5)).target).toEqual(move("work", null, 4));
  });

  it("a group drop inside a member's descendant is blocked", () => {
    const g = grab("h", ["a", "h"]);
    expect(drop(g, at(3, 0.5))).toEqual(BLOCKED); // inside a1
    expect(drop(g, at(3, 0.9))).toEqual(BLOCKED); // after a1: under a
    expect(drop(g, at(2, 0.5))).toEqual(BLOCKED); // inside a, a member
    expect(drop(g, at(8, 0.5))).toEqual(NONE); // the grabbed row itself
    expect(drop(g, at(4, 0.1)).target).toEqual(move("work", null, 0)); // before b: a counted out
  });

  it("a group drop that would put one member below depth 10 is blocked", () => {
    const chain = Array.from({ length: 8 }, (_, k) => todo(`c${k + 1}`, "deep", "a", k === 0 ? {} : { parentTaskId: `c${k}` }));
    const d = fakeEngine({
      lists: [inbox, list("deep", { sortKey: "b" })],
      tasks: [...chain, todo("s", "deep", "b"), todo("s1", "deep", "a", { parentTaskId: "s" }), todo("s2", "deep", "a", { parentTaskId: "s1" }), todo("t", "deep", "c")],
    });
    const r = sidebarRows(d, opts());
    // 2..9 t:c1..t:c8, 10 t:s, 11 t:s1, 12 t:s2, 13 t:t
    expect(r.map((x) => x.key).slice(9, 14)).toEqual(["t:c8", "t:s", "t:s1", "t:s2", "t:t"]);
    expect(drop({ kind: "task", id: "t", key: "t:t" }, at(9, 0.5), r, rulesOf(d)).target).toEqual(move("deep", "c8", 0));
    expect(drop(grab("t", ["t", "s"]), at(9, 0.5), r, rulesOf(d))).toEqual(BLOCKED); // s: 8 + 3 = 11
    expect(drop(grab("t", ["t", "s"]), at(8, 0.5), r, rulesOf(d)).target).toEqual(move("deep", "c7", 1)); // 7 + 3 = 10
  });

  it("asks the rules about every member once (an occurrence stands for its series)", () => {
    const seen: string[] = [];
    const spy = { ...rules, canNest: (id: string) => (seen.push(id), true) };
    const g: DragItem = { kind: "task", id: "h", key: "t:h", group: [{ id: "h", key: "t:h" }, { id: "x", occurrence: "2026-11-18" }, { id: "x", occurrence: "2026-11-19" }, { id: "b", key: "t:b" }] };
    drop(g, at(5, 0.1), rows, spy);
    expect(seen.sort()).toEqual(["b", "h", "x"]);
  });

  it("without a group, or with a group of the item alone, single-item cases are unchanged", () => {
    for (const y of [at(2, 0.1), at(2, 0.5), at(6, 0.9), at(1, 0.5), at(8, 0.5), at(3, 0.9)]) {
      const single = drop({ kind: "task", id: "h", key: "t:h" }, y);
      expect(drop({ kind: "task", id: "h", key: "t:h", group: undefined }, y)).toEqual(single);
    }
    expect(drop({ kind: "task", id: "d", key: "t:d" }, at(6, 0.9))).toEqual(NONE); // its own place
  });

  it("Priority mode: none only when every member's row is in the target group", () => {
    const p = fakeEngine({
      lists: [inbox],
      tasks: [todo("t1", "inbox", "a", { priority: 3 }), todo("t2", "inbox", "b", { priority: 3 }), todo("t3", "inbox", "c", { priority: 0 })],
    });
    // 0 g:p3, 1 t1, 2 t2, 3 g:p2, 4 g:p1, 5 g:p0, 6 t3
    const r = sidebarRows(p, opts({ groupBy: "priority" }));
    const item = (ids: string[], extra: DragMember[] = []): DragItem => ({ kind: "task", id: ids[0]!, key: `t:${ids[0]}`, group: [...ids.map((m) => ({ id: m, key: `t:${m}` })), ...extra] });
    expect(drop(item(["t1", "t3"]), at(1, 0.5), r, rulesOf(p))).toEqual({ target: { kind: "task-priority", priority: 3 }, indicator: { kind: "inside", row: 0 } }); // t3 changes
    expect(drop(item(["t1", "t2"]), at(1, 0.5), r, rulesOf(p))).toEqual(NONE);
    expect(drop(item(["t1", "t2"]), at(5, 0.5), r, rulesOf(p)).target).toEqual({ kind: "task-priority", priority: 0 });
    // A rowless member (a hidden scheduled task, a calendar pick) may change: the drop is offered.
    expect(drop(item(["t1", "t2"], [{ id: "t9" }]), at(1, 0.5), r, rulesOf(p)).target).toEqual({ kind: "task-priority", priority: 3 });
  });

  it("Tag mode: from the grabbed row's group; none only when every member's own row is in the target", () => {
    const t = fakeEngine({
      lists: [inbox],
      tags: [tag("g1", { name: "a" }), tag("g2", { name: "b" })],
      tasks: [todo("t1", "inbox", "a"), todo("t2", "inbox", "b"), todo("t3", "inbox", "c")],
      taskTags: [taskTag("t1", "g1"), taskTag("t2", "g1"), taskTag("t2", "g2")],
    });
    // 0 g:t:g1, 1 t:g1:t1, 2 t:g1:t2, 3 g:t:g2, 4 t:g2:t2, 5 g:t:none, 6 t:none:t3
    const r = sidebarRows(t, opts({ groupBy: "tag" }));
    const g = (key: string, members: DragMember[]): DragItem => ({ kind: "task", id: members.find((m) => m.key === key)!.id, key, group: members });
    const t1 = { id: "t1", key: "t:g1:t1" };
    const t2b = { id: "t2", key: "t:g2:t2" };
    const t3 = { id: "t3", key: "t:none:t3" };
    expect(drop(g("t:g1:t1", [t1, t3]), at(3, 0.5), r, rulesOf(t))).toEqual({ target: { kind: "task-retag", from: "g1", to: "g2" }, indicator: { kind: "inside", row: 3 } });
    expect(drop(g("t:g2:t2", [t1, t2b]), at(0, 0.5), r, rulesOf(t)).target).toEqual({ kind: "task-retag", from: "g2", to: "g1" }); // t1 is in g1 already, t2 not
    expect(drop(g("t:g1:t1", [t1, { id: "t2", key: "t:g1:t2" }]), at(2, 0.5), r, rulesOf(t))).toEqual(NONE);
    expect(drop(g("t:g1:t1", [t1, { id: "t2", key: "t:g1:t2" }, { id: "t9" }]), at(2, 0.5), r, rulesOf(t)).target).toEqual({ kind: "task-retag", from: "g1", to: "g1" });
  });
});

describe("groupItems: a group drop's items (multi-selection spec §7)", () => {
  const utc = (d: number, h: number) => ts(Date.UTC(2026, 10, d, h));
  const day = (id: string, date: string, over: Parameters<typeof task>[1] = {}) =>
    todo(id, "work", "z", { scheduleKind: ScheduleKind.ALL_DAY, startDate: date, endDate: date, ...over });
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" })],
    tags: [tag("g1", { name: "a" }), tag("g2", { name: "b" })],
    tasks: [
      todo("r1", "work", "a"),
      todo("r2", "work", "b"),
      todo("r3", "work", "c"),
      todo("x1", "work", "d", { scheduleKind: ScheduleKind.TIMED, startAt: utc(20, 9), endAt: utc(20, 10), tz: "UTC" }),
      day("x2", "2026-11-20"),
      day("x3", "2026-11-18"),
      todo("x4", "work", "e"),
      repeating("rep", "FREQ=DAILY", "2026-11-16", { listId: "work", sortKey: "f" }),
    ],
    taskTags: [taskTag("r1", "g2"), taskTag("r2", "g1"), taskTag("r2", "g2")],
  });
  const rows = sidebarRows(e, opts());
  const tagRows = sidebarRows(e, opts({ groupBy: "tag" }));

  it("the rows of members in row order, then the rowless by the calendar's reading order (unscheduled last), stable", () => {
    const members: DragMember[] = [
      { id: "x4" }, // unscheduled, calendar-picked: rowless
      { id: "x1" }, // the 20th, timed
      { id: "r3", key: "t:r3" },
      { id: "x2" }, // the 20th, all day: before a timed one
      { id: "r1", key: "t:r1" },
      { id: "x3", key: "t:gone" }, // a key that is no row: rowless; the 18th
    ];
    expect(groupItems(rows, members, e, "UTC").map((i) => i.id)).toEqual(["r1", "r3", "x3", "x2", "x1", "x4"]);
  });

  it("an occurrence stands for its series: one item per task, the first in that order wins", () => {
    const members: DragMember[] = [
      { id: "rep", occurrence: "2026-11-25" },
      { id: "x2" },
      { id: "rep", occurrence: "2026-11-17" },
    ];
    expect(groupItems(rows, members, e, "UTC").map((i) => i.id)).toEqual(["rep", "x2"]);
  });

  it("from: the tag group of the member's own row in Tag mode; null for a rowless member or a No tags row", () => {
    const keys = tagRows.filter((r) => r.kind === "task").map((r) => r.key);
    expect(keys).toEqual(expect.arrayContaining(["t:g1:r2", "t:g2:r1", "t:g2:r2", "t:none:r3"]));
    const members: DragMember[] = [{ id: "r2", key: "t:g2:r2" }, { id: "r1", key: "t:g2:r1" }, { id: "r3", key: "t:none:r3" }, { id: "x2" }];
    // Row order: r1 before r2 in g2.
    expect(groupItems(tagRows, members, e, "UTC")).toEqual([
      { id: "r1", from: "g2" },
      { id: "r2", from: "g2" },
      { id: "r3", from: null },
      { id: "x2", from: null },
    ]);
  });
});

describe("resolveDrop, closed subtasks shown (owner 2026-11-24)", () => {
  // 0 l:inbox, 1 l:work, 2 t:p, 3 t:o1, 4 t:d1 (done), 5 t:o2, 6 t:x, 7 new-list
  const e = fakeEngine({
    lists: [inbox, list("work", { sortKey: "b" })],
    tasks: [
      todo("p", "work", "a"),
      todo("o1", "work", "a", { parentTaskId: "p" }),
      task("d1", { listId: "work", sortKey: "b", parentTaskId: "p", status: TaskStatus.DONE, completedAt: ts(5) }),
      todo("o2", "work", "c", { parentTaskId: "p" }),
      todo("x", "work", "b"),
    ],
  });
  const rows = sidebarRows(e, opts());
  const shown: DropRules = { ...rulesOf(e), doneSubtasks: () => true };
  const drop = (id: string, y: number, rules: DropRules = shown) => resolveDrop(rows, { kind: "task", id }, y, H, rules);

  it("lays the rows out with the closed subtask in place", () => {
    expect(rows.map((r) => r.key)).toEqual(["l:inbox", "l:work", "t:p", "t:o1", "t:d1", "t:o2", "t:x", "new-list"]);
  });

  it("a closed subtask is a sibling: a drop before or after it counts it", () => {
    expect(drop("x", at(4, 0.1))).toEqual({
      target: { kind: "task-move", listId: "work", parentTaskId: "p", index: 1 },
      indicator: { kind: "line", beforeRow: 4, depth: 2 },
    });
    expect(drop("x", at(4, 0.9))).toEqual({
      target: { kind: "task-move", listId: "work", parentTaskId: "p", index: 2 },
      indicator: { kind: "line", beforeRow: 5, depth: 2 },
    });
    expect(drop("x", at(5, 0.9)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: "p", index: 3 });
  });

  it("never inside a closed subtask: its upper half is before it, its lower half after", () => {
    expect(drop("x", at(4, 0.4)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: "p", index: 1 });
    expect(drop("x", at(4, 0.6)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: "p", index: 2 });
  });

  it("a closed subtask drags among its siblings; where it is already is no target", () => {
    expect(drop("d1", at(5, 0.9)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: "p", index: 2 });
    expect(drop("d1", at(3, 0.1)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: "p", index: 0 });
    expect(drop("d1", at(3, 0.9))).toEqual(NONE); // after o1: its own place
    expect(drop("o2", at(4, 0.1)).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: "p", index: 1 });
  });

  it("with closed subtasks hidden (no `doneSubtasks`), a closed row is neither a target nor a source", () => {
    const hidden = rulesOf(e);
    expect(drop("x", at(4, 0.1), hidden)).toEqual(NONE);
    expect(drop("d1", at(5, 0.9), hidden)).toEqual(NONE);
    expect(drop("x", at(5, 0.1), hidden).target).toEqual({ kind: "task-move", listId: "work", parentTaskId: "p", index: 1 });
  });
});
