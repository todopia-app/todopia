import type { GroupBy } from "./sidebar";

// The sidebar's view state that persists on this device (M2b spec §5.6, M2c §5.2): the grouping, the
// collapsed set (list ids, task ids, the priority groups `p0`-`p3`, the tag groups `t:<tagId>`
// and `t:none`, the task editor's subtask lists `s:<taskId>`), whether tasks on the calendar are hidden, and the right panel's width and whether it
// is hidden (both apply to the whole slot: lists, backlog and trash). Pure parse / serialize; the owner
// (app, layer 7) reads `localStorage` once and writes on change, and treats blocked storage as defaults.

export interface StoredSidebarView {
  groupBy: GroupBy;
  /** Oldest first (the order the keys were collapsed in). */
  collapsed: string[];
  /** Hide the tasks that have a schedule (they are on the calendar); true unless the user chose otherwise. */
  hideScheduled: boolean;
  /** The panel's width in px, `SIDEBAR_MIN_WIDTH`-`SIDEBAR_MAX_WIDTH`. */
  width: number;
  /** The whole right panel is hidden (wide screens only: a narrow screen always shows its Lists pane). */
  hidden: boolean;
}

export const SIDEBAR_DEFAULT_WIDTH = 320;
export const SIDEBAR_MIN_WIDTH = 240;
export const SIDEBAR_MAX_WIDTH = 560;
/** The calendar keeps at least this much width beside a widened panel (the CSS and the drag handle). */
export const CALENDAR_MIN_WIDTH = 360;

/** A width in px as a whole number within `SIDEBAR_MIN_WIDTH`-`SIDEBAR_MAX_WIDTH`; not a finite number: the default. */
export function clampSidebarWidth(px: number): number {
  if (!Number.isFinite(px)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(px)));
}

export const SIDEBAR_VIEW_KEY = "tp.sidebar";

/**
 * At most this many collapsed keys are stored; the oldest are dropped. Task and tag ids are never
 * checked against the data (it may not be loaded yet), so this bound is what keeps the set small.
 */
export const MAX_COLLAPSED = 500;

const GROUPS = new Set(["p0", "p1", "p2", "p3", "goals"]);
const GROUPINGS = new Set<unknown>(["list", "priority", "tag"] satisfies GroupBy[]);

const SUBTASKS = "s:";
/** The key of the task editor's subtask list of `taskId`, folded to its heading: apart from the task's own key, its sidebar branch. */
export const subtasksKey = (taskId: string) => SUBTASKS + taskId;

/** The newest `MAX_COLLAPSED` keys. */
const capped = (keys: string[]) => (keys.length > MAX_COLLAPSED ? keys.slice(keys.length - MAX_COLLAPSED) : keys);

/** Garbage in, defaults out, field by field (`list`, nothing collapsed, scheduled tasks hidden: a value stored before the field existed has none). Unknown ids are kept. */
export function parseSidebarView(raw: string | null): StoredSidebarView {
  const view: StoredSidebarView = { groupBy: "list", collapsed: [], hideScheduled: true, width: SIDEBAR_DEFAULT_WIDTH, hidden: false };
  if (raw === null) return view;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return view;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return view;
  const o = v as Record<string, unknown>;
  if (GROUPINGS.has(o.groupBy)) view.groupBy = o.groupBy as GroupBy;
  if (typeof o.hideScheduled === "boolean") view.hideScheduled = o.hideScheduled;
  if (Array.isArray(o.collapsed)) {
    view.collapsed = capped([...new Set(o.collapsed.filter((x): x is string => typeof x === "string"))]);
  }
  if (typeof o.width === "number") view.width = clampSidebarWidth(o.width);
  if (o.hidden === true) view.hidden = true;
  return view;
}

export function serializeSidebarView(v: StoredSidebarView): string {
  return JSON.stringify({ groupBy: v.groupBy, collapsed: capped(v.collapsed), hideScheduled: v.hideScheduled, width: v.width, hidden: v.hidden });
}

/**
 * Drops ids that are not in `liveIds` (an editor's subtask list goes with its task); keeps the priority groups and the tag group keys (`t:…`).
 * List and task ids look alike, so a caller that wants collapsed tasks kept passes live list AND
 * task ids.
 */
export function pruneCollapsed(collapsed: readonly string[], liveIds: ReadonlySet<string>): string[] {
  return collapsed.filter((id) => GROUPS.has(id) || id.startsWith("t:") || liveIds.has(id.startsWith(SUBTASKS) ? id.slice(SUBTASKS.length) : id));
}
