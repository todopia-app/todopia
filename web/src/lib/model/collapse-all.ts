import type { SyncEngine } from "../sync";
import { priorityKey, tagGroupKey, type GroupBy } from "./sidebar";
import type { Priority } from "./task";

// The Lists panel's "Collapse all" / "Expand all" (owner 2026-11-25 on Android, ported from
// `apps/android/model/src/main/kotlin/com/todopia/model/sidebar/CollapseAll.kt`):
// everything that folds folds at once — every group of the grouping and every task with subtasks — or opens at once.
// Keys are those of `StoredSidebarView.collapsed`: a list's or a task's id, `p0`-`p3`, `t:<tagId>` / `t:none`.

type Reader = Pick<SyncEngine, "lists" | "tasks" | "tags">;

const PRIORITIES: readonly Priority[] = [0, 1, 2, 3];
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function eachGroup(r: Reader, groupBy: GroupBy, fn: (key: string) => boolean | void): boolean {
  if (groupBy === "priority") {
    for (const p of PRIORITIES) if (fn(priorityKey(p)) === false) return false;
    return true;
  }
  if (groupBy === "tag") {
    for (const t of r.tags.values()) if (!t.deletedAt && fn(tagGroupKey(t.id)) === false) return false;
    return fn(tagGroupKey(null)) !== false;
  }
  for (const l of r.lists.values()) if (!l.deletedAt && fn(l.id) === false) return false;
  return true;
}

function eachParent(r: Reader, fn: (id: string) => boolean | void): boolean {
  for (const c of r.tasks.values()) {
    if (c.deletedAt || !c.parentTaskId) continue;
    const p = r.tasks.get(c.parentTaskId);
    if (p && !p.deletedAt && fn(c.parentTaskId) === false) return false;
  }
  return true;
}

/**
 * The collapse keys of everything that folds under `groupBy`: each live task with a live subtask (any status), then
 * each group — every live list (nested ones and the Inbox included), the four priorities, or every live tag and
 * "No tags". The groups come last: `foldGroups` appends in this order and the stored set keeps the newest
 * `MAX_COLLAPSED`, so on an account with more parents than that the lists still fold.
 */
export function groupKeys(r: Reader, groupBy: GroupBy): string[] {
  const parents = new Set<string>();
  eachParent(r, (id) => {
    parents.add(id);
  });
  const groups: string[] = [];
  eachGroup(r, groupBy, (k) => {
    groups.push(k);
  });
  if (groupBy === "list") groups.sort(byCodeUnit);
  else if (groupBy === "tag") {
    const none = groups.pop()!;
    groups.sort(byCodeUnit);
    groups.push(none);
  }
  return [...[...parents].sort(byCodeUnit), ...groups];
}

/** Whether every one of `groups` is folded in `collapsed` (the button then opens them). */
export function allGroupsCollapsed(collapsed: ReadonlySet<string> | readonly string[], groups: readonly string[]): boolean {
  if (groups.length === 0) return false;
  const set = Array.isArray(collapsed) ? new Set(collapsed) : (collapsed as ReadonlySet<string>);
  return groups.every((k) => set.has(k));
}

/**
 * Equivalent to `allGroupsCollapsed(collapsed, groupKeys(r, groupBy))`, short-circuiting on the cheap checks first
 * (empty set, then the grouping's groups) so reactive callers do not scan or subscribe to `r.tasks` while any group
 * is still open.
 */
export function areAllGroupsCollapsed(r: Reader, groupBy: GroupBy, has: (key: string) => boolean): boolean {
  let any = false;
  const check = (k: string) => ((any = true), has(k));
  return eachGroup(r, groupBy, check) && eachParent(r, check) && any;
}

/**
 * `collapsed` with every one of `groups` folded (`fold`: moved to the end in their order, the newest keys, ahead of
 * the cap) or opened (removed); every other key kept in its place.
 */
export function foldGroups(collapsed: readonly string[], groups: readonly string[], fold: boolean): string[] {
  const set = new Set(groups);
  const others = collapsed.filter((k) => !set.has(k));
  return fold ? [...others, ...groups] : others;
}
