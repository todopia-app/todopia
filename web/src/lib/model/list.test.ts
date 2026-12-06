import { describe, expect, it } from "vitest";
import { EntityKind, ListKind, Op, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import {
  HUES,
  MAX_LIST_NAME,
  canMoveList,
  cleanName,
  createList,
  hueOf,
  listDepth,
  listTreeOrder,
  liveLists,
  moveList,
  nextHue,
  renameList,
  setListColor,
  setListCover,
  subtreeHeight,
  topmostLists,
  trashCounts,
  trashList,
} from "./list";
import { setTrashCounts } from "./list-set";
import { fakeEngine } from "../../../test/commands-fixtures";
import { cover, list, task, ts } from "../../../test/sync-fixtures";

const paths = (m: { mask?: { paths: string[] } }) => [...(m.mask?.paths ?? [])].sort();
const val = (m: { patch: { value?: unknown } }) => m.patch.value as ReturnType<typeof list>;

describe("hues", () => {
  it("lists the Loam hues in order", () => {
    expect(HUES).toEqual(["blue", "green", "red", "orange", "purple", "pink", "amber", "neutral"]);
  });

  it("hueOf maps empty and unknown colours to neutral", () => {
    expect(hueOf("")).toBe("neutral");
    expect(hueOf("teal")).toBe("neutral");
    expect(hueOf("red")).toBe("red");
  });

  it("nextHue is round robin after the newest custom list", () => {
    const l = (id: string, color: string, ms: number, kind = ListKind.CUSTOM) =>
      list(id, { color, kind, createdAt: ts(ms) });
    expect(nextHue([])).toBe("blue");
    expect(nextHue([l("a", "blue", 1)])).toBe("green");
    expect(nextHue([l("a", "neutral", 1)])).toBe("blue");
    expect(nextHue([l("a", "teal", 1)])).toBe("blue");
    expect(nextHue([l("a", "", 1)])).toBe("blue");
    // newest by createdAt, not by iteration order; the Inbox does not count
    expect(
      nextHue([l("b", "red", 3), l("a", "blue", 1), l("i", "pink", 9, ListKind.INBOX)]),
    ).toBe("orange");
    // equal createdAt: the greater id wins
    expect(nextHue([l("a", "blue", 1), l("b", "red", 1)])).toBe("orange");
    // a list without createdAt (created here, delta not yet arrived) is the newest
    expect(nextHue([l("a", "blue", 5), list("z", { color: "green", kind: ListKind.CUSTOM })])).toBe(
      "red",
    );
    expect(nextHue(new Set([l("a", "blue", 1)]))).toBe("green");
  });
});

describe("cleanName", () => {
  it("trims and strips NUL", () => {
    expect(cleanName("  Work\u0000 ")).toBe("Work");
  });
  it("exports the rune limit", () => {
    expect(MAX_LIST_NAME).toBe(200);
  });
});

describe("builders", () => {
  it("createList builds a custom-list CREATE", () => {
    const m = createList({ name: "Work", parentId: "p", color: "green", sortKey: "a" });
    expect(m.op).toBe(Op.CREATE);
    expect(m.entity).toBe(EntityKind.LIST);
    expect(m.clientMutId).toBe("");
    expect(m.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
    expect(m.patch.case).toBe("list");
    const l = val(m);
    expect(l.id).toBe(m.id);
    expect(l.name).toBe("Work");
    expect(l.parentId).toBe("p");
    expect(l.color).toBe("green");
    expect(l.emoji).toBe("");
    expect(l.sortKey).toBe("a");
    expect(l.kind).toBe(ListKind.CUSTOM);
    expect(paths(m)).toEqual(["name", "parent_id", "color", "emoji", "sort_key", "kind"].sort());
  });

  it("createList at top level has an empty parent id", () => {
    expect(val(createList({ name: "x", parentId: null, color: "blue", sortKey: "a" })).parentId).toBe("");
  });

  it("renameList masks only name", () => {
    const m = renameList(list("l1"), "New");
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.LIST);
    expect(m.id).toBe("l1");
    expect(m.clientMutId).toBe("");
    expect(paths(m)).toEqual(["name"]);
    expect(val(m).name).toBe("New");
  });

  it("setListColor masks only color", () => {
    const m = setListColor(list("l1"), "pink");
    expect(paths(m)).toEqual(["color"]);
    expect(val(m).color).toBe("pink");
  });

  it("moveList masks parent_id and sort_key, or sort_key alone within the same parent", () => {
    const m = moveList(list("l1", { parentId: "p" }), "q", "b");
    expect(paths(m)).toEqual(["parent_id", "sort_key"]);
    expect(val(m).parentId).toBe("q");
    expect(val(m).sortKey).toBe("b");
    const top = moveList(list("l1", { parentId: "p" }), null, "b");
    expect(paths(top)).toEqual(["parent_id", "sort_key"]);
    expect(val(top).parentId).toBe("");
    const same = moveList(list("l1", { parentId: "p" }), "p", "c");
    expect(paths(same)).toEqual(["sort_key"]);
    const sameTop = moveList(list("l1"), null, "c");
    expect(paths(sameTop)).toEqual(["sort_key"]);
  });

  it("trashList is a DELETE with an empty trash batch id", () => {
    const m = trashList(list("l1"));
    expect(m.op).toBe(Op.DELETE);
    expect(m.entity).toBe(EntityKind.LIST);
    expect(m.id).toBe("l1");
    expect(m.clientMutId).toBe("");
    expect(m.trashBatchId).toBe("");
  });
});

/** A chain top ← l2 ← ... ← l<n> (depth i for li). */
function chain(n: number) {
  return Array.from({ length: n }, (_, i) =>
    list(`l${i + 1}`, { kind: ListKind.CUSTOM, parentId: i === 0 ? "" : `l${i}` }),
  );
}

describe("tree rules", () => {
  it("listDepth and subtreeHeight", () => {
    const e = fakeEngine({ lists: chain(3) });
    expect(listDepth(e, "l1")).toBe(1);
    expect(listDepth(e, "l3")).toBe(3);
    expect(subtreeHeight(e, "l1")).toBe(3);
    expect(subtreeHeight(e, "l3")).toBe(1);
  });

  it("subtreeHeight ignores trashed lists", () => {
    const ls = chain(3);
    ls[2] = list("l3", { parentId: "l2", deletedAt: ts(1) });
    const e = fakeEngine({ lists: ls });
    expect(subtreeHeight(e, "l1")).toBe(2);
  });

  it("canMoveList rejects the Inbox, itself, a descendant and a trashed list or parent", () => {
    const e = fakeEngine({
      lists: [
        list("inbox", { kind: ListKind.INBOX }),
        ...chain(3),
        list("x", { kind: ListKind.CUSTOM }),
        list("gone", { kind: ListKind.CUSTOM, deletedAt: ts(1) }),
      ],
    });
    expect(canMoveList(e, "inbox", null)).toBe(false);
    expect(canMoveList(e, "inbox", "x")).toBe(false);
    expect(canMoveList(e, "l1", "l1")).toBe(false);
    expect(canMoveList(e, "l1", "l3")).toBe(false);
    expect(canMoveList(e, "l1", "l2")).toBe(false);
    expect(canMoveList(e, "gone", null)).toBe(false);
    expect(canMoveList(e, "x", "gone")).toBe(false);
    expect(canMoveList(e, "x", "inbox")).toBe(false);
    expect(canMoveList(e, "x", "l3")).toBe(true);
    expect(canMoveList(e, "l3", null)).toBe(true);
    expect(canMoveList(e, "l3", "l1")).toBe(true);
  });

  it("canMoveList rejects a missing list or parent", () => {
    const e = fakeEngine({ lists: [list("x", { kind: ListKind.CUSTOM })] });
    expect(canMoveList(e, "nope", null)).toBe(false);
    expect(canMoveList(e, "x", "nope")).toBe(false);
  });

  it("canMoveList enforces depth 10", () => {
    const e = fakeEngine({
      lists: [
        ...chain(10),
        list("leaf", { kind: ListKind.CUSTOM }),
        // 3-level subtree s1 ← s2 ← s3
        list("s1", { kind: ListKind.CUSTOM }),
        list("s2", { kind: ListKind.CUSTOM, parentId: "s1" }),
        list("s3", { kind: ListKind.CUSTOM, parentId: "s2" }),
      ],
    });
    expect(canMoveList(e, "leaf", "l9")).toBe(true);
    expect(canMoveList(e, "leaf", "l10")).toBe(false);
    expect(canMoveList(e, "s1", "l7")).toBe(true);
    expect(canMoveList(e, "s1", "l8")).toBe(false);
    // a chain of 10 is itself fine at the top; an 11-deep subtree is not
    expect(canMoveList(fakeEngine({ lists: chain(11) }), "l1", null)).toBe(false);
    expect(canMoveList(fakeEngine({ lists: chain(10) }), "l1", null)).toBe(true);
  });

  it("trashCounts counts live descendants and live tasks only", () => {
    const e = fakeEngine({
      lists: [
        list("a", { kind: ListKind.CUSTOM }),
        list("b", { kind: ListKind.CUSTOM, parentId: "a" }),
        list("c", { kind: ListKind.CUSTOM, parentId: "b" }),
        list("d", { kind: ListKind.CUSTOM, parentId: "a", deletedAt: ts(1) }),
        list("e", { kind: ListKind.CUSTOM, parentId: "d" }),
      ],
      tasks: [
        task("t1", { listId: "a" }),
        task("t2", { listId: "a", deletedAt: ts(1) }),
        task("t3", { listId: "b", status: TaskStatus.DONE }),
        task("t4", { listId: "c", parentTaskId: "t3" }),
        task("t5", { listId: "e" }),
        task("t6", { listId: "other" }),
      ],
    });
    expect(trashCounts(e, "a")).toEqual({ lists: 2, tasks: 3 });
    expect(trashCounts(e, "c")).toEqual({ lists: 0, tasks: 1 });
  });

  it("subtreeHeight and trashCounts stay finite over a transient cycle", () => {
    const e = fakeEngine({
      lists: [
        list("a", { kind: ListKind.CUSTOM, parentId: "b" }),
        list("b", { kind: ListKind.CUSTOM, parentId: "a" }),
      ],
      tasks: [task("t1", { listId: "a" }), task("t2", { listId: "b" })],
    });
    expect(subtreeHeight(e, "a")).toBe(2);
    expect(trashCounts(e, "a")).toEqual({ lists: 1, tasks: 2 });
    expect(Number.isFinite(listDepth(e, "a"))).toBe(true);
    expect(canMoveList(e, "a", null)).toBe(true);
  });

  it("liveLists is live, ordered, and has no Inbox at top level", () => {
    const e = fakeEngine({
      lists: [
        list("inbox", { kind: ListKind.INBOX, sortKey: "a" }),
        list("b", { kind: ListKind.CUSTOM, sortKey: "c" }),
        list("a", { kind: ListKind.CUSTOM, sortKey: "b" }),
        list("gone", { kind: ListKind.CUSTOM, sortKey: "d", deletedAt: ts(1) }),
        list("child2", { kind: ListKind.CUSTOM, parentId: "a", sortKey: "b" }),
        list("child1", { kind: ListKind.CUSTOM, parentId: "a", sortKey: "a" }),
      ],
    });
    expect(liveLists(e, null).map((l) => l.id)).toEqual(["a", "b"]);
    expect(liveLists(e, "a").map((l) => l.id)).toEqual(["child1", "child2"]);
  });
});

describe("list sets", () => {
  // inbox; a (a1 (a1x), a2); b; c (c1); gone (trashed)
  const e = fakeEngine({
    lists: [
      list("inbox", { kind: ListKind.INBOX, sortKey: "a0" }),
      list("a", { kind: ListKind.CUSTOM, sortKey: "a" }),
      list("a1", { kind: ListKind.CUSTOM, parentId: "a", sortKey: "a" }),
      list("a1x", { kind: ListKind.CUSTOM, parentId: "a1", sortKey: "a" }),
      list("a2", { kind: ListKind.CUSTOM, parentId: "a", sortKey: "b" }),
      list("b", { kind: ListKind.CUSTOM, sortKey: "b" }),
      list("c", { kind: ListKind.CUSTOM, sortKey: "c" }),
      list("c1", { kind: ListKind.CUSTOM, parentId: "c", sortKey: "a" }),
      list("gone", { kind: ListKind.CUSTOM, sortKey: "d", deletedAt: ts(1) }),
    ],
    tasks: [
      task("t1", { listId: "a" }),
      task("t2", { listId: "a", parentTaskId: "t1" }),
      task("t3", { listId: "a1x" }),
      task("t4", { listId: "a2", deletedAt: ts(1) }),
      task("t5", { listId: "b" }),
      task("t6", { listId: "c1" }),
    ],
  });
  const ids = (ls: { id: string }[]) => ls.map((l) => l.id);

  it("listTreeOrder: tree order, drops the Inbox, trashed, unknown and repeated ids", () => {
    expect(ids(listTreeOrder(e, ["c1", "b", "inbox", "a2", "gone", "nope", "a", "b", "a1x"]))).toEqual(["a", "a1x", "a2", "b", "c1"]);
    expect(listTreeOrder(e, [])).toEqual([]);
  });

  it("topmostLists drops a child whose parent is selected, also when the child's parent is collapsed", () => {
    // Collapsing is view state: the model walks the tree, so a nested selected list is dropped all the same.
    expect(ids(topmostLists(e, ["a1x", "a", "a2", "c1", "b"]))).toEqual(["a", "b", "c1"]);
    // A grandchild under a selected grandparent whose own parent is not selected.
    expect(ids(topmostLists(e, ["a1x", "a"]))).toEqual(["a"]);
    expect(ids(topmostLists(e, ["a1x", "a2"]))).toEqual(["a1x", "a2"]);
  });

  it("setTrashCounts: a selected child counts as selected, not as a sublist; tasks of every subtree once", () => {
    // a (with a1, a1x, a2) and a1 selected: a1 is inside a, so it is selected and not a sublist; a's other
    // descendants (a1x, a2) are sublists. Tasks: t1, t2 (a), t3 (a1x); t4 is trashed.
    expect(setTrashCounts(e, ["a", "a1"])).toEqual({ selected: 2, lists: 2, tasks: 3 });
    // Two disjoint subtrees: b has t5; c has the sublist c1 and t6.
    expect(setTrashCounts(e, ["b", "c"])).toEqual({ selected: 2, lists: 1, tasks: 2 });
    expect(setTrashCounts(e, ["a1x", "inbox", "gone"])).toEqual({ selected: 1, lists: 0, tasks: 1 });
    expect(setTrashCounts(e, [])).toEqual({ selected: 0, lists: 0, tasks: 0 });
  });
});

describe("setListCover", () => {
  it("is one update masking cover, with a copy of the cover; undefined clears", () => {
    const c = cover();
    const m = setListCover(list("l1"), c);
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.LIST);
    expect(paths(m)).toEqual(["cover"]);
    expect(val(m).cover).toEqual(c);
    expect(val(m).cover).not.toBe(c);
    const cleared = setListCover(list("l1", { cover: c }), undefined);
    expect(paths(cleared)).toEqual(["cover"]);
    expect(val(cleared).cover).toBeUndefined();
  });
});
