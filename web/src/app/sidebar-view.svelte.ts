import { SvelteSet } from "svelte/reactivity";
import type { SidebarView } from "../lib/commands";
import type { GroupBy } from "../lib/model/sidebar";
import { foldGroups } from "../lib/model/collapse-all";
import {
  MAX_COLLAPSED,
  clampSidebarWidth,
  SIDEBAR_VIEW_KEY,
  parseSidebarView,
  pruneCollapsed,
  serializeSidebarView,
} from "../lib/model/sidebar-view";
import type { Priority } from "../lib/model/task";

// The sidebar's per-device view state (M2b spec §5.6), owned by `app` and handed to commands as
// `ctx.view` and to the sidebar as props. `groupBy`, `hideScheduled` and `collapsed` persist in `localStorage`
// (read once at start, written on change; blocked storage means defaults and nothing persisted), as
// do the right panel's `width` and `hidden` (M5 polish: it holds the lists, the backlog and the
// trash); `doneOpen` and the target never do.

export interface AppSidebarView extends SidebarView {
  /**
   * Collapse keys: list ids, task ids, priority groups `p0`-`p3`, tag groups `t:<tagId>` / `t:none`,
   * the editor's subtask lists `s:<taskId>`;
   * oldest first, at most `MAX_COLLAPSED` (500).
   */
  readonly collapsed: SvelteSet<string>;
  /** Lists whose done tasks are shown (List mode); empty at every page load. */
  readonly doneOpen: SvelteSet<string>;
  /**
   * Where new tasks go: the list of the row last focused or clicked (`undefined` = the Inbox), in
   * Priority mode the last-focused group's priority, in Tag mode the last-focused tag group (`null`
   * = "No tags"). Omitting `priority` or `tagId` keeps the current one.
   */
  setTarget(listId: string | undefined, priority?: Priority, tagId?: string | null): void;
  /**
   * Drops ids that are not live from `collapsed` (`liveIds`: the live lists AND tasks) and
   * `doneOpen` (list ids); keeps `p0`-`p3` and the tag group keys.
   */
  prune(liveIds: ReadonlySet<string>): void;
}

/** `localStorage` if this context allows touching it (the accessor itself can throw). */
function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** `storage` undefined = this device's `localStorage`; `null` = none (nothing persists). */
export function createSidebarView(storage?: Storage | null): AppSidebarView {
  const store = storage === undefined ? defaultStorage() : storage;
  let raw: string | null = null;
  try {
    raw = store?.getItem(SIDEBAR_VIEW_KEY) ?? null;
  } catch {
    // Blocked storage: defaults.
  }
  const initial = parseSidebarView(raw);

  let groupBy = $state<GroupBy>(initial.groupBy);
  let hideScheduled = $state(initial.hideScheduled);
  let targetListId = $state<string | undefined>(undefined);
  let targetPriority = $state<Priority>(0);
  let targetTagId = $state<string | null>(null);
  let width = $state(initial.width);
  let hidden = $state(initial.hidden);
  const collapsed = new SvelteSet<string>(initial.collapsed);
  const doneOpen = new SvelteSet<string>();

  function save() {
    try {
      store?.setItem(SIDEBAR_VIEW_KEY, serializeSidebarView({ groupBy, collapsed: [...collapsed], hideScheduled, width, hidden }));
    } catch {
      // Quota or blocked: the view still works for this page load.
    }
  }

  return {
    get groupBy() {
      return groupBy;
    },
    setGroupBy(g) {
      if (g === groupBy) return;
      groupBy = g;
      save();
    },
    get hideScheduled() {
      return hideScheduled;
    },
    setHideScheduled(hide) {
      if (hide === hideScheduled) return;
      hideScheduled = hide;
      save();
    },
    collapsed,
    doneOpen,
    isCollapsed: (key) => collapsed.size > 0 && collapsed.has(key),
    isDoneOpen: (listId) => doneOpen.has(listId),
    toggleCollapsed(key) {
      if (!collapsed.delete(key)) {
        collapsed.add(key);
        // The oldest keys go (a set iterates in insertion order): task ids are never pruned before
        // the data is there, so this bound keeps the set small.
        for (const old of collapsed) {
          if (collapsed.size <= MAX_COLLAPSED) break;
          collapsed.delete(old);
        }
      }
      save();
    },
    foldCollapsed(keys, fold) {
      const prev = [...collapsed];
      const next = foldGroups(prev, keys, fold).slice(-MAX_COLLAPSED);
      if (next.length === prev.length && next.every((k, i) => prev[i] === k)) return;
      collapsed.clear();
      for (const k of next) collapsed.add(k);
      save();
    },
    expand(key) {
      if (collapsed.delete(key)) save();
    },
    toggleDone(listId) {
      if (!doneOpen.delete(listId)) doneOpen.add(listId);
    },
    get width() {
      return width;
    },
    setWidth(px) {
      if (!Number.isFinite(px)) return;
      const next = clampSidebarWidth(px);
      if (next === width) return;
      width = next;
      save();
    },
    get hidden() {
      return hidden;
    },
    setHidden(h) {
      if (h === hidden) return;
      hidden = h;
      save();
    },
    get targetListId() {
      return targetListId;
    },
    get targetPriority() {
      return targetPriority;
    },
    get targetTagId() {
      return targetTagId;
    },
    setTarget(listId, priority, tagId) {
      targetListId = listId;
      if (priority !== undefined) targetPriority = priority;
      if (tagId !== undefined) targetTagId = tagId;
    },
    prune(liveIds) {
      const kept = pruneCollapsed([...collapsed], liveIds);
      if (kept.length !== collapsed.size) {
        collapsed.clear();
        for (const id of kept) collapsed.add(id);
        save();
      }
      for (const id of doneOpen) if (!liveIds.has(id)) doneOpen.delete(id);
    },
  };
}
