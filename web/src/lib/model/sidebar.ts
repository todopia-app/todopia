import { ListKind, ScheduleKind, TaskStatus, type List, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { SyncEngine } from "../sync";
import { hueOf, listDepth, liveLists, type Hue } from "./list";
import { liveTags } from "./tag";
import { isClosed, isOpenTask, type Priority } from "./task";
import { DONE_WINDOW_DAYS, compareCompletion, completedMs, inboxId } from "./tasks";

// The sidebar's flat row array (M2b spec §4.1). Drop maths, windowed rendering and keyboard
// navigation all work on this one array. It is built from per-section pure functions
// (`listSection`, `priorityBuckets`) that read one list's tasks, plus an assembly that walks the
// tree and applies the view state (collapsed, done open, draft), so that `createSidebarRows`
// (sidebar.svelte.ts) can cache each section in its own `$derived`; `sidebarRows` is the same
// assembly without the cache (tests, the reference, a cold build). Engine reads include trashed rows, so every read filters `deletedAt`.
// M2c §5.2 adds the subtask tree (List mode) and Tag mode. M5a §4.1 adds the backlog mode
// (`SidebarRowsOptions.mode`): the same sections over other facts (`listFacts`), assembled with only
// the groups that hold rows.

export type GroupBy = "list" | "priority" | "tag";

/** Collapse key of a priority group. */
export const priorityKey = (p: Priority) => `p${p}` as const;

/** Collapse key of a Tag-mode group: `t:<tagId>`, or `t:none` for "No tags". */
export const tagGroupKey = (tagId: string | null) => (tagId === null ? "t:none" : `t:${tagId}`);

/** What a group row stands for: a priority (Priority mode) or a tag, `null` = "No tags" (Tag mode). */
export type Group = { by: "priority"; priority: Priority } | { by: "tag"; tagId: string | null };

/**
 * What an "+ Add task" row and a task draft stand for: a list (List mode), a priority group or a
 * tag group, `null` = "No tags" (the `Group` forms plus the list form).
 */
export type AddTarget = { by: "list"; listId: string } | { by: "priority"; priority: Priority } | { by: "tag"; tagId: string | null };

/** The collapse key of the group an `AddTarget` belongs to: the list id, `p<n>` or `t:<tagId>` / `t:none`. */
export function addTargetKey(t: AddTarget): string {
  return t.by === "list" ? t.listId : t.by === "priority" ? priorityKey(t.priority) : tagGroupKey(t.tagId);
}

/** Whether two `AddTarget`s name the same group. */
export function sameAddTarget(a: AddTarget, b: AddTarget): boolean {
  return a.by === b.by && addTargetKey(a) === addTargetKey(b);
}

export type Row =
  /** `openCount`: its to-dos (the badge, notes spec §5.2: tasks only); `topCount`: its open top-level rows, notes included (what a drop index counts, `ListSection`). */
  | { kind: "list"; key: string; id: string; depth: number; inbox: boolean; collapsed: boolean; openCount: number; topCount: number; hue: Hue }
  | { kind: "group"; key: string; group: Group; collapsed: boolean; openCount: number }
  | TaskRow
  | { kind: "done-toggle"; key: string; listId: string; depth: number; count: number; open: boolean }
  | { kind: "list-draft"; key: string; parentId: string | null; depth: number }
  /**
   * "+ Add task" at the end of an expanded group's open tasks, key `a:<group key>`; `depth` is the
   * group's task rows' depth; `empty`: the group has no open task.
   */
  | { kind: "add-task"; key: string; group: AddTarget; depth: number; empty: boolean }
  /**
   * The inline new-task input; it replaces its group's add row. Key `n:<group key>` (`d:` is the done toggle's).
   * A list's top draft (UX polish 4, the list row's "+") sits right after the list row instead, key `o:<listId>`,
   * and the add row stays.
   */
  | { kind: "task-draft"; key: string; group: AddTarget; depth: number }
  /**
   * The inline new-subtask input (add-subtask spec 2026-11-20), key `s:<parentId>`: after the parent's
   * last shown descendant, List mode only (the flat modes show subtasks flat; the sidebar opens the editor
   * there); `depth` is the parent's + 1.
   */
  | { kind: "subtask-draft"; key: string; parentId: string; depth: number }
  | { kind: "new-list"; key: "new-list" };

/**
 * A task row. `parent` is the row's section: the list id (List mode, subtasks too), `p<n>`
 * (Priority mode) or the tag group key `t:<tagId>` / `t:none` (Tag mode). `depth` is the list's
 * depth plus the subtask level (List mode), 1 in the flat modes. `hasChildren`: the task has
 * children shown under it (open, or lingering), whether or not it is `collapsed` (List mode only;
 * false in the flat modes). Keys: `t:<id>` (List and Priority mode), `<tag group key>:<id>` (Tag
 * mode, where a task with two tags has two rows). `note`: the task is a note (notes spec §5.2: a row,
 * never done, in no count; absent on a task's row). `done` means closed (Won't do 2026-11-22): done or
 * won't do, out of the open rows and counts, in "Completed"; `wontDo` marks a won't-do row (with `done`),
 * absent otherwise.
 */
export type TaskRow = {
  kind: "task";
  key: string;
  id: string;
  depth: number;
  parent: string;
  done: boolean;
  lingering: boolean;
  hasChildren: boolean;
  collapsed: boolean;
  note?: true;
  wontDo?: true;
};

/** The sidebar's panel: the lists, or the backlog (M5a spec §4.1: the same tree over the backlog tasks). */
export type SidebarMode = "lists" | "backlog";

export interface SidebarRowsOptions {
  groupBy: GroupBy;
  /**
   * The tasks the rows show (absent = `"lists"`). `"backlog"`: the backlog tasks and their open
   * subtasks (`listFacts`), only the groups that hold rows or the open task draft, with no
   * "Completed", list draft or "New list" (A10, A11).
   */
  mode?: SidebarMode;
  /**
   * Collapse keys: list ids and task ids (List mode), priority groups `p0`-`p3` (Priority mode),
   * tag groups `t:<tagId>` / `t:none` (Tag mode). Keys of other modes are ignored.
   */
  collapsed: ReadonlySet<string>;
  /** Lists whose done tasks are shown (List mode). */
  doneOpen: ReadonlySet<string>;
  /** Tasks completed in this tab moments ago: they keep their place among the open ones. */
  lingering: ReadonlySet<string>;
  /**
   * Hide the open tasks that are on the calendar (any schedule), absent = shown (the app's default
   * is hidden, `sidebar-view`). A scheduled task stays when an open, unscheduled descendant (or a
   * lingering one) needs its place in the tree. Lists mode only: the backlog has no dates, and the
   * "Completed" rows are history. Counts follow what is listed.
   */
  hideScheduled?: boolean;
  /**
   * Hide every list's "Completed" block (List mode's done toggle and its done rows), absent = shown:
   * the synced `hide_completed` preference. A lingering task keeps its place as always; Priority and
   * Tag modes have no "Completed" block.
   */
  hideCompleted?: boolean;
  /**
   * Hide every note with its subtree (notes 2026-11-21), absent = shown: the synced `hide_notes`
   * preference, in every mode and both panels (`withoutNotes`). Search still finds them.
   */
  hideNotes?: boolean;
  /**
   * Hide the closed subtasks under an open parent (owner 2026-11-24), absent = shown: the synced
   * `hide_completed_subtasks` preference. Shown, a parent's progress reads in its subtree.
   */
  hideCompletedSubtasks?: boolean;
  /**
   * An inline input: "new list" at the position the list will take, "new task" in a group (replacing its
   * add row), or "new subtask" under a task (List mode, after its subtasks; none when the task has no row).
   */
  draft?: { list: { parentId: string | null } } | { task: AddTarget; top?: true } | { subtask: string };
}

/** The clock `createSidebarRows` / `sidebarRows` read when a list's section is built (default `Date.now`). */
export interface SidebarClock {
  now?: () => number;
}

/** Tasks completed before this instant (ms) are out of List mode's "Completed" (A28). */
export const doneSince = (nowMs: number) => nowMs - DONE_WINDOW_DAYS * 86_400_000;

/** What the assembly reads: the list tree and the tags (sections come from a `SectionSource`). */
type Tree = Pick<SyncEngine, "lists" | "listsIn" | "tasksIn" | "tags">;

const PRIORITIES: readonly Priority[] = [3, 2, 1, 0];

/**
 * What the rows need of one task. `listFacts` reads the fields every mode needs (the tree, the
 * status); the sections work on facts, so the reactive layer can keep that expensive read (hundreds
 * of dependencies per list) apart from the cheap, lingering-dependent step: a change of the lingering
 * ids then never has to re-check those dependencies. A field only one mode needs is read through
 * `task` by that mode's section (`priority` by `priorityBuckets`, `completedAt` of done top-level
 * tasks by `listSection`), so the other modes neither read nor track it (measured: one field read
 * per task costs ~2-3 ms of a first reactive build with 10 000 tasks).
 */
export interface TaskFact {
  id: string;
  /** `parentTaskId`, null for a top-level task. */
  parent: string | null;
  /**
   * A note (notes spec §5.2) has a row like a to-do, is never done and is in no count. Done and won't do
   * are the closed facts (Won't do 2026-11-22): alike everywhere but the row's `wontDo`.
   */
  status: TaskStatus.TODO | TaskStatus.DONE | TaskStatus.WONT_DO | TaskStatus.NOTE;
  /** The task, for the fields only one mode reads. */
  task: Task;
}

/**
 * The list's facts in the order the engine keeps the tasks (sort key, then id). Reads the list's
 * index only (never `childrenOf`): the tree is built from these.
 *
 * `"lists"`: its live to-do, note and closed (done, won't do) tasks, subtasks included (a backlog task is no fact, so its
 * whole subtree stays out of the tree, F1).
 *
 * `"backlog"` (M5a spec §4.1, A9, A10): a task is in view when it is backlog, or to-do or a note with
 * its parent in view (A9's tolerated state; a note follows its parent, notes spec §5.4); each in-view
 * task is an open (`TODO`) fact, a note a `NOTE` one, a root when its parent is not in view (a subtask
 * moved alone; never a note, which is in view only under its parent). Closed tasks (done, won't do) are facts too, so a task closed
 * in this tab can linger in place: under their parent when it is in view or closed itself (a
 * completed backlog subtree lingers as one tree), else a root. A parent is looked up in this list
 * only (a subtask's list is its parent's, M2c); a memo of "in view" with a cycle guard keeps it one
 * pass over the list's index.
 */
export function listFacts(e: Pick<SyncEngine, "tasksIn">, listId: string, mode: SidebarMode = "lists"): TaskFact[] {
  if (mode === "backlog") return backlogFacts(e.tasksIn(listId));
  const facts: TaskFact[] = [];
  for (const t of e.tasksIn(listId)) {
    if (t.deletedAt) continue;
    const status = t.status;
    if (status !== TaskStatus.TODO && status !== TaskStatus.DONE && status !== TaskStatus.WONT_DO && status !== TaskStatus.NOTE) continue;
    facts.push({ id: t.id, parent: t.parentTaskId || null, status, task: t });
  }
  return facts;
}

/** On the calendar: an all-day or a timed schedule (`scheduleKind` only: a move within the calendar changes nothing here). */
const isScheduled = (t: Task) => t.scheduleKind === ScheduleKind.ALL_DAY || t.scheduleKind === ScheduleKind.TIMED;

const NO_IDS: ReadonlySet<string> = new Set();

/**
 * The ids of the list's tasks that are on the calendar, for "hide scheduled", from the engine's
 * `scheduled` index (`scheduledIn`): O(scheduled tasks), tracked through the index's own signal, so
 * no task's `scheduleKind` is read per task (a read per task in `listFacts`, or a scan of
 * `tasksIn`, broke the 10 000-task `x` budget). Kept apart from `listFacts`, so a schedule change
 * never re-derives the facts nor a completion this set. Trashed and done tasks are in it (the
 * sections only ask about their facts); the empty set is the shared `NO_IDS`.
 */
export function scheduledIds(e: Pick<SyncEngine, "scheduledIn">, listId: string): ReadonlySet<string> {
  const tasks = e.scheduledIn(listId);
  return tasks.length === 0 ? NO_IDS : new Set(tasks.map((t) => t.id));
}

/**
 * Whether the lists panel hides a live task while "hide scheduled" is on: the one-task form of
 * `hiddenIds`, read from the engine (no lingering: a linger is a few frames). For the commands that
 * place a task among the siblings the sidebar shows (`task.move`'s index, Move up / down, Make
 * subtask). A note is never hidden, and a note child keeps a scheduled parent only through an open
 * to-do descendant it keeps (notes spec §5.4), as `hiddenIds` decides. The walk is capped at the
 * deepest tree (10 levels) plus one, so a transient cycle in the parent links ends.
 */
export function hiddenInSidebar(e: Pick<SyncEngine, "childrenOf">, t: Task, level = 0): boolean {
  if (!isScheduled(t) || level > 11) return false;
  return !keptBelow(e, t.id, level);
}

/** Whether a live child of `id` keeps it in the sidebar: a shown to-do child, or a note child that a kept descendant keeps (`hiddenInSidebar`). */
function keptBelow(e: Pick<SyncEngine, "childrenOf">, id: string, level: number): boolean {
  if (level > 11) return true; // the cap: an unknown tree is shown
  for (const c of e.childrenOf(id)) {
    if (c.deletedAt) continue;
    const status = c.status;
    if (status === TaskStatus.TODO ? !hiddenInSidebar(e, c, level + 1) : status === TaskStatus.NOTE && keptBelow(e, c.id, level + 1)) return true;
  }
  return false;
}

/**
 * The open tasks the sidebar lists, as a filter over siblings: with a row (`isOpenTask`: to do or a note), and not hidden by "hide scheduled"
 * (`hide`, `hiddenInSidebar`), so an index or a step counts rows the user sees and never lands on a hidden
 * task. `except` stays in (the task a command acts on, shown or not).
 */
export function shownOpen(e: Pick<SyncEngine, "childrenOf" | "tasks">, hide: boolean, except?: string, hideNotes = false): (t: Task) => boolean {
  return (t) => isOpenTask(t) && (t.id === except || ((!hide || !hiddenInSidebar(e, t)) && !(hideNotes && underNote(e, t))));
}

/**
 * The siblings a `task-move` index (and Move up / down) counts under `parentId` (`null`: the list's top level), as a
 * filter: the shown open ones (`shownOpen`), and, under a parent while the sidebar shows closed subtasks (the synced
 * "hide completed subtasks" off, owner 2026-11-24), the closed subtasks it shows (not hidden by "hide scheduled" or
 * "hide notes"), so an index is a place among the rows the user sees. `task.move` and the duplicate step share it.
 */
export function placeable(
  e: Pick<SyncEngine, "childrenOf" | "tasks">,
  o: { hideScheduled: boolean; hideNotes: boolean; hideCompletedSubtasks: boolean },
  parentId: string | null,
  except?: string,
): (t: Task) => boolean {
  const open = shownOpen(e, o.hideScheduled, except, o.hideNotes);
  if (parentId === null || o.hideCompletedSubtasks) return open;
  return (t) => open(t) || (isClosed(t) && (!o.hideScheduled || !hiddenInSidebar(e, t)) && !(o.hideNotes && underNote(e, t)));
}

/**
 * Whether "hide notes" (notes 2026-11-21) hides a task: it is a note or under one. The walk up is capped
 * at the deepest tree plus one, so a transient cycle in the parent links ends.
 */
export function underNote(e: Pick<SyncEngine, "tasks">, t: Task | undefined): boolean {
  for (let level = 0; t !== undefined && level <= 11; level++) {
    if (t.status === TaskStatus.NOTE) return true;
    t = t.parentTaskId ? e.tasks.get(t.parentTaskId) : undefined;
  }
  return false;
}

/** The facts without the notes and everything under them ("hide notes", notes 2026-11-21, `underNote`). */
export const withoutNotes = (e: Pick<SyncEngine, "tasks">, facts: readonly TaskFact[]): readonly TaskFact[] => facts.filter((f) => !underNote(e, f.task));

/** Children by parent id, in fact order; undefined when the list has no subtask. */
function childrenOf(facts: readonly TaskFact[]): Map<string, TaskFact[]> | undefined {
  let children: Map<string, TaskFact[]> | undefined;
  for (const f of facts) {
    if (f.parent === null) continue;
    children ??= new Map();
    const kids = children.get(f.parent);
    if (kids) kids.push(f);
    else children.set(f.parent, [f]);
  }
  return children;
}

/**
 * The shown tasks the "hide scheduled" filter hides: scheduled ones with no kept shown child.
 * "Shown" is what the sections show (to do, or closed and lingering: a lingering task counts as the
 * open task it was, so completing the last unscheduled subtask keeps its scheduled parent for the
 * length of the linger); the walk goes from the top-level tasks down like the sections do, and a
 * kept descendant keeps every ancestor (the tree stays whole), so a scheduled task whose whole
 * open subtree is scheduled is hidden with it. A note (notes spec §5.4) is never hidden: shown where
 * its parent is, a top-level one always; it keeps its parent only through a kept descendant of its own
 * (a note child alone does not keep a scheduled parent). `scheduled` is `scheduledIds` (empty = no filter).
 * One pass; nothing is built when `scheduled` is empty. Every mode asks the same, so a task is
 * hidden or shown alike in all three groupings.
 */
export function hiddenIds(
  facts: readonly TaskFact[],
  lingering: ReadonlySet<string>,
  scheduled: ReadonlySet<string>,
  children: Map<string, TaskFact[]> | undefined = undefined,
): ReadonlySet<string> {
  if (scheduled.size === 0) return NO_IDS;
  children ??= childrenOf(facts);
  const hidden = new Set<string>();
  // Whether the task, shown, stays in the sidebar. Every shown child is visited (no short-circuit).
  const keep = (f: TaskFact): boolean => {
    const status = f.status;
    if ((status === TaskStatus.DONE || status === TaskStatus.WONT_DO) && !lingering.has(f.id)) return false;
    const note = status === TaskStatus.NOTE;
    // A lingering task keeps its place though dated: a completion moves it to today (owner 2026-12-11).
    let kept = !note && (!scheduled.has(f.id) || lingering.has(f.id));
    const kids = children?.get(f.id);
    if (kids) for (const k of kids) if (keep(k)) kept = true;
    if (!kept && !note) hidden.add(f.id);
    return kept;
  };
  for (const f of facts) if (f.parent === null) keep(f);
  return hidden;
}

const EMPTY_FACTS: TaskFact[] = [];

function backlogFacts(all: readonly Task[]): TaskFact[] {
  // One read of each field per task (in a component every read is a signal), then plain arrays.
  const tasks: Task[] = [];
  const ids: string[] = [];
  const statuses: TaskStatus[] = [];
  const parents: string[] = [];
  let nested = false;
  let hasBacklog = false;
  let hasDone = false;
  for (const t of all) {
    if (t.deletedAt) continue;
    const status = t.status;
    const parent = t.parentTaskId;
    if (status === TaskStatus.BACKLOG) hasBacklog = true;
    else if (status === TaskStatus.DONE || status === TaskStatus.WONT_DO) hasDone = true;
    tasks.push(t);
    ids.push(t.id);
    statuses.push(status);
    parents.push(parent);
    if (parent) nested = true;
  }
  if (!hasBacklog && !hasDone) return EMPTY_FACTS;
  const n = tasks.length;
  // The index of a task's live parent in this list, -1 when it has none here (skipped for flat lists).
  let parentAt: Int32Array | undefined;
  let view: Uint8Array | undefined;
  if (nested) {
    parentAt = new Int32Array(n).fill(-1);
    const at = new Map<string, number>();
    for (let k = 0; k < n; k++) at.set(ids[k] as string, k);
    for (let k = 0; k < n; k++) {
      const p = parents[k];
      if (p) parentAt[k] = at.get(p) ?? -1;
    }
    if (hasBacklog) view = new Uint8Array(n);
  }
  // "In view", memoized: 0 unknown, 1 in, 2 out (also while being decided: a transient cycle in the
  // parent links ends there).
  const isIn = (k: number): boolean => {
    if (!hasBacklog) return false;
    if (!view) return statuses[k] === TaskStatus.BACKLOG;
    if (view[k] === 0) {
      view[k] = 2;
      const status = statuses[k];
      const p = parentAt![k] as number;
      if (status === TaskStatus.BACKLOG || ((status === TaskStatus.TODO || status === TaskStatus.NOTE) && p >= 0 && isIn(p))) view[k] = 1;
    }
    return view[k] === 1;
  };
  const facts: TaskFact[] = [];
  for (let k = 0; k < n; k++) {
    const p = parentAt ? (parentAt[k] as number) : -1;
    const status = statuses[k];
    if (status === TaskStatus.DONE || status === TaskStatus.WONT_DO) {
      const up = p >= 0 ? statuses[p] : undefined;
      const under = p >= 0 && (up === TaskStatus.DONE || up === TaskStatus.WONT_DO || isIn(p));
      facts.push({ id: ids[k] as string, parent: under ? (ids[p] as string) : null, status, task: tasks[k] as Task });
    } else if (isIn(k)) {
      const open = status === TaskStatus.NOTE ? TaskStatus.NOTE : TaskStatus.TODO;
      facts.push({ id: ids[k] as string, parent: p >= 0 && isIn(p) ? (ids[p] as string) : null, status: open, task: tasks[k] as Task });
    }
  }
  return facts;
}

/** A task's priority as a group index: 0..3, anything else counts as 0. */
function priorityOf(t: Task): Priority {
  const p = t.priority;
  return (p >= 0 && p <= 3 ? p : 0) as Priority;
}

/**
 * A list's rows in List mode before the view state is applied: its row's data, the task rows of
 * its open section and the rows of "Completed".
 */
export interface ListSection {
  id: string;
  depth: number;
  inbox: boolean;
  hue: Hue;
  /** To-do top-level tasks (lingering ones, notes and subtasks are not counted): the list's badge. */
  openCount: number;
  /**
   * The open top-level rows, to-dos and notes (lingering ones not counted): the list's live open top-level
   * tasks the sidebar shows, which a drop's index counts (`task-move`, `isOpenTask`).
   */
  topCount: number;
  /**
   * The open and lingering task rows as a tree: each top-level task, then its shown children
   * depth-first, each one level deeper (`collapsed` is false here; the assembly applies it). In
   * the order the engine keeps the tasks (the completion moment, M2a §3.6): a lingering task is
   * done in the store but keeps its place; a lingering id that is open again shows once, one that
   * is deleted not at all.
   */
  tasks: TaskRow[];
  /** The closed (done, won't do) top-level task rows that do not linger, newest closing first, without children: "Completed (N)". */
  done: TaskRow[];
}

const taskRow = (key: string, id: string, depth: number, parent: string, done: boolean, lingering: boolean, hasChildren = false, note = false, wontDo = false): TaskRow => {
  const r: TaskRow = { kind: "task", key, id, depth, parent, done, lingering, hasChildren, collapsed: false };
  if (note) r.note = true;
  if (wontDo) r.wontDo = true;
  return r;
};

/**
 * `depth` is the list's (`listDepth`); top-level task rows share it. A task is shown when it is to
 * do or a note, or closed (done, won't do) and lingering; "done" below means closed (Won't do 2026-11-22).
 * A shown task's shown children follow it (so a done subtask, a done
 * parent's children and a trashed parent's subtree never show, and a lingering parent keeps its
 * lingering subtree). The tree is walked from the top-level tasks down, so a transient cycle in the
 * parent links (not reachable from a top-level task) is never entered. `lingering.has` is only
 * asked of done tasks. A done top-level task completed before `since` is left out of `done`
 * (the 90-day window, `doneSince`).
 */
export function listSection(
  list: List,
  depth: number,
  facts: readonly TaskFact[],
  lingering: ReadonlySet<string>,
  since: number = -Infinity,
  scheduled: ReadonlySet<string> = NO_IDS,
  doneSubtasks = false,
): ListSection {
  const id = list.id;
  // Children by parent id, in store order; only built when the list has subtasks.
  const children = childrenOf(facts);
  const hidden = hiddenIds(facts, lingering, scheduled, children);
  // A child row: open, lingering, or closed while `doneSubtasks` (the parent's progress shows in its subtree).
  const shown = (f: TaskFact) => (doneSubtasks || (f.status !== TaskStatus.DONE && f.status !== TaskStatus.WONT_DO) || lingering.has(f.id)) && !hidden.has(f.id);
  const tasks: TaskRow[] = [];
  const done: { id: string; at: number; wontDo: boolean }[] = [];
  let openCount = 0;
  let topCount = 0;
  const emit = (f: TaskFact, d: number) => {
    const kids = children?.get(f.id)?.filter(shown);
    const status = f.status;
    const wontDo = status === TaskStatus.WONT_DO;
    const closed = wontDo || status === TaskStatus.DONE;
    tasks.push(taskRow(`t:${f.id}`, f.id, d, id, closed, closed && lingering.has(f.id), kids !== undefined && kids.length > 0, status === TaskStatus.NOTE, wontDo));
    if (kids) for (const k of kids) emit(k, d + 1);
  };
  for (const f of facts) {
    if (f.parent !== null || hidden.has(f.id)) continue;
    const status = f.status;
    if (status !== TaskStatus.DONE && status !== TaskStatus.WONT_DO) {
      if (status === TaskStatus.TODO) openCount++;
      topCount++;
      emit(f, depth);
    } else if (lingering.has(f.id)) {
      emit(f, depth);
    } else {
      const at = completedMs(f.task);
      if (at >= since) done.push({ id: f.id, at, wontDo: status === TaskStatus.WONT_DO });
    }
  }
  done.sort(compareCompletion);
  return {
    id,
    depth,
    inbox: list.kind === ListKind.INBOX,
    hue: hueOf(list.color),
    openCount,
    topCount,
    tasks,
    done: done.map((f) => taskRow(`t:${f.id}`, f.id, depth, id, true, false, false, false, f.wontDo)),
  };
}

/** One list's contribution to Priority mode, indexed by priority: its task rows and its open count. */
export interface PriorityBuckets {
  rows: TaskRow[][];
  open: number[];
}

/**
 * Priority mode: the list's open top-level tasks (and lingering closed ones) split by priority, in
 * store order; a note sits in "No priority" (notes spec §5.3; its priority is not read). `open` counts
 * to-do tasks only (not a note).
 */
const EMPTY_PRIORITY: PriorityBuckets = { rows: [[], [], [], []], open: [0, 0, 0, 0] };

/** When `scheduled` is non-empty and the list has subtasks, compute the tree-aware hidden set; flat lists check `scheduled` directly. */
function hiddenFlat(facts: readonly TaskFact[], lingering: ReadonlySet<string>, scheduled: ReadonlySet<string>): ReadonlySet<string> | undefined {
  if (scheduled.size === 0) return undefined;
  const children = childrenOf(facts);
  return children !== undefined ? hiddenIds(facts, lingering, scheduled, children) : undefined;
}

export function priorityBuckets(facts: readonly TaskFact[], lingering: ReadonlySet<string>, scheduled: ReadonlySet<string> = NO_IDS): PriorityBuckets {
  if (facts.length === 0) return EMPTY_PRIORITY;
  const rows: TaskRow[][] = [[], [], [], []];
  const open = [0, 0, 0, 0];
  const hidden = hiddenFlat(facts, lingering, scheduled);
  for (const f of facts) {
    if (f.parent !== null) continue;
    const status = f.status;
    const wontDo = status === TaskStatus.WONT_DO;
    const done = wontDo || status === TaskStatus.DONE;
    if (done && !lingering.has(f.id)) continue;
    const note = status === TaskStatus.NOTE;
    if (hidden !== undefined ? hidden.has(f.id) : scheduled.size > 0 && !note && scheduled.has(f.id) && !lingering.has(f.id)) continue;
    const p = note ? 0 : priorityOf(f.task);
    if (status === TaskStatus.TODO) open[p] = (open[p] ?? 0) + 1;
    (rows[p] as TaskRow[]).push(taskRow(`t:${f.id}`, f.id, 1, priorityKey(p), done, done, false, note, wontDo));
  }
  return { rows, open };
}

/**
 * The live tag ids of every task that has one, by task id: one pass over the links (a lookup per
 * task would read the link index thousands of times). Links to trashed or absent tags are left
 * out, so a task whose tags are all trashed belongs to "No tags"; links of trashed tasks stay in
 * (their tasks are not in any facts). The only step of Tag mode that reads links and tags.
 */
export function tagIdsByTask(e: Pick<SyncEngine, "tags" | "taskTags">): ReadonlyMap<string, readonly string[]> {
  const live = new Set<string>();
  for (const t of e.tags.values()) if (!t.deletedAt) live.add(t.id);
  const out = new Map<string, string[]>();
  for (const l of e.taskTags.values()) {
    if (!live.has(l.tagId)) continue;
    const ids = out.get(l.taskId);
    if (ids) ids.push(l.tagId);
    else out.set(l.taskId, [l.tagId]);
  }
  return out;
}

/**
 * The part of `byTask` (from `tagIdsByTask`) a list needs: its top-level tasks' tag ids (to-do and
 * done: a done one may linger). Lets the reactive layer re-derive only the lists a link change
 * touched (see `sameTagIds`).
 */
export function listTagIds(byTask: ReadonlyMap<string, readonly string[]>, facts: readonly TaskFact[]): ReadonlyMap<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  for (const f of facts) {
    if (f.parent !== null) continue;
    const ids = byTask.get(f.id);
    if (ids) out.set(f.id, ids);
  }
  return out;
}

/** Whether two `listTagIds` results hold the same tag ids in the same order. */
export function sameTagIds(a: ReadonlyMap<string, readonly string[]>, b: ReadonlyMap<string, readonly string[]>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, x] of a) {
    const y = b.get(id);
    if (y === undefined || y.length !== x.length) return false;
    for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return false;
  }
  return true;
}

/**
 * One list's contribution to Tag mode: its task rows in store order, a task once per live tag (or
 * once for "No tags"), with the row's tag at the same index in `tags` (`null` = "No tags"). Flat on
 * purpose: one array per list instead of one per (list, tag); the assembly distributes them.
 */
export interface TagBuckets {
  rows: TaskRow[];
  tags: (string | null)[];
}

/**
 * Tag mode: the list's open top-level tasks (and lingering closed ones) under each of their live
 * tags (`tagIds`: `listTagIds`, or `tagIdsByTask` itself), or under `null`; store order. A note's rows
 * carry `note` (the assembly's group counts leave them out).
 */
const EMPTY_TAGS: TagBuckets = { rows: [], tags: [] };

export function tagBuckets(
  facts: readonly TaskFact[],
  tagIds: ReadonlyMap<string, readonly string[]>,
  lingering: ReadonlySet<string>,
  scheduled: ReadonlySet<string> = NO_IDS,
): TagBuckets {
  if (facts.length === 0) return EMPTY_TAGS;
  const rows: TaskRow[] = [];
  const tags: (string | null)[] = [];
  const hidden = hiddenFlat(facts, lingering, scheduled);
  const add = (tagId: string | null, f: TaskFact, done: boolean, note: boolean, wontDo: boolean) => {
    const group = tagGroupKey(tagId);
    rows.push(taskRow(`${group}:${f.id}`, f.id, 1, group, done, done, false, note, wontDo));
    tags.push(tagId);
  };
  for (const f of facts) {
    if (f.parent !== null) continue;
    const status = f.status;
    const wontDo = status === TaskStatus.WONT_DO;
    const done = wontDo || status === TaskStatus.DONE;
    if (done && !lingering.has(f.id)) continue;
    const note = status === TaskStatus.NOTE;
    if (hidden !== undefined ? hidden.has(f.id) : scheduled.size > 0 && !note && scheduled.has(f.id) && !lingering.has(f.id)) continue;
    const ids = tagIds.get(f.id);
    if (ids) for (const t of ids) add(t, f, done, note, wontDo);
    else add(null, f, done, note, wontDo);
  }
  return { rows, tags };
}

/** Where `assembleRows` gets the sections from: computed directly, or cached per list. */
export interface SectionSource {
  /** `listSection` of the list; undefined when it does not exist. */
  list(id: string): ListSection | undefined;
  buckets(id: string): PriorityBuckets;
  tags(id: string): TagBuckets;
}

/** The live lists in tree order (Inbox first, then depth-first), as the flat modes walk them (and `subtasks`' `treeOrder` reads a selection in). */
export function listTreeOrder(e: Pick<SyncEngine, "lists" | "listsIn" | "tasksIn">, inbox: string | undefined): string[] {
  const seen = new Set<string>();
  const order: string[] = [];
  const visit = (id: string) => {
    seen.add(id);
    order.push(id);
    for (const child of liveLists(e, id)) if (!seen.has(child.id)) visit(child.id);
  };
  if (inbox) visit(inbox);
  for (const l of liveLists(e, null)) if (!seen.has(l.id)) visit(l.id);
  return order;
}

/**
 * The row array from sections: Inbox first, then the live lists depth-first with their task trees
 * (List mode); or the four priority groups (Priority mode), or one group per live tag,
 * alphabetical, then "No tags" (Tag mode), each over all live lists in that tree order. In backlog
 * mode (A11) a group is emitted only when it has task rows or holds the task draft (a list also when
 * a descendant list does: the ancestors keep the tree, without add rows of their own), and there is
 * no "Completed", list draft or "New list"; empty, it is `[]`. A `seen`
 * set stops a transient cycle in the optimistic view (a pending local move over a confirmed remote
 * one) from recursing forever; lists reachable only through a cycle are not shown.
 */
/**
 * A collapsed task's row: one copy per (cached, immutable) section row, so the row keeps its
 * identity across assemblies and its slot does not re-render on unrelated changes.
 */
const collapsedRows = new WeakMap<TaskRow, TaskRow>();
function collapsedRow(r: TaskRow): TaskRow {
  let c = collapsedRows.get(r);
  if (!c) collapsedRows.set(r, (c = { ...r, collapsed: true }));
  return c;
}

export function assembleRows(e: Tree, o: SidebarRowsOptions, src: SectionSource): Row[] {
  // Backlog mode (A11): only the groups with rows, or holding the open task draft, are emitted.
  const backlog = o.mode === "backlog";
  const seen = new Set<string>();
  const inbox = inboxId(e);
  const rows: Row[] = [];
  const topDraft = o.draft !== undefined && "task" in o.draft && o.draft.top === true ? o.draft.task : undefined;
  const taskDraft = o.draft !== undefined && "task" in o.draft && o.draft.top !== true ? o.draft.task : undefined;
  const listDraft = o.draft !== undefined && "list" in o.draft ? o.draft.list : undefined;
  const subtaskDraft = o.draft !== undefined && "subtask" in o.draft ? o.draft.subtask : undefined;
  /** The add row of a group, or its task draft when that is the one open. */
  const addRow = (group: AddTarget, depth: number, empty: boolean): Row => {
    const key = addTargetKey(group);
    return taskDraft !== undefined && sameAddTarget(taskDraft, group)
      ? { kind: "task-draft", key: `n:${key}`, group, depth }
      : { kind: "add-task", key: `a:${key}`, group, depth, empty };
  };

  if (o.groupBy === "priority") {
    const all = listTreeOrder(e, inbox).map((id) => src.buckets(id));
    for (const priority of PRIORITIES) {
      const key = priorityKey(priority);
      const collapsed = o.collapsed.has(key);
      let openCount = 0;
      let count = 0;
      for (const b of all) {
        openCount += b.open[priority] ?? 0;
        count += (b.rows[priority] as TaskRow[]).length;
      }
      if (backlog && count === 0 && !(taskDraft?.by === "priority" && taskDraft.priority === priority)) continue;
      rows.push({ kind: "group", key: `g:${key}`, group: { by: "priority", priority }, collapsed, openCount });
      if (collapsed) continue;
      for (const b of all) for (const r of b.rows[priority] as TaskRow[]) rows.push(r);
      rows.push(addRow({ by: "priority", priority }, 1, openCount === 0));
    }
    return rows;
  }

  if (o.groupBy === "tag") {
    const groups: (string | null)[] = liveTags(e).map((t) => t.id);
    groups.push(null);
    const byGroup = new Map<string | null, { rows: TaskRow[]; open: number }>(groups.map((g) => [g, { rows: [], open: 0 }]));
    for (const id of listTreeOrder(e, inbox)) {
      const b = src.tags(id);
      for (let k = 0; k < b.rows.length; k++) {
        const g = byGroup.get(b.tags[k] as string | null);
        if (!g) continue; // a tag that is no longer live (both reads see the same store: defensive)
        const r = b.rows[k] as TaskRow;
        g.rows.push(r);
        if (!r.done && !r.note) g.open++; // to-dos only (notes spec §5.2)
      }
    }
    for (const tagId of groups) {
      const key = tagGroupKey(tagId);
      const collapsed = o.collapsed.has(key);
      const g = byGroup.get(tagId) as { rows: TaskRow[]; open: number };
      if (backlog && g.rows.length === 0 && !(taskDraft?.by === "tag" && taskDraft.tagId === tagId)) continue;
      rows.push({ kind: "group", key: `g:${key}`, group: { by: "tag", tagId }, collapsed, openCount: g.open });
      if (collapsed) continue;
      for (const r of g.rows) rows.push(r);
      rows.push(addRow({ by: "tag", tagId }, 1, g.open === 0));
    }
    return rows;
  }

  const anyDraft = taskDraft ?? topDraft;
  const draftList = anyDraft?.by === "list" ? anyDraft.listId : undefined;
  // Backlog mode reads a section twice (`shows`, then `visit`): a cold source would build it twice.
  const sections = new Map<string, ListSection | undefined>();
  const section = (id: string): ListSection | undefined => {
    if (!backlog) return src.list(id);
    if (!sections.has(id)) sections.set(id, src.list(id));
    return sections.get(id);
  };
  // Backlog mode: whether a list is emitted (it, a descendant list or the draft's list has backlog
  // rows; an ancestor of one is emitted to keep the tree). Memoized per assembly; the `false` set
  // first stops a list cycle.
  const shown = new Map<string, boolean>();
  const shows = (id: string): boolean => {
    let v = shown.get(id);
    if (v !== undefined) return v;
    shown.set(id, false);
    const s = section(id);
    v = s !== undefined && (s.tasks.length > 0 || draftList === id);
    if (!v && s !== undefined && !s.inbox) {
      for (const child of liveLists(e, id)) if (shows(child.id)) v = true;
    }
    shown.set(id, v);
    return v;
  };

  const visit = (id: string) => {
    seen.add(id);
    if (backlog && !shows(id)) return;
    const s = section(id);
    if (!s) return;
    const collapsed = o.collapsed.has(id);
    rows.push({ kind: "list", key: `l:${id}`, id, depth: s.depth, inbox: s.inbox, collapsed, openCount: s.openCount, topCount: s.topCount, hue: s.hue });
    if (collapsed) return; // a collapsed list hides its tasks and its subtree (and its draft)
    if (topDraft?.by === "list" && topDraft.listId === id) rows.push({ kind: "task-draft", key: `o:${id}`, group: topDraft, depth: s.depth });
    // A collapsed task hides the rows below it that are deeper (its subtree).
    // The subtask draft goes after its parent's last shown descendant: the first shown row no deeper than the parent.
    let hideBelow = Infinity;
    let draftAfter: number | undefined; // the parent's depth while its subtree is being emitted
    const placeDraft = () => {
      rows.push({ kind: "subtask-draft", key: `s:${subtaskDraft}`, parentId: subtaskDraft as string, depth: (draftAfter as number) + 1 });
      draftAfter = undefined;
    };
    for (const r of s.tasks) {
      if (r.depth > hideBelow) continue;
      hideBelow = Infinity;
      if (draftAfter !== undefined && r.depth <= draftAfter) placeDraft();
      if (r.hasChildren && o.collapsed.has(r.id)) {
        rows.push(collapsedRow(r));
        hideBelow = r.depth;
      } else {
        rows.push(r);
      }
      if (r.id === subtaskDraft && !r.done) draftAfter = r.depth;
    }
    if (draftAfter !== undefined) placeDraft();
    // In the backlog, a list kept only as an ancestor has no add row of its own.
    if (!backlog || s.tasks.length > 0 || draftList === id) rows.push(addRow({ by: "list", listId: id }, s.depth, s.openCount === 0));
    if (!backlog && !o.hideCompleted && s.done.length > 0) {
      const open = o.doneOpen.has(id);
      rows.push({ kind: "done-toggle", key: `d:${id}`, listId: id, depth: s.depth, count: s.done.length, open });
      if (open) for (const r of s.done) rows.push(r);
    }
    if (s.inbox) return; // the Inbox has no sublists
    for (const child of liveLists(e, id)) if (!seen.has(child.id)) visit(child.id);
    if (!backlog && listDraft?.parentId === id) rows.push({ kind: "list-draft", key: "draft", parentId: id, depth: s.depth + 1 });
  };
  if (inbox) visit(inbox);
  for (const l of liveLists(e, null)) if (!seen.has(l.id)) visit(l.id);
  if (backlog) return rows;
  if (listDraft?.parentId === null) rows.push({ kind: "list-draft", key: "draft", parentId: null, depth: 1 });
  rows.push({ kind: "new-list", key: "new-list" });
  return rows;
}

/** The row array, built cold. In a component use `createSidebarRows`, which re-derives only what changed. */
export function sidebarRows(e: Tree & Pick<SyncEngine, "taskTags" | "scheduledIn" | "tasks">, o: SidebarRowsOptions, clock: SidebarClock = {}): Row[] {
  const now = clock.now ?? Date.now;
  const mode = o.mode ?? "lists";
  let byTask: ReadonlyMap<string, readonly string[]> | undefined;
  const hide = (id: string) => (o.hideScheduled && mode === "lists" ? scheduledIds(e, id) : NO_IDS);
  const facts = (id: string) => (o.hideNotes ? withoutNotes(e, listFacts(e, id, mode)) : listFacts(e, id, mode));
  return assembleRows(e, o, {
    list(id) {
      const l = e.lists.get(id);
      return l ? listSection(l, listDepth(e, id), facts(id), o.lingering, doneSince(now()), hide(id), !o.hideCompletedSubtasks) : undefined;
    },
    buckets: (id) => priorityBuckets(facts(id), o.lingering, hide(id)),
    tags: (id) => tagBuckets(facts(id), (byTask ??= tagIdsByTask(e)), o.lingering, hide(id)),
  });
}
