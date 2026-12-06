import { describe, expect, it } from "vitest";
import { ListKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { allGroupsCollapsed, areAllGroupsCollapsed, foldGroups, groupKeys } from "./collapse-all";
import { MAX_COLLAPSED, parseSidebarView, serializeSidebarView } from "./sidebar-view";
import { fakeEngine } from "../../../test/commands-fixtures";
import { list, tag, task, ts } from "../../../test/sync-fixtures";

// Port of apps/android/model/src/test/kotlin/com/todopia/model/sidebar/CollapseAllTest.kt:
// "Collapse all" / "Expand all" on the Lists panel (owner 2026-11-25): every group and every task with subtasks.

const inbox = list("inbox", { kind: ListKind.INBOX, sortKey: "a0" });
const todo = (id: string, listId: string, sortKey: string, over: Parameters<typeof task>[1] = {}) =>
  task(id, { listId, sortKey, status: TaskStatus.TODO, ...over });
const done = (id: string, listId: string, sortKey: string, ms: number, over: Parameters<typeof task>[1] = {}) =>
  task(id, { listId, sortKey, status: TaskStatus.DONE, completedAt: ts(ms), ...over });

function reader() {
  return fakeEngine({
    lists: [
      inbox,
      list("work", { sortKey: "b0" }),
      list("sub", { sortKey: "a0", parentId: "work" }),
      list("gone", { sortKey: "c0", deletedAt: ts(1) }),
    ],
    tasks: [
      todo("parent", "work", "a0"),
      todo("child", "work", "a0", { parentTaskId: "parent" }),
      done("closed-child", "work", "a1", 1, { parentTaskId: "closed-parent" }),
      done("closed-parent", "work", "a1", 1),
      todo("lonely", "work", "a2"),
      todo("trashed-child", "work", "a3", { parentTaskId: "lonely", deletedAt: ts(1) }),
      todo("orphan", "work", "a4", { parentTaskId: "trashed-parent" }),
      todo("trashed-parent", "work", "a5", { deletedAt: ts(1) }),
    ],
    tags: [tag("tag1", { name: "home" }), tag("tag0", { name: "old", deletedAt: ts(1) })],
  });
}

describe("collapse-all", () => {
  it("every task with a live subtask folds, then every live group of the grouping", () => {
    const r = reader();
    const parents = ["closed-parent", "parent"];
    expect(groupKeys(r, "list")).toEqual([...parents, "inbox", "sub", "work"]);
    expect(groupKeys(r, "priority")).toEqual([...parents, "p0", "p1", "p2", "p3"]);
    expect(groupKeys(r, "tag")).toEqual([...parents, "t:tag1", "t:none"]);
  });

  it("folding puts every key last in order and keeps the others", () => {
    const r = reader();
    const keys = groupKeys(r, "list");
    const folded = foldGroups(["work", "stale", "parent"], keys, true);
    expect(folded).toEqual(["stale", ...keys]);
    expect(allGroupsCollapsed(folded, keys)).toBe(true);
    expect(allGroupsCollapsed(new Set(folded), keys)).toBe(true);
  });

  it("opening removes every key and keeps the others", () => {
    const r = reader();
    const keys = groupKeys(r, "list");
    const opened = foldGroups(["inbox", "stale", "parent", "work", "p2"], keys, false);
    expect(opened).toEqual(["stale", "p2"]);
    expect(allGroupsCollapsed(opened, keys)).toBe(false);
  });

  it("one open task means not all collapsed and nothing to fold never is", () => {
    const r = reader();
    expect(allGroupsCollapsed(["inbox", "sub", "work"], groupKeys(r, "list"))).toBe(false);
    expect(allGroupsCollapsed(["x"], [])).toBe(false);
  });

  it("the groups are the newest keys under the cap", () => {
    const many = Array.from({ length: MAX_COLLAPSED }, (_, i) => `p${i + 1}-parent`);
    const keys = [...many, "inbox", "work"];
    const raw = serializeSidebarView({
      groupBy: "list",
      collapsed: foldGroups([], keys, true),
      hideScheduled: true,
      width: 320,
      hidden: false,
    });
    const stored = parseSidebarView(raw).collapsed;
    expect(stored).toHaveLength(MAX_COLLAPSED);
    expect(stored.slice(-2)).toEqual(["inbox", "work"]);
  });

  it("areAllGroupsCollapsed matches allGroupsCollapsed across every grouping and short-circuits empty/open", () => {
    const r = reader();
    for (const groupBy of ["list", "priority", "tag"] as const) {
      const keys = groupKeys(r, groupBy);
      const all = new Set(keys);
      expect(areAllGroupsCollapsed(r, groupBy, (k) => all.has(k))).toBe(true);
      expect(areAllGroupsCollapsed(r, groupBy, () => false)).toBe(false);
      // Drop one key at a time: every missing key turns it false.
      for (const drop of keys) {
        const partial = new Set(keys.filter((k) => k !== drop));
        expect(areAllGroupsCollapsed(r, groupBy, (k) => partial.has(k))).toBe(false);
      }
    }
    const empty = fakeEngine();
    expect(areAllGroupsCollapsed(empty, "list", () => true)).toBe(false);
  });
});
