import { describe, expect, it } from "vitest";
import { EntityKind, ListKind, Op, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { SCHEDULE_PATHS } from "./schedule";
import {
  closeTree,
  reopenChain,
  reopenUnder,
  subtreeListMoves,
  subtreeTrash,
  topmost,
  treeOrder,
} from "./subtasks";
import { doneChildren, openChildren, subtaskRows } from "./subtask-list";
import { fakeEngine } from "../../../test/commands-fixtures";
import { list, task, ts } from "../../../test/sync-fixtures";

const open = (id: string, over: Parameters<typeof task>[1] = {}) =>
  task(id, { status: TaskStatus.TODO, ...over });
const done = (id: string, over: Parameters<typeof task>[1] = {}) =>
  task(id, { status: TaskStatus.DONE, completedAt: ts(1), ...over });
const wontDo = (id: string, over: Parameters<typeof task>[1] = {}) =>
  task(id, { status: TaskStatus.WONT_DO, completedAt: ts(1), ...over });

/** [id, status] of every UPDATE of status the mutations carry. */
const statuses = (ms: ReturnType<typeof closeTree>) =>
  ms.map((m) => {
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.TASK);
    expect([...(m.mask?.paths ?? [])]).toEqual(["status"]);
    return [m.id, (m.patch.value as { status: TaskStatus }).status];
  });

describe("openChildren / doneChildren", () => {
  const e = fakeEngine({
    tasks: [
      open("p"),
      open("a", { parentTaskId: "p", sortKey: "a" }),
      done("b", { parentTaskId: "p", sortKey: "b" }),
      open("c", { parentTaskId: "p", sortKey: "c", deletedAt: ts(1) }),
      done("d", { parentTaskId: "p", sortKey: "d", deletedAt: ts(1) }),
      open("e", { parentTaskId: "p", sortKey: "e" }),
      task("f", { parentTaskId: "p", sortKey: "f", status: TaskStatus.BACKLOG }),
    ],
  });
  it("open children are the live to-do ones, in order (isOpenTask: a backlog child has no row, so it is not one)", () => {
    expect(openChildren(e, "p").map((t) => t.id)).toEqual(["a", "e"]);
  });
  it("done children are the live done ones", () => {
    expect(doneChildren(e, "p").map((t) => t.id)).toEqual(["b"]);
  });
});

describe("subtaskRows (owner 2026-11-24: the sidebar's order)", () => {
  it("the open and the closed children together, in sibling order; trashed ones and a to-do parent's backlog children have none", () => {
    const e = fakeEngine({
      tasks: [
        open("p"),
        open("a", { parentTaskId: "p", sortKey: "a" }),
        done("b", { parentTaskId: "p", sortKey: "b" }),
        open("c", { parentTaskId: "p", sortKey: "c", deletedAt: ts(1) }),
        wontDo("w", { parentTaskId: "p", sortKey: "d" }),
        open("e", { parentTaskId: "p", sortKey: "e" }),
        task("f", { parentTaskId: "p", sortKey: "f", status: TaskStatus.BACKLOG }),
        task("n", { parentTaskId: "p", sortKey: "g", status: TaskStatus.NOTE }),
      ],
    });
    expect(subtaskRows(e, "p").map((t) => t.id)).toEqual(["a", "b", "w", "e", "n"]);
    expect(openChildren(e, "p").map((t) => t.id)).toEqual(["a", "e", "n"]);
    expect(doneChildren(e, "p").map((t) => t.id)).toEqual(["b", "w"]);
  });

  it("under a backlog parent its backlog children are rows, in their place among the closed ones", () => {
    const e = fakeEngine({
      tasks: [
        task("bp", { status: TaskStatus.BACKLOG }),
        done("d", { parentTaskId: "bp", sortKey: "a" }),
        task("b", { parentTaskId: "bp", sortKey: "b", status: TaskStatus.BACKLOG }),
      ],
    });
    expect(subtaskRows(e, "bp").map((t) => t.id)).toEqual(["d", "b"]);
  });
});

describe("openChildren / doneChildren: won't do (Won't do 2026-11-22)", () => {
  it("a won't-do child is closed: in the done children, open under neither a to-do nor a backlog parent", () => {
    const e = fakeEngine({
      tasks: [
        open("p"),
        open("a", { parentTaskId: "p", sortKey: "a" }),
        wontDo("w", { parentTaskId: "p", sortKey: "b" }),
        done("d", { parentTaskId: "p", sortKey: "c" }),
        task("bp", { status: TaskStatus.BACKLOG }),
        wontDo("bw", { parentTaskId: "bp", sortKey: "a" }),
        task("b", { parentTaskId: "bp", sortKey: "b", status: TaskStatus.BACKLOG }),
      ],
    });
    expect(openChildren(e, "p").map((t) => t.id)).toEqual(["a"]);
    expect(doneChildren(e, "p").map((t) => t.id)).toEqual(["w", "d"]);
    expect(openChildren(e, "bp").map((t) => t.id)).toEqual(["b"]);
  });
});

describe("openChildren: notes (notes spec §5.4)", () => {
  it("a note child has a row: open under a to-do parent and under a backlog parent alike", () => {
    const e = fakeEngine({
      tasks: [
        open("p"),
        open("a", { parentTaskId: "p", sortKey: "a" }),
        task("n", { parentTaskId: "p", sortKey: "b", status: TaskStatus.NOTE }),
        task("bp", { status: TaskStatus.BACKLOG }),
        task("b", { parentTaskId: "bp", sortKey: "a", status: TaskStatus.BACKLOG }),
        task("m", { parentTaskId: "bp", sortKey: "b", status: TaskStatus.NOTE }),
      ],
    });
    expect(openChildren(e, "p").map((t) => t.id)).toEqual(["a", "n"]);
    expect(openChildren(e, "bp").map((t) => t.id)).toEqual(["b", "m"]);
    expect(doneChildren(e, "p")).toEqual([]);
  });
});

describe("closeTree with done", () => {
  const e = fakeEngine({
    tasks: [
      open("p"),
      open("a", { parentTaskId: "p", sortKey: "a" }),
      open("a1", { parentTaskId: "a", sortKey: "a" }),
      open("a1x", { parentTaskId: "a1", sortKey: "a" }),
      done("b", { parentTaskId: "p", sortKey: "b" }),
      open("b1", { parentTaskId: "b", sortKey: "a" }),
      open("c", { parentTaskId: "p", sortKey: "c", deletedAt: ts(1) }),
      open("c1", { parentTaskId: "c", sortKey: "a" }),
      open("other"),
    ],
  });

  it("completes the task and every open live descendant at any depth, one mutation each", () => {
    const ms = closeTree(e, e.tasks.get("p")!, TaskStatus.DONE);
    expect(statuses(ms)).toEqual([
      ["p", TaskStatus.DONE],
      ["a", TaskStatus.DONE],
      ["a1", TaskStatus.DONE],
      ["a1x", TaskStatus.DONE],
      ["b1", TaskStatus.DONE],
    ]);
  });

  it("skips done and trashed descendants (and what hangs under a trashed one)", () => {
    const ids = closeTree(e, e.tasks.get("p")!, TaskStatus.DONE).map((m) => m.id);
    expect(ids).not.toContain("b");
    expect(ids).not.toContain("c");
    expect(ids).not.toContain("c1");
    expect(ids).not.toContain("other");
  });

  it("a leaf is just its own mutation", () => {
    expect(statuses(closeTree(e, e.tasks.get("other")!, TaskStatus.DONE))).toEqual([["other", TaskStatus.DONE]]);
  });

  it("skips a note subtask: it stays a note, and its own open subtasks complete (notes spec §5.4)", () => {
    const n = fakeEngine({
      tasks: [
        open("p"),
        task("note", { parentTaskId: "p", sortKey: "a", status: TaskStatus.NOTE }),
        open("t", { parentTaskId: "p", sortKey: "b" }),
      ],
    });
    expect(statuses(closeTree(n, n.tasks.get("p")!, TaskStatus.DONE))).toEqual([
      ["p", TaskStatus.DONE],
      ["t", TaskStatus.DONE],
    ]);
    const deep = fakeEngine({ tasks: [open("p"), task("note", { parentTaskId: "p", status: TaskStatus.NOTE }), open("u", { parentTaskId: "note" })] });
    expect(statuses(closeTree(deep, deep.tasks.get("p")!, TaskStatus.DONE))).toEqual([
      ["p", TaskStatus.DONE],
      ["u", TaskStatus.DONE],
    ]);
  });
});

describe("closeTree (Won't do 2026-11-22)", () => {
  const e = fakeEngine({
    tasks: [
      open("p"),
      open("todo", { parentTaskId: "p", sortKey: "a" }),
      task("back", { parentTaskId: "p", sortKey: "b", status: TaskStatus.BACKLOG }),
      done("done", { parentTaskId: "p", sortKey: "c" }),
      open("grand", { parentTaskId: "done", sortKey: "a" }),
      wontDo("wont", { parentTaskId: "p", sortKey: "d" }),
      task("note", { parentTaskId: "p", sortKey: "e", status: TaskStatus.NOTE }),
    ],
  });

  it("closes the task and its open (to-do, backlog) live descendants with the status; done, won't-do and note ones stay", () => {
    expect(statuses(closeTree(e, e.tasks.get("p")!, TaskStatus.WONT_DO))).toEqual([
      ["p", TaskStatus.WONT_DO],
      ["todo", TaskStatus.WONT_DO],
      ["back", TaskStatus.WONT_DO],
      ["grand", TaskStatus.WONT_DO],
    ]);
  });

  it("closeTree with done on a parent with a won't-do child leaves the child won't do (Review Focus 1)", () => {
    const ms = statuses(closeTree(e, e.tasks.get("p")!, TaskStatus.DONE));
    expect(ms).toEqual([
      ["p", TaskStatus.DONE],
      ["todo", TaskStatus.DONE],
      ["back", TaskStatus.DONE],
      ["grand", TaskStatus.DONE],
    ]);
    expect(ms.map(([id]) => id)).not.toContain("wont");
  });
});

describe("reopenChain / reopenUnder: a won't-do chain (Won't do 2026-11-22)", () => {
  it("reopens a won't-do parent and a done grandparent, each to openStatusUnder its parent", () => {
    const e = fakeEngine({ tasks: [done("g"), wontDo("p", { parentTaskId: "g" }), open("t", { parentTaskId: "p" })] });
    expect(statuses(reopenChain(e, e.tasks.get("t")!))).toEqual([
      ["t", TaskStatus.TODO],
      ["p", TaskStatus.TODO],
      ["g", TaskStatus.TODO],
    ]);
    expect(reopenUnder(e, "p").status).toBe(TaskStatus.TODO);
    const b = fakeEngine({ tasks: [task("bg", { status: TaskStatus.BACKLOG }), wontDo("p", { parentTaskId: "bg" }), open("t", { parentTaskId: "p" })] });
    expect(statuses(reopenChain(b, b.tasks.get("t")!))).toEqual([
      ["t", TaskStatus.BACKLOG],
      ["p", TaskStatus.BACKLOG],
    ]);
  });
});

describe("reopenChain / reopenUnder", () => {
  const e = fakeEngine({
    tasks: [
      done("root"),
      done("mid", { parentTaskId: "root" }),
      done("leaf", { parentTaskId: "mid" }),
      open("openParent"),
      done("child", { parentTaskId: "openParent" }),
      done("gone", { deletedAt: ts(1) }),
      done("underGone", { parentTaskId: "gone" }),
    ],
  });

  it("reopens the task and its done ancestors, nearest first", () => {
    expect(statuses(reopenChain(e, e.tasks.get("leaf")!))).toEqual([
      ["leaf", TaskStatus.TODO],
      ["mid", TaskStatus.TODO],
      ["root", TaskStatus.TODO],
    ]);
  });

  it("leaves open ancestors alone", () => {
    expect(statuses(reopenChain(e, e.tasks.get("child")!))).toEqual([["child", TaskStatus.TODO]]);
  });

  it("never writes a trashed ancestor", () => {
    expect(reopenChain(e, e.tasks.get("underGone")!).map((m) => m.id)).toEqual(["underGone"]);
  });

  it("reopenUnder: a done parent and its done ancestors become TODO", () => {
    expect(statuses(reopenUnder(e, "mid").mutations)).toEqual([
      ["mid", TaskStatus.TODO],
      ["root", TaskStatus.TODO],
    ]);
  });

  it("reopenUnder: an open or missing parent, or none, gives nothing", () => {
    expect(reopenUnder(e, "openParent").mutations).toEqual([]);
    expect(reopenUnder(e, "nope").mutations).toEqual([]);
    expect(reopenUnder(e, null).mutations).toEqual([]);
  });
});

describe("backlog parents (M5a A9)", () => {
  const backlog = (id: string, over: Parameters<typeof task>[1] = {}) => task(id, { status: TaskStatus.BACKLOG, ...over });
  const e = fakeEngine({
    tasks: [
      backlog("bp"),
      backlog("a", { parentTaskId: "bp", sortKey: "a" }),
      open("b", { parentTaskId: "bp", sortKey: "b" }),
      done("c", { parentTaskId: "bp", sortKey: "c" }),
      open("d", { parentTaskId: "bp", sortKey: "d", deletedAt: ts(1) }),
      done("doneUnderBacklog", { parentTaskId: "bp", sortKey: "e" }),
      done("deep", { parentTaskId: "doneUnderBacklog" }),
      done("leaf", { parentTaskId: "deep" }),
      open("tp"),
      done("dmid", { parentTaskId: "tp" }),
      done("dleaf", { parentTaskId: "dmid" }),
      done("droot"),
      backlog("bUnderDone", { parentTaskId: "droot" }),
      done("x", { parentTaskId: "bUnderDone" }),
    ],
  });

  it("openChildren of a backlog parent are its live not-done children (backlog and to-do), in order", () => {
    expect(openChildren(e, "bp").map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("openChildren of a to-do parent stay its to-do children", () => {
    expect(openChildren(e, "tp").map((t) => t.id)).toEqual([]);
    expect(openChildren(e, "bUnderDone").map((t) => t.id)).toEqual([]);
  });

  it("reopenChain under a backlog parent reopens the task as backlog", () => {
    expect(statuses(reopenChain(e, e.tasks.get("c")!))).toEqual([["c", TaskStatus.BACKLOG]]);
    // The walk goes on past the open parent, as for to-do parents: the done root above it reopens (as to-do).
    expect(statuses(reopenChain(e, e.tasks.get("x")!))).toEqual([
      ["x", TaskStatus.BACKLOG],
      ["droot", TaskStatus.TODO],
    ]);
  });

  it("a done chain under a backlog ancestor reopens as backlog, nearest first", () => {
    expect(statuses(reopenChain(e, e.tasks.get("leaf")!))).toEqual([
      ["leaf", TaskStatus.BACKLOG],
      ["deep", TaskStatus.BACKLOG],
      ["doneUnderBacklog", TaskStatus.BACKLOG],
    ]);
    expect(statuses(reopenUnder(e, "deep").mutations)).toEqual([
      ["deep", TaskStatus.BACKLOG],
      ["doneUnderBacklog", TaskStatus.BACKLOG],
    ]);
  });

  it("a done chain under a to-do ancestor, or with no open ancestor, reopens as to-do", () => {
    expect(statuses(reopenChain(e, e.tasks.get("dleaf")!))).toEqual([
      ["dleaf", TaskStatus.TODO],
      ["dmid", TaskStatus.TODO],
    ]);
    expect(statuses(reopenUnder(e, "droot").mutations)).toEqual([["droot", TaskStatus.TODO]]);
  });

  it("reopenUnder: the chain's reopen and the status an open child of the parent takes once it applies", () => {
    // A done parent under a backlog grandparent reopens as backlog, so its new child is backlog (C2).
    expect(reopenUnder(e, "doneUnderBacklog").status).toBe(TaskStatus.BACKLOG);
    expect(statuses(reopenUnder(e, "deep").mutations)).toEqual([
      ["deep", TaskStatus.BACKLOG],
      ["doneUnderBacklog", TaskStatus.BACKLOG],
    ]);
    expect(reopenUnder(e, "bp")).toEqual({ mutations: [], status: TaskStatus.BACKLOG });
    expect(reopenUnder(e, "dmid").status).toBe(TaskStatus.TODO);
    expect(reopenUnder(e, "tp")).toEqual({ mutations: [], status: TaskStatus.TODO });
    expect(reopenUnder(e, null)).toEqual({ mutations: [], status: TaskStatus.TODO });
    expect(reopenUnder(e, "nope")).toEqual({ mutations: [], status: TaskStatus.TODO });
  });

  it("reopenChain with backlog: the task and the chain it reopens become backlog (C1)", () => {
    expect(statuses(reopenChain(e, e.tasks.get("dleaf")!, { backlog: true }))).toEqual([
      ["dleaf", TaskStatus.BACKLOG],
      ["dmid", TaskStatus.BACKLOG],
    ]);
    expect(statuses(reopenChain(e, e.tasks.get("droot")!, { backlog: true }))).toEqual([["droot", TaskStatus.BACKLOG]]);
    // Past an open ancestor the usual rule: the done root above bUnderDone reopens as to-do.
    expect(statuses(reopenChain(e, e.tasks.get("x")!, { backlog: true }))).toEqual([
      ["x", TaskStatus.BACKLOG],
      ["droot", TaskStatus.TODO],
    ]);
  });
});

describe("reopening into the backlog clears a schedule (the server's Normalize would make it to-do)", () => {
  const allDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
  const e = fakeEngine({
    tasks: [
      task("bp", { status: TaskStatus.BACKLOG }),
      done("dated", { parentTaskId: "bp", ...allDay }),
      done("datedLeaf", { parentTaskId: "dated", ...allDay }),
    ],
  });

  it("a scheduled task reopened as backlog masks the status and the six schedule fields, cleared", () => {
    const [leaf, parent] = reopenChain(e, e.tasks.get("datedLeaf")!);
    for (const m of [leaf!, parent!]) {
      expect([...m.mask!.paths]).toEqual(["status", ...SCHEDULE_PATHS]);
      expect(m.patch.value).toMatchObject({ status: TaskStatus.BACKLOG, scheduleKind: ScheduleKind.NONE, startDate: "", endDate: "" });
    }
    expect([leaf!.id, parent!.id]).toEqual(["datedLeaf", "dated"]);
  });

  it("a scheduled task reopened as to-do keeps its schedule", () => {
    const g = fakeEngine({ tasks: [done("d", allDay)] });
    expect(statuses(reopenChain(g, g.tasks.get("d")!))).toEqual([["d", TaskStatus.TODO]]);
  });

  it("C1: the backlog run stops at the first dated ancestor, which keeps its day (the usual rule from there up)", () => {
    const g = fakeEngine({
      tasks: [done("top"), done("datedMid", { parentTaskId: "top", ...allDay }), done("plain", { parentTaskId: "datedMid" }), done("s", { parentTaskId: "plain" })],
    });
    const out = reopenChain(g, g.tasks.get("s")!, { backlog: true });
    expect(out.map((m) => [m.id, (m.patch.value as { status: TaskStatus }).status])).toEqual([
      ["s", TaskStatus.BACKLOG],
      ["plain", TaskStatus.BACKLOG],
      ["datedMid", TaskStatus.TODO],
      ["top", TaskStatus.TODO],
    ]);
    expect([...out[2]!.mask!.paths]).toEqual(["status"]);
  });

  it("C1: an undated task under an open to-do parent reopens as to-do", () => {
    const g = fakeEngine({ tasks: [open("p"), done("s", { parentTaskId: "p" })] });
    expect(statuses(reopenChain(g, g.tasks.get("s")!, { backlog: true }))).toEqual([["s", TaskStatus.TODO]]);
  });

  it("C1: an undated task under a dated done parent: the parent reopens as to-do with its date, the task as to-do", () => {
    const g = fakeEngine({ tasks: [done("p", allDay), done("s", { parentTaskId: "p" })] });
    expect(statuses(reopenChain(g, g.tasks.get("s")!, { backlog: true }))).toEqual([
      ["s", TaskStatus.TODO],
      ["p", TaskStatus.TODO],
    ]);
  });
});

describe("subtreeListMoves", () => {
  const e = fakeEngine({
    tasks: [
      open("p", { listId: "l2" }),
      open("a", { parentTaskId: "p", listId: "l1", sortKey: "a" }),
      open("a1", { parentTaskId: "a", listId: "l1", sortKey: "a" }),
      done("a2", { parentTaskId: "a", listId: "l1", sortKey: "b" }),
      open("b", { parentTaskId: "p", listId: "l2", sortKey: "b" }),
      open("b1", { parentTaskId: "b", listId: "l1", sortKey: "a" }),
      open("c", { parentTaskId: "p", listId: "l1", sortKey: "c", deletedAt: ts(1) }),
      open("c1", { parentTaskId: "c", listId: "l1", sortKey: "a" }),
      open("leaf", { listId: "l1" }),
    ],
  });

  it("emits one list_id-only UPDATE per live descendant not in the list, parents first, at every level", () => {
    const ms = subtreeListMoves(e, "p", "l2");
    expect(ms.map((m) => m.id)).toEqual(["a", "a1", "a2", "b1"]);
    for (const m of ms) {
      expect(m.op).toBe(Op.UPDATE);
      expect(m.entity).toBe(EntityKind.TASK);
      expect([...(m.mask?.paths ?? [])]).toEqual(["list_id"]);
      expect((m.patch.value as { listId: string }).listId).toBe("l2");
    }
  });

  it("skips trashed descendants (and what hangs under them) and descendants already in the list", () => {
    const ids = subtreeListMoves(e, "p", "l2").map((m) => m.id);
    expect(ids).not.toContain("b");
    expect(ids).not.toContain("c");
    expect(ids).not.toContain("c1");
  });

  it("a leaf has nothing to move; the task itself is never included", () => {
    expect(subtreeListMoves(e, "leaf", "l2")).toEqual([]);
    expect(subtreeListMoves(e, "p", "l1").map((m) => m.id)).toEqual(["b"]);
  });
});

describe("subtreeTrash", () => {
  const e = fakeEngine({
    tasks: [
      open("p"),
      open("a", { parentTaskId: "p", sortKey: "a" }),
      done("a1", { parentTaskId: "a", sortKey: "a" }),
      open("b", { parentTaskId: "p", sortKey: "b" }),
      open("c", { parentTaskId: "p", sortKey: "c", deletedAt: ts(1) }),
      open("c1", { parentTaskId: "c", sortKey: "a" }),
      open("leaf"),
    ],
  });

  it("emits one task DELETE per live descendant, open or closed, parents first, at every level", () => {
    const ms = subtreeTrash(e, "p");
    expect(ms.map((m) => m.id)).toEqual(["a", "a1", "b"]);
    for (const m of ms) {
      expect(m.op).toBe(Op.DELETE);
      expect(m.entity).toBe(EntityKind.TASK);
    }
  });

  it("skips a trashed descendant and what hangs under it; a leaf has none; the task itself is never included", () => {
    expect(subtreeTrash(e, "p").map((m) => m.id)).not.toContain("c1");
    expect(subtreeTrash(e, "leaf")).toEqual([]);
  });
});

describe("topmost", () => {
  const e = fakeEngine({
    tasks: [
      open("p", { sortKey: "a" }),
      open("c", { parentTaskId: "p", sortKey: "a" }),
      open("g", { parentTaskId: "c", sortKey: "a" }),
      open("q", { sortKey: "b" }),
      open("r", { sortKey: "c" }),
    ],
  });
  it("drops a child and a grandchild of a selected task, keeps siblings, and keeps the input order", () => {
    expect(topmost(e, ["g", "q", "p", "c", "r"])).toEqual(["q", "p", "r"]);
  });
  it("keeps a child whose parent is not in the set, and an id once", () => {
    expect(topmost(e, ["g", "c", "g"])).toEqual(["c"]);
    expect(topmost(e, ["g", "q"])).toEqual(["g", "q"]);
  });
  it("keeps an id that is not in the store (nothing to say about it)", () => {
    expect(topmost(e, ["zz", "p"])).toEqual(["zz", "p"]);
  });
  it("with `covers`, only those ids' subtrees are left out (a series acting at an occurrence covers none)", () => {
    expect(topmost(e, ["p", "c", "g", "q"], new Set(["c"]))).toEqual(["p", "c", "q"]);
    expect(topmost(e, ["p", "g"], new Set())).toEqual(["p", "g"]);
  });
  it("ends on a parent cycle", () => {
    const cyc = fakeEngine({ tasks: [open("x", { parentTaskId: "y" }), open("y", { parentTaskId: "x" })] });
    expect(() => topmost(cyc, ["x", "y"])).not.toThrow();
  });
});

describe("treeOrder", () => {
  const e = fakeEngine({
    lists: [list("l1", { sortKey: "a" }), list("l2", { sortKey: "b" })],
    tasks: [
      open("p", { listId: "l1", sortKey: "a" }),
      open("c1", { listId: "l1", parentTaskId: "p", sortKey: "a" }),
      open("c2", { listId: "l1", parentTaskId: "p", sortKey: "b" }),
      open("g", { listId: "l1", parentTaskId: "c1", sortKey: "a" }),
      open("p2", { listId: "l1", sortKey: "b" }),
      open("o", { listId: "l2", sortKey: "a" }),
    ],
  });
  it("orders across lists by list order, then depth-first", () => {
    expect(treeOrder(e, ["c1", "o", "p"])).toEqual(["p", "c1", "o"]);
    expect(treeOrder(e, ["p2", "g", "c2", "o", "c1", "p"])).toEqual(["p", "c1", "g", "c2", "p2", "o"]);
  });
  it("ignores ids that are not in the store and ids twice", () => {
    expect(treeOrder(e, ["zz", "o", "o", "p"])).toEqual(["p", "o"]);
  });
  it("lists the Inbox first, whatever its sort key", () => {
    const withInbox = fakeEngine({
      lists: [list("l1", { sortKey: "a" }), list("in", { sortKey: "z", kind: ListKind.INBOX })],
      tasks: [open("x", { listId: "l1" }), open("y", { listId: "in" })],
    });
    expect(treeOrder(withInbox, ["x", "y"])).toEqual(["y", "x"]);
  });
});
