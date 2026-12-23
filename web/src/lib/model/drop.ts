import { epochDayOfIso } from "../core/time";
import type { SyncEngine } from "../sync";
import { readingCompare } from "./calendar";
import { occurrenceSchedule, seriesOf } from "./repeat";
import { scheduleOf, type Schedule } from "./schedule";
import { hiddenInSidebar, underNote, type Group, type Row, type TaskRow } from "./sidebar";
import { liveTagsOf } from "./tag";
import { isNote, isOpenTask, type Priority } from "./task";

// Where a dragged sidebar item would land (M2b spec §5.4, M2c §5.3), pure. The drag layer calls
// `resolveDrop` on every pointer move and once at the drop, with the rows current at that moment;
// the target it returns feeds one command (`task.move`, `task.setPriority`, `task.retag`, `list.move`).

/**
 * A member of a dragged set (multi-selection spec §7, R10): a selection item. `key` is its sidebar
 * row's key (a sidebar pick); a member whose key is no row (a hidden scheduled task, a calendar pick)
 * is rowless. `occurrence` names a calendar occurrence, which a sidebar drop reads as its series (D18).
 */
export type DragMember = { id: string; key?: string; occurrence?: string };

/**
 * `key` of a task is the dragged row's key: in Tag mode a task has a row per tag, and the source
 * row's group is the retag's `from`. Without it (or when it is no longer in the rows) the task's
 * first row is the source. `group`: the selected set the task is a member of, the task among them,
 * given when the drag starts (`widgets/drag` `lift`); the drop then acts on every member
 * (`groupItems`) and the target is resolved for all of them.
 */
export type DragItem =
  | {
      kind: "task";
      id: string;
      key?: string;
      group?: readonly DragMember[];
      /**
       * Dragged off the calendar (calendar-to-sidebar spec): a sidebar drop also removes its date
       * (`task.unscheduleTo`). Never with `group`: a set member dragged off the calendar goes alone.
       */
      offCalendar?: true;
      /**
       * Dragged off a goal page's steps (owner 2026-12-14): a sidebar drop also unlinks it from its goal
       * (`task.unlinkGoalTo`), as `offCalendar` takes the date. Never with `group`.
       */
      offGoal?: true;
    }
  /**
   * `group`: the selected lists (list multi-selection spec §4.3), the grabbed `id` among them, in tree order, given
   * when the drag starts and only when there are two or more; the drop then moves them all, topmost ones
   * (each travels with its subtree) and the target is resolved for all of them.
   */
  | { kind: "list"; id: string; group?: readonly string[] };

export type DropTarget =
  /**
   * `parentTaskId` null = the list's top level. `index` counts the new parent's live open children
   * (or the list's live open top-level tasks) without the moved one (R4) — a group: without any
   * member (R10). It may be `END_INDEX` (inside a collapsed task, whose children are not in the rows;
   * a group onto a list): callers pass it through. `before` (the task editor's subtask list, whose rows are
   * all the parent's live children, not the sidebar's): the live sibling it lands right before, `null` the
   * end; given, it decides the place and `index` is not read.
   */
  | { kind: "task-move"; listId: string; parentTaskId: string | null; index: number; before?: string | null }
  | { kind: "task-priority"; priority: Priority }
  /**
   * Tag mode: from the source row's group to the target's (`null` = "No tags"). A group's members
   * each leave their own row's group (`groupItems`), not `from`.
   */
  | { kind: "task-retag"; from: string | null; to: string | null }
  /**
   * `index` counts the new parent's live lists without the Inbox and the moved list (R3) — a group: without
   * any member. It may
   * be `END_INDEX` (= append at the end): callers pass it through, `keyForDrop` clamps it.
   */
  | { kind: "list-move"; parentId: string | null; index: number }
  | { kind: "none" };

export type DropIndicator =
  /** A line above row `beforeRow`, indented for `depth`. */
  | { kind: "line"; beforeRow: number; depth: number }
  /** The row is highlighted: the item goes inside it (a list, a task, or a group). */
  | { kind: "inside"; row: number }
  /** No target, and the reason is a rule (`canMoveList`, `canNest`): shown as "not allowed" (spec §5.4). */
  | { kind: "blocked" }
  | { kind: "none" };

export interface DropResult {
  target: DropTarget;
  indicator: DropIndicator;
}

/** The tree rules the targets are checked against (`model/list.canMoveList`, `model/task.canNest`). */
export interface DropRules {
  canMoveList(id: string, parentId: string | null): boolean;
  canNest(id: string, parentTaskId: string | null, listId: string): boolean;
  /**
   * Given only for an outside drag (the task editor's subtasks, M2c+ subtask-drag spec): the dragged
   * task's place from the store, as it may have no row (its parent collapsed, hidden as scheduled,
   * not in this grouping); undefined = not droppable (gone, done). Tag mode then retags from
   * "No tags" (adds the target tag) instead of from the source row's group.
   */
  source?(id: string): TaskPlace | undefined;
  /**
   * The task's own place is a target too (calendar-to-sidebar spec): its own row (inside it), where it
   * already is, its own group, a priority or tag it already has. Given when the drop changes what the
   * place does not show (a task dragged off the calendar loses its date there); the tree rules still apply.
   */
  samePlace?: boolean;
  /**
   * Closed subtasks have rows under their parent (the synced "hide completed subtasks" off, owner 2026-11-24): they
   * count as siblings and are targets before or after them (never inside), as `task.move` places among the rows
   * shown. A function, so a rules object spread elsewhere (the outside zone) reads the preference live.
   */
  doneSubtasks?(): boolean;
  /**
   * ⌥ makes the drop a copy (duplicate spec §6.1): the dragged tasks stay, so they count (the index counts the
   * originals), and their own place is a target (right after the own row); the tree rules still check the original.
   */
  copy?: boolean;
  /** A task's row takes nothing inside it: its halves are before and after it (a finger, which covers the row's middle: a phone's lists under its calendar). */
  beside?: boolean;
}

/** Where a task is: its list, its parent (null at the list's top level), its priority and tags. */
export interface TaskPlace {
  listId: string;
  parentTaskId: string | null;
  priority: Priority;
  tagIds: readonly string[];
  /** The sidebar hides it ("hide scheduled", `hiddenInSidebar`, or "hide notes", `underNote`): no row, and no list's `topCount` counts it. */
  hidden: boolean;
  /** A note (notes spec §5.3: no priority but "No priority"); absent on a task. */
  note?: true;
}

/**
 * `DropRules.source` over the engine: a live open task's place (a note's too, marked `note`) and its live
 * tags, else undefined; `hideScheduled` / `hideNotes` are the sidebar's "hide scheduled" / "hide notes" (whether the task is `hidden`).
 */
export function taskPlace(e: Pick<SyncEngine, "tasks" | "tags" | "tagsOf" | "childrenOf">, id: string, hideScheduled = false, hideNotes = false): TaskPlace | undefined {
  const t = e.tasks.get(id);
  if (!t || t.deletedAt || !isOpenTask(t)) return undefined;
  const tagIds = liveTagsOf(e, id).map((g) => g.id);
  const note = isNote(t);
  const priority = (note || t.priority < 0 || t.priority > 3 ? 0 : t.priority) as Priority; // as Priority mode groups it
  const place: TaskPlace = { listId: t.listId, parentTaskId: t.parentTaskId || null, priority, tagIds, hidden: (hideScheduled && hiddenInSidebar(e, t)) || (hideNotes && underNote(e, t)) };
  if (note) place.note = true;
  return place;
}

/**
 * `list-move` / `task-move` index for "inside a collapsed list / task": its children are not in
 * the rows, so their end cannot be counted here. `keyForDrop` clamps an index past the end to the end.
 */
export const END_INDEX = Number.MAX_SAFE_INTEGER;

const NONE: DropResult = { target: { kind: "none" }, indicator: { kind: "none" } };
const BLOCKED: DropResult = { target: { kind: "none" }, indicator: { kind: "blocked" } };

type ListRow = Extract<Row, { kind: "list" }>;
type GroupRow = Extract<Row, { kind: "group" }>;

export function resolveDrop(rows: readonly Row[], item: DragItem, y: number, rowHeight: number, rules: DropRules): DropResult {
  const i = Math.floor(y / rowHeight);
  if (!rows[i]) return NONE; // above the first row, below the last, NaN
  const frac = y / rowHeight - i;
  return item.kind === "task" ? dropTask(rows, item, i, frac, rules) : dropList(rows, item, i, frac, rules);
}

// List mode's task rows: a list's open section is contiguous (its list row above, a non-task row
// below), top-level rows have the list's depth and a subtask is one deeper than its parent, so the
// parent of a row is the nearest task row above with a smaller depth, inside that section.

/**
 * Sibling rows before task row `i` (same parent, same list) that `task.move`'s index counts, without the moved tasks
 * `except`: the open ones, and closed subtasks when `done` (their rows are shown, `DropRules.doneSubtasks`).
 */
function openSiblingsBefore(rows: readonly Row[], i: number, except: ReadonlySet<string>, done = false): number {
  const depth = (rows[i] as TaskRow).depth;
  const withDone = done && parentTaskOf(rows, i) !== null;
  let n = 0;
  for (let j = i - 1; j >= 0; j--) {
    const r = rows[j] as Row;
    if (r.kind !== "task" || r.depth < depth) break;
    if (r.depth === depth && (!r.done || withDone) && !except.has(r.id)) n++;
  }
  return n;
}

/** The parent task id of task row `i`, null at the list's top level. */
function parentTaskOf(rows: readonly Row[], i: number): string | null {
  const depth = (rows[i] as TaskRow).depth;
  for (let j = i - 1; j >= 0; j--) {
    const r = rows[j] as Row;
    if (r.kind !== "task") return null;
    if (r.depth < depth) return r.id;
  }
  return null;
}

/** Child rows of task row `i` that `task.move`'s index counts (open, and closed when `done`), without the moved tasks `except`. */
function openChildRows(rows: readonly Row[], i: number, except: ReadonlySet<string>, done = false): number {
  const depth = (rows[i] as TaskRow).depth;
  let n = 0;
  for (let j = i + 1; j < rows.length; j++) {
    const r = rows[j] as Row;
    if (r.kind !== "task" || r.depth <= depth) break;
    if (r.depth === depth + 1 && (!r.done || done) && !except.has(r.id)) n++;
  }
  return n;
}

/** The row after task row `i`'s visible subtree (a collapsed task is a leaf): "after it" is drawn there. */
function subtreeEnd(rows: readonly Row[], i: number): number {
  const depth = (rows[i] as TaskRow).depth;
  let j = i + 1;
  for (let r = rows[j]; r?.kind === "task" && r.depth > depth; r = rows[++j]);
  return j;
}

/** Row index of the group header above row `i` (the flat modes), -1 when none. */
function headerOf(rows: readonly Row[], i: number): number {
  let h = i;
  while (h >= 0 && (rows[h] as Row).kind !== "group") h--;
  return h;
}

/** An add row or a task draft: the end of its group's open tasks. */
type AddRow = Extract<Row, { kind: "add-task" | "task-draft" }>;
const isAddRow = (r: Row): r is AddRow => r.kind === "add-task" || r.kind === "task-draft";

function sameGroup(a: Group, b: Group): boolean {
  return a.by === "priority" ? b.by === "priority" && a.priority === b.priority : b.by === "tag" && a.tagId === b.tagId;
}

/** Whether every member of a dragged group is a note, by the notes among the rows (a member with no row counts as a task). */
function onlyNotes(rows: readonly Row[], group: readonly DragMember[]): boolean {
  const notes = new Set<string>();
  for (const r of rows) if (r.kind === "task" && r.note) notes.add(r.id);
  return group.every((m) => notes.has(m.id));
}

function dropTask(rows: readonly Row[], item: Extract<DragItem, { kind: "task" }>, i: number, frac: number, rules: DropRules): DropResult {
  const id = item.id;
  // The moved tasks (a group's members, an occurrence standing for its series), the item among them; a copy
  // counts none of them out (`counted`) and may land on its own place (`own`).
  const group = item.group !== undefined && item.group.length > 1 ? item.group : undefined;
  const moved: ReadonlySet<string> = new Set([id, ...(group ?? []).map((m) => m.id)]);
  const counted: ReadonlySet<string> = rules.copy ? new Set() : moved;
  const own = rules.samePlace || rules.copy;
  const done = rules.doneSubtasks?.() === true;
  let si = item.key === undefined ? -1 : rows.findIndex((r) => r.kind === "task" && r.key === item.key && r.id === id);
  if (si < 0) si = rows.findIndex((r) => r.kind === "task" && r.id === id);
  const src = rows[si] as TaskRow | undefined;
  // A done / lingering task is not draggable, except a closed subtask while closed subtasks have rows (`doneSubtasks`):
  // it reorders among its siblings like an open one.
  if (src?.done && !(done && parentTaskOf(rows, si) !== null)) return NONE;
  // An outside drag (`rules.source`): the task's place comes from the store, with or without a row.
  const outside = rules.source?.(id);
  if (rules.source ? !outside : !src) return NONE; // gone, done, or the row is gone meanwhile
  const r = rows[i] as Row;

  if (rows[0]?.kind === "group") {
    // Priority and Tag mode: the group under the pointer, any of its rows; no reordering.
    if (r.kind !== "group" && r.kind !== "task" && !isAddRow(r)) return NONE;
    const header = headerOf(rows, i);
    const g = rows[header] as GroupRow | undefined;
    if (!g) return NONE;
    const indicator: DropIndicator = { kind: "inside", row: header };
    // A note has no priority but "No priority" (notes spec §5.3): another priority group refuses it. A group
    // is refused when every member is a note (its set form skips notes, so the drop would do nothing); a
    // mixed group is allowed, the set form acts on its tasks.
    if (g.group.by === "priority" && g.group.priority !== 0) {
      if (group ? onlyNotes(rows, group) : outside ? outside.note : src?.note) return BLOCKED;
    }
    if (outside) {
      // Priority: unless it already has it. Tag: from "No tags", which adds the target tag (and
      // "No tags" clears them): a drop never removes a tag whose row it did not come from.
      if (g.group.by === "priority") {
        return g.group.priority === outside.priority && !own ? NONE : { target: { kind: "task-priority", priority: g.group.priority }, indicator };
      }
      const to = g.group.tagId;
      if (!own && (to === null ? outside.tagIds.length === 0 : outside.tagIds.includes(to))) return NONE; // nothing to change
      return { target: { kind: "task-retag", from: null, to }, indicator };
    }
    const from = rows[headerOf(rows, si)] as GroupRow | undefined;
    if (!from) return NONE;
    if (group) {
      // A group: none only when every member's own row is in the target already (a rowless member may
      // change). Only the target's rows are scanned: this runs on every pointer move.
      const keys = new Set(group.map((m) => m.key));
      let inTarget = 0;
      for (let j = header + 1; j < rows.length && (rows[j] as Row).kind !== "group"; j++) {
        const row = rows[j] as Row;
        if (row.kind === "task" && keys.has(row.key)) inTarget++;
      }
      if (!keys.has(undefined) && inTarget === keys.size && !rules.copy) return NONE;
    } else if (sameGroup(g.group, from.group) && !own) return NONE; // own group
    if (g.group.by === "priority") return { target: { kind: "task-priority", priority: g.group.priority }, indicator };
    if (from.group.by !== "tag") return NONE;
    return { target: { kind: "task-retag", from: from.group.tagId, to: g.group.tagId }, indicator };
  }

  // Whether the moved task is one of list `listId`'s open top-level tasks (counted in its `topCount`:
  // a task hidden as scheduled is not). A group onto a list goes to its end (`END_INDEX`): its members in a
  // collapsed list have no rows to count out.
  const topLevelIn = (listId: string) =>
    outside ? !outside.hidden && outside.listId === listId && outside.parentTaskId === null : src!.parent === listId && parentTaskOf(rows, si) === null;

  let listId: string;
  let parentTaskId: string | null;
  let index: number;
  let indicator: DropIndicator;
  if (r.kind === "list") {
    // The end of the list's open top-level tasks, notes included (also when collapsed: topCount is its own count).
    listId = r.id;
    parentTaskId = null;
    index = group ? END_INDEX : r.topCount - (!rules.copy && topLevelIn(listId) ? 1 : 0);
    indicator = { kind: "inside", row: i };
  } else if (isAddRow(r)) {
    // After the list's last open top-level task: the end, "inside" the list as its row means it.
    if (r.group.by !== "list") return NONE;
    listId = r.group.listId;
    parentTaskId = null;
    const lr = rows.find((x): x is ListRow => x.kind === "list" && x.id === listId);
    if (!lr) return NONE;
    index = group ? END_INDEX : lr.topCount - (!rules.copy && topLevelIn(listId) ? 1 : 0);
    indicator = { kind: "line", beforeRow: i, depth: r.depth };
  } else if (r.kind === "task" && (!r.done || (done && parentTaskOf(rows, i) !== null))) {
    if (r.id === id && !own) return NONE; // its own row, inside itself included
    listId = r.parent;
    if (r.id === id) {
      // Its own row as its own place (`samePlace`): where it is, the row highlighted; a copy lands right after it.
      parentTaskId = parentTaskOf(rows, i);
      index = openSiblingsBefore(rows, i, counted, done);
      indicator = rules.copy ? { kind: "line", beforeRow: subtreeEnd(rows, i), depth: r.depth } : { kind: "inside", row: i };
      if (rules.copy) index++;
    } else if (frac >= 0.25 && frac < 0.75 && !r.done && !rules.beside) {
      // Inside: the end of its open children.
      parentTaskId = r.id;
      index = r.collapsed ? END_INDEX : openChildRows(rows, i, counted, done);
      indicator = { kind: "inside", row: i };
    } else {
      const after = r.done || rules.beside ? frac >= 0.5 : frac >= 0.75; // a closed subtask takes no children: its halves
      parentTaskId = parentTaskOf(rows, i);
      // After another member's row is before it: that member is moved, so it is no neighbour to count.
      index = openSiblingsBefore(rows, i, counted, done) + (after && !counted.has(r.id) ? 1 : 0);
      indicator = { kind: "line", beforeRow: after ? subtreeEnd(rows, i) : i, depth: r.depth };
    }
  } else {
    return NONE; // done-toggle, done / lingering task, draft, new-list
  }
  if (!group && !own && src && src.parent === listId && parentTaskOf(rows, si) === parentTaskId && index === openSiblingsBefore(rows, si, moved, done)) {
    return NONE; // where it already is (a task without a row is not among the rows to compare)
  }
  // Into itself or a descendant, deeper than 10: for any member (a group's own place is the command's
  // no-op, as its members may sit apart).
  for (const m of moved) if (!rules.canNest(m, parentTaskId, listId)) return BLOCKED;
  return { target: { kind: "task-move", listId, parentTaskId, index }, indicator };
}

/** The list row whose section row `i` belongs to (a list, its task rows, its done-toggle). */
function listRowOf(rows: readonly Row[], i: number): number {
  const r = rows[i] as Row;
  if (r.kind === "list") return i;
  const id =
    r.kind === "task" ? r.parent : r.kind === "done-toggle" ? r.listId : isAddRow(r) && r.group.by === "list" ? r.group.listId : null;
  if (id === null) return -1;
  for (let j = i - 1; j >= 0; j--) {
    const c = rows[j] as Row;
    if (c.kind === "list" && c.id === id) return j;
  }
  return -1;
}

/** Row index of the parent of list row `ai` (the nearest list row above with a smaller depth), -1 at top level. */
function parentRowOf(rows: readonly Row[], ai: number, depth: number): number {
  if (depth <= 1) return -1;
  for (let j = ai - 1; j >= 0; j--) {
    const r = rows[j] as Row;
    if (r.kind === "list" && r.depth < depth) return j;
  }
  return -1;
}

/** Sibling lists (not the Inbox, none of `except`) before row `ai` under the same parent. */
function siblingsBefore(rows: readonly Row[], ai: number, depth: number, except: ReadonlySet<string>): number {
  let n = 0;
  for (let j = ai - 1; j >= 0; j--) {
    const r = rows[j] as Row;
    if (r.kind !== "list") continue;
    if (r.depth < depth) break;
    if (r.depth === depth && !r.inbox && !except.has(r.id)) n++;
  }
  return n;
}

/**
 * The row after list row `ai`'s whole section (its tasks, done rows, child lists and their
 * subtrees): the next list or draft row at its depth or above, `new-list`, or the end. "After the
 * list" lands there, so the line is drawn there.
 */
function sectionEnd(rows: readonly Row[], ai: number, depth: number): number {
  for (let j = ai + 1; j < rows.length; j++) {
    const r = rows[j] as Row;
    if ((r.kind === "list" || r.kind === "list-draft") && r.depth <= depth) return j;
    if (r.kind === "new-list") return j;
  }
  return rows.length;
}

/** Visible child lists of list row `pi`, without those of `except`. */
function visibleChildren(rows: readonly Row[], pi: number, except: ReadonlySet<string>): number {
  const depth = (rows[pi] as ListRow).depth;
  let n = 0;
  for (let j = pi + 1; j < rows.length; j++) {
    const r = rows[j] as Row;
    if (r.kind !== "list") continue;
    if (r.depth <= depth) break;
    if (r.depth === depth + 1 && !except.has(r.id)) n++;
  }
  return n;
}

/** What a list drop needs to know about the moved lists in the rows: who is inside a member, who moves on its own. */
interface MovedLists {
  /** The moved lists and every list row inside one: a drop into any of them would put a member inside itself. */
  under: Set<string>;
  /**
   * The moved lists with a row that are in no other moved list's subtree: the ones that move on their own, in row
   * order. `before`: the non-member sibling lists (no Inbox) above it under its parent, as `siblingsBefore` counts.
   */
  topmost: { id: string; parent: string | null; before: number }[];
  /** Members with no row (a collapsed-away list): not counted in an index, checked by the rules all the same. */
  rowless: string[];
}

/** One pass over the rows; a list row's parent is the nearest list row above it with a smaller depth. */
function movedLists(rows: readonly Row[], members: ReadonlySet<string>): MovedLists {
  const ids: string[] = []; // by depth: the id of the latest list row at that depth
  const covered: boolean[] = []; // by depth: whether that row is a member or inside one
  const siblings: number[] = []; // by depth: the non-member lists seen so far under the latest row one level up
  const under = new Set<string>();
  const topmost: MovedLists["topmost"] = [];
  const rowed = new Set<string>();
  for (const r of rows) {
    if (r.kind !== "list") continue;
    const d = r.depth;
    const member = members.has(r.id);
    const inside = d > 1 && covered[d - 1] === true;
    ids[d] = r.id;
    covered[d] = member || inside;
    if (covered[d]) under.add(r.id);
    const before = siblings[d] ?? 0;
    siblings[d + 1] = 0; // its children count from none
    if (!member) {
      if (!r.inbox) siblings[d] = before + 1;
      continue;
    }
    rowed.add(r.id);
    if (!inside) topmost.push({ id: r.id, parent: d > 1 ? (ids[d - 1] ?? null) : null, before });
  }
  return { under, topmost, rowless: [...members].filter((m) => !rowed.has(m)) };
}

function dropList(rows: readonly Row[], item: Extract<DragItem, { kind: "list" }>, i: number, frac: number, rules: DropRules): DropResult {
  const id = item.id;
  const group = item.group !== undefined && item.group.length > 1 ? item.group : undefined;
  const members: ReadonlySet<string> = new Set(group ?? [id]);
  const si = rows.findIndex((r) => r.kind === "list" && r.id === id);
  const src = rows[si] as ListRow | undefined;
  if (!src || src.inbox) return NONE;

  const ai = listRowOf(rows, i);
  if (ai < 0) return NONE;
  const anchor = rows[ai] as ListRow;
  const onRow = rows[i] as Row;
  const place: "before" | "after" | "inside" =
    onRow.kind !== "list" || (frac >= 0.25 && frac < 0.75) ? "inside" : frac < 0.25 ? "before" : "after";

  let parentId: string | null;
  let index: number;
  let indicator: DropIndicator;
  if (place === "inside") {
    if (!group && anchor.id === id) return NONE;
    parentId = anchor.id;
    index = anchor.collapsed ? END_INDEX : visibleChildren(rows, ai, members);
    indicator = { kind: "inside", row: ai };
  } else {
    if (!group && anchor.id === id) return NONE; // before or after itself
    if (anchor.inbox && place === "before") return NONE; // the Inbox stays first
    const pi = parentRowOf(rows, ai, anchor.depth);
    parentId = pi < 0 ? null : (rows[pi] as ListRow).id;
    // The Inbox is no sibling to count, nor is a member: after a member is before it (as `dropTask`).
    index = siblingsBefore(rows, ai, anchor.depth, members) + (place === "after" && !anchor.inbox && !members.has(anchor.id) ? 1 : 0);
    indicator = { kind: "line", beforeRow: place === "after" ? sectionEnd(rows, ai, anchor.depth) : ai, depth: anchor.depth };
  }

  const moved = movedLists(rows, members);
  if (parentId !== null && moved.under.has(parentId)) return BLOCKED; // a member would go inside itself
  // Where they already sit: every moved list is a row under the target parent, and none has a non-member
  // between it and the slot `index` (a member without a row may sit anywhere, so it is no proof).
  if (moved.rowless.length === 0 && moved.topmost.every((m) => m.parent === parentId && m.before === index)) {
    return NONE;
  }
  // The rules refuse the topmost members; a member inside another is checked with it.
  for (const m of moved.topmost) if (!rules.canMoveList(m.id, parentId)) return BLOCKED; // the only "not allowed": the rules refuse (spec §5.4)
  for (const m of moved.rowless) if (!rules.canMoveList(m, parentId)) return BLOCKED;
  return { target: { kind: "list-move", parentId, index }, indicator };
}

/**
 * The rows a drag lifts out of the sidebar (ADR 0021's make-room, reused there; their hole moves to the
 * drop): the dragged row (the row with the item's key in Tag mode) and its visible subtree — a task's expanded subtasks, a list's
 * tasks, rows and sublists up to its next sibling or ancestor. `undefined` when the row is not shown.
 */
export function liftedRows(rows: readonly Row[], item: DragItem): { start: number; count: number } | undefined {
  const start = rows.findIndex((r) =>
    item.kind === "list" ? r.kind === "list" && r.id === item.id : r.kind === "task" && (item.key !== undefined ? r.key === item.key : r.id === item.id),
  );
  if (start < 0) return undefined;
  const row = rows[start]!;
  if (row.kind === "task") return { start, count: subtreeEnd(rows, start) - start };
  const depth = (row as ListRow).depth;
  let end = start + 1;
  for (let r = rows[end]; r !== undefined; r = rows[++end]) {
    if (r.kind === "new-list" || r.kind === "group") break;
    if ((r.kind === "list" || r.kind === "list-draft") && r.depth <= depth) break;
  }
  return { start, count: end - start };
}

/**
 * A group drop's items (multi-selection spec §7): the members with a row (`DragMember.key`) in row
 * order, then the rowless ones in the calendar's reading order of their schedules on `zone`'s wall
 * clock (an occurrence's own date; unscheduled last), a stable sort; one item per task — an occurrence
 * stands for its series (D18), the first in that order wins. `from` is the tag group of the member's
 * own row (Tag mode's retag), `null` for a rowless member, a "No tags" row and every other grouping.
 */
export function groupItems(
  rows: readonly Row[],
  members: readonly DragMember[],
  e: Pick<SyncEngine, "tasks">,
  zone: string,
): { id: string; from: string | null }[] {
  const taskRows = new Map<string, number>();
  rows.forEach((r, i) => r.kind === "task" && taskRows.set(r.key, i));
  const shown: { m: DragMember; at: number }[] = [];
  const rowless: { m: DragMember; s: Schedule }[] = [];
  for (const m of members) {
    const at = m.key === undefined ? undefined : taskRows.get(m.key);
    if (at !== undefined && (rows[at] as TaskRow).id === m.id) shown.push({ m, at });
    else rowless.push({ m, s: memberSchedule(e, m) });
  }
  shown.sort((a, b) => a.at - b.at);
  rowless.sort((a, b) => readingCompare(a.s, b.s, zone));
  const seen = new Set<string>();
  const out: { id: string; from: string | null }[] = [];
  const push = (id: string, from: string | null) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, from });
  };
  for (const { m, at } of shown) {
    const h = rows[headerOf(rows, at)] as GroupRow | undefined;
    push(m.id, h?.group.by === "tag" ? h.group.tagId : null);
  }
  for (const { m } of rowless) push(m.id, null);
  return out;
}

/** A member's schedule: its occurrence's, else its task's (a malformed occurrence too); none for a task that is gone. */
function memberSchedule(e: Pick<SyncEngine, "tasks">, m: DragMember): Schedule {
  const t = e.tasks.get(m.id);
  if (t === undefined) return { kind: "none" };
  const series = m.occurrence === undefined ? undefined : seriesOf(t);
  const day = m.occurrence === undefined ? undefined : epochDayOfIso(m.occurrence);
  return series === undefined || day === undefined ? scheduleOf(t) : occurrenceSchedule(series, day);
}
