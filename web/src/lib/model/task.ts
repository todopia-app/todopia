import { clone, create } from "@bufbuild/protobuf";
import {
  EntityKind,
  Op,
  ScheduleKind,
  TaskCoverSchema,
  TaskSchema,
  TaskStatus,
  type Task,
  type TaskCover,
} from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { uuidv7 } from "../core/id";
import { keyBetween } from "../core/order";
import { liveChildren } from "./order";
import { canonical, remindersOf, sameReminders, toPb, type Reminder } from "./reminders";
import { scheduleFields, SCHEDULE_PATHS, type Schedule } from "./schedule";
import { updateTask } from "./task-update";
import type { SyncEngine } from "../sync";

// Task mutation builders (spec M1c §3). They only describe the change: `clientMutId` (and, on a
// DELETE, `trashBatchId`) stay "" because the command runner fills them. Server-owned task
// fields (`completed_at`, `deleted_at`, `created_at`, ...) are never sent: the server derives them.

/** Trim and drop NUL (PostgreSQL text cannot hold U+0000). */
export function cleanTitle(s: string): string {
  return s.replaceAll("\u0000", "").trim();
}

/**
 * A sort key after every row of the list. `all` is the list's whole index in order
 * (`engine.tasksIn`, done and trashed rows included): a key taken from the open tasks only would
 * repeat the key of a completed or trashed last row, and `keyBetween` throws on equal bounds.
 */
export function endSortKey(all: readonly { sortKey: string }[]): string {
  return keyBetween(all.at(-1)?.sortKey ?? null, null);
}

/** A key before every one of `all` (the list's "+", UX polish 4: a task at the top of the list). */
export function startSortKey(all: readonly { sortKey: string }[]): string {
  let min: string | null = null;
  for (const t of all) if (min === null || t.sortKey < min) min = t.sortKey;
  return keyBetween(null, min);
}

/** 0 none, 1 low, 2 medium, 3 high. */
export type Priority = 0 | 1 | 2 | 3;

/**
 * Whether a task is "open": it has a row — to do, or a note (notes spec §5.2). This is the one rule
 * wherever rows are shown, targeted and ordered among siblings (the sidebar, drop and move indexes, the
 * indent target, the editor's subtask list); counting to-dos uses `status === TODO` (a note never counts).
 * A backlog task has no row in the lists (only in the backlog panel), so it is not open; completion sweeps
 * (`closeTree`) and the reopen guard use "not closed" (`isClosed`) instead, which also covers backlog, and skip notes.
 */
export function isOpenTask(t: Pick<Task, "status">): boolean {
  return t.status === TaskStatus.TODO || t.status === TaskStatus.NOTE;
}

/** A closed status (Won't do 2026-11-22, ADR 0035): done, or won't do (closed without being done). */
export type ClosedStatus = TaskStatus.DONE | TaskStatus.WONT_DO;

/**
 * Whether a task is closed: done or won't do (Won't do 2026-11-22). The one rule wherever "done" means
 * out of the open tasks and in the history (the sweeps, the reopen chains, the series, the "Completed"
 * block, the backlog); counting what was done (a progress) keeps `status === DONE`.
 */
export function isClosed(t: Pick<Task, "status">): boolean {
  return t.status === TaskStatus.DONE || t.status === TaskStatus.WONT_DO;
}

/** A won't-do task (Won't do 2026-11-22): closed without being done. */
export function isWontDo(t: Pick<Task, "status">): boolean {
  return t.status === TaskStatus.WONT_DO;
}

/**
 * Whether every live task among `tasks` that is not a note is won't do, and there is one (Won't do 2026-11-22): a
 * multi-set that `task.toggleDone` and `task.toggleWontDo` both reopen, so its menu lists only Won't do's "Reopen".
 */
export function wontDoOnly(tasks: Iterable<Pick<Task, "status" | "deletedAt"> | undefined>): boolean {
  let any = false;
  for (const t of tasks) {
    if (t === undefined || t.deletedAt || isNote(t)) continue;
    if (!isWontDo(t)) return false;
    any = true;
  }
  return any;
}

/** A note (notes spec §4): a row like a to-do that is never done, scheduled, counted nor a backlog root. */
export function isNote(t: Pick<Task, "status">): boolean {
  return t.status === TaskStatus.NOTE;
}

/** Live top-level tasks of a list's index, order kept: the set a sort-key rebalance rewrites. */
export function liveTopLevel(tasks: readonly Task[]): Task[] {
  return tasks.filter((t) => !t.deletedAt && !t.parentTaskId);
}

/** The live siblings in order: the children of `parentId`, or the list's top-level tasks (`null`). */
export function siblingsOf(e: Pick<SyncEngine, "tasksIn" | "childrenOf">, listId: string, parentId: string | null): Task[] {
  return parentId === null ? liveTopLevel(e.tasksIn(listId)) : liveChildren(e.childrenOf(parentId));
}

/**
 * A subtask passes `parentTaskId` and its parent's `listId` (a subtask's list is its parent's;
 * the server normalises it anyway).
 */
export function createTask(o: {
  /** A client-made id (the keyboard draft focuses the card it creates); default a fresh UUIDv7. */
  id?: string;
  listId: string;
  title: string;
  sortKey: string;
  priority?: Priority;
  parentTaskId?: string;
  /** Written as `setSchedule` writes it; none or `{kind: "none"}` leaves the task unscheduled. The caller checks `validSchedule`. */
  schedule?: Schedule;
  /**
   * A backlog task (M5a A16: the backlog's add rows, a subtask of a backlog parent; the caller gives it
   * no schedule), a closed one (M5b A16: a completed occurrence's copy, done or won't do) or a note (a
   * note's duplicate, notes spec §5.2; the caller gives it none of the fields the notes invariant clears);
   * default to-do.
   */
  status?: TaskStatus.BACKLOG | ClosedStatus | TaskStatus.NOTE;
  /** Markdown (M5b: a repeat copy carries the series' description); written and masked only when not empty. */
  descriptionMd?: string;
  /**
   * M5c: the defaults of the schedule's kind (O3) or a detached copy's list (A9); written in canonical
   * order and masked only when not empty, with a schedule (O2) and valid for its kind (`canonical`, the
   * schedule's kind): an invalid list would make the server refuse the whole CREATE, one of the other
   * kind would be dropped by its `Normalize`, so either is left out.
   */
  reminders?: readonly Reminder[];
  /** The header order key (ADR 0021: a detached occurrence dropped at a place in the header); written and masked only when not empty. */
  headerSortKey?: string;
  /** A cover (a repeat copy carries the series', task cover A14); copied, masked only when given. */
  cover?: TaskCover;
  /** The goal it is a step of (goals spec §4.3, a step added on the goal page); written and masked only when not empty. */
  goalId?: string;
}): Mutation {
  const id = o.id ?? uuidv7();
  const scheduled = o.schedule !== undefined && o.schedule.kind !== "none";
  const described = o.descriptionMd !== undefined && o.descriptionMd !== "";
  const reminders = scheduled && o.reminders !== undefined ? canonical(o.reminders) : null;
  const reminded = reminders !== null && reminders.length > 0 && reminders[0]!.kind === o.schedule!.kind;
  const headed = o.headerSortKey !== undefined && o.headerSortKey !== "";
  return create(MutationSchema, {
    clientMutId: "",
    id,
    entity: EntityKind.TASK,
    op: Op.CREATE,
    patch: {
      case: "task",
      value: create(TaskSchema, {
        id,
        listId: o.listId,
        parentTaskId: o.parentTaskId ?? "",
        title: o.title,
        descriptionMd: described ? o.descriptionMd : "",
        status: o.status ?? TaskStatus.TODO,
        priority: o.priority ?? 0,
        scheduleKind: ScheduleKind.NONE,
        ...(scheduled ? scheduleFields(o.schedule!) : {}),
        ...(reminded ? { reminders: toPb(reminders) } : {}),
        sortKey: o.sortKey,
        headerSortKey: headed ? o.headerSortKey : "",
        ...(o.cover === undefined ? {} : { cover: clone(TaskCoverSchema, o.cover) }),
        ...(o.goalId ? { goalId: o.goalId } : {}),
      }),
    },
    mask: {
      paths: [
        "list_id",
        ...(o.parentTaskId ? ["parent_task_id"] : []),
        "title",
        ...(described ? ["description_md"] : []),
        "status",
        "priority",
        ...(scheduled ? SCHEDULE_PATHS : ["schedule_kind"]),
        ...(reminded ? ["reminders"] : []),
        "sort_key",
        ...(headed ? ["header_sort_key"] : []),
        ...(o.cover === undefined ? [] : ["cover"]),
        ...(o.goalId ? ["goal_id"] : []),
      ],
    },
  });
}

export function renameTask(task: Task, title: string): Mutation {
  return updateTask(task, { title }, ["title"]);
}

/** Status only: the server sets and clears `completed_at` itself. */
export function setDone(task: Task, done: boolean): Mutation {
  return updateTask(task, { status: done ? TaskStatus.DONE : TaskStatus.TODO }, ["status"]);
}

/** Closes the task as done or won't do; status only, as `setDone` (the server keeps `completed_at` from one closed status to the other). */
export function closeTask(task: Task, status: ClosedStatus): Mutation {
  return updateTask(task, { status }, ["status"]);
}

/** The server's description limit (`maxDescription`), in bytes of UTF-8. */
export const MAX_DESCRIPTION_BYTES = 100 * 1024;

const encoder = new TextEncoder();

/**
 * Whether a description fits the server's limit (bytes, not characters). UTF-16 length bounds the
 * byte length from both sides, so only the middle band is encoded.
 */
export function fitsDescription(md: string): boolean {
  if (md.length > MAX_DESCRIPTION_BYTES) return false;
  return md.length * 3 <= MAX_DESCRIPTION_BYTES || encoder.encode(md).length <= MAX_DESCRIPTION_BYTES;
}

/** The markdown description as the editor serialised it (the caller never rewrites it unless the user edited it). */
export function setDescription(task: Task, descriptionMd: string): Mutation {
  return updateTask(task, { descriptionMd }, ["description_md"]);
}

/**
 * Move to a list, under a parent (`null` = top level) and to a position. The caller states the
 * whole target and the parent is used exactly as passed: a list change without a new parent
 * (`task.pickList`, a drop on a list header) passes `null`. Only what changes is masked, but
 * `list_id` goes with every list OR parent change, so the destination list is pinned even when
 * the task's own local `listId` lags behind its parent's (the server cascades a parent's list
 * move to its subtasks; the optimistic view does not). `sort_key` is masked when it changes, or
 * alone when nothing else does (never an empty mask).
 */
export function moveTask(
  task: Task,
  to: { listId: string; parentTaskId: string | null; sortKey: string; goalId?: string },
): Mutation {
  const parent = to.parentTaskId ?? "";
  const parentChanged = parent !== task.parentTaskId;
  const paths = [
    ...(to.listId !== task.listId || parentChanged ? ["list_id"] : []),
    ...(parentChanged ? ["parent_task_id"] : []),
    ...(to.sortKey !== task.sortKey || (to.listId === task.listId && !parentChanged) ? ["sort_key"] : []),
  ];
  return updateTask(task, { listId: to.listId, parentTaskId: parent, sortKey: to.sortKey, ...linkFields(task, to.goalId, paths) }, paths);
}

/** `list_id` alone: a subtask following its parent into another list (`subtreeListMoves`), with its new list's goal when given. */
export function setTaskList(task: Task, listId: string, goalId?: string): Mutation {
  const paths = ["list_id"];
  return updateTask(task, { listId, ...linkFields(task, goalId, paths) }, paths);
}

/**
 * The fields (and their mask paths, pushed onto `paths`) that link `task` to its new list's goal (ADR 0075): `goal_id`,
 * and an empty steps' order key when it has one (the key belongs to the old goal, ADR 0069). None without a goal.
 */
function linkFields(task: Task, goalId: string | undefined, paths: string[]): Partial<Task> {
  if (goalId === undefined) return {};
  paths.push("goal_id");
  if (task.goalSortKey === "") return { goalId };
  paths.push("goal_sort_key");
  return { goalId, goalSortKey: "" };
}

/**
 * Unlinks the task from its goal (ADR 0069: `goal_id` "", its steps' order key with it), or moves it to `goalId` (a
 * step dropped on a list with another goal, ADR 0075); the goals' own edits live in `goal-edit`, out of the shell.
 */
export function unlinkGoal(task: Task, goalId = ""): Mutation {
  return task.goalSortKey === "" ? updateTask(task, { goalId }, ["goal_id"]) : updateTask(task, { goalId, goalSortKey: "" }, ["goal_id", "goal_sort_key"]);
}

export function setPriority(task: Task, priority: Priority): Mutation {
  return updateTask(task, { priority }, ["priority"]);
}

/** The cover as a whole (one mask path, `cover`; task cover A12); `undefined` removes it. The cover is copied, never shared with the caller's. */
export function setCover(task: Task, cover: TaskCover | undefined): Mutation {
  return updateTask(task, { cover: cover === undefined ? undefined : clone(TaskCoverSchema, cover) }, ["cover"]);
}

/**
 * M5c (A27): one UPDATE masking `reminders` with `list` in canonical order. Null when unchanged,
 * when the server would refuse it (not `canonical`), or when not empty while the task has no schedule
 * or a schedule of the other kind (O2, A2), which the server's `Normalize` would drop (the optimistic
 * view would disagree). The command's own guards are its business (`task.setReminders`: a live,
 * scheduled task; a done one may still have its reminders set, Task 10 ruling 5).
 */
export function setReminders(task: Task, list: readonly Reminder[]): Mutation | null {
  const next = canonical(list);
  if (next === null) return null;
  const kind = task.scheduleKind === ScheduleKind.TIMED ? "timed" : task.scheduleKind === ScheduleKind.ALL_DAY ? "allDay" : undefined;
  if (next.length > 0 && next[0]!.kind !== kind) return null;
  if (sameReminders(next, remindersOf(task.reminders))) return null;
  return updateTask(task, { reminders: toPb(next) }, ["reminders"]);
}

/** Soft delete (trash). `trashBatchId` stays "": the runner gives every DELETE a fresh uuidv7 (the server rejects one without). */
export function trashTask(task: Task): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: task.id,
    entity: EntityKind.TASK,
    op: Op.DELETE,
    trashBatchId: "",
  });
}

type TaskTree = Pick<SyncEngine, "tasks" | "lists" | "childrenOf">;

const MAX_DEPTH = 10;

/** Depth of a task, 1 = top level. A missing ancestor ends the walk. */
export function taskDepth(e: Pick<SyncEngine, "tasks">, id: string): number {
  let depth = 1;
  let cur = e.tasks.get(id);
  // `depth <= MAX_DEPTH * 10` only guards against a cycle in corrupt data.
  while (cur?.parentTaskId && depth <= MAX_DEPTH * 10) {
    cur = e.tasks.get(cur.parentTaskId);
    if (cur) depth++;
  }
  return depth;
}

/**
 * Height of the live subtree rooted at a task, 1 = a leaf. A `seen` set keeps a transient cycle
 * in the optimistic view (a pending local move over a confirmed remote one) from recursing forever.
 */
export function taskSubtreeHeight(
  e: Pick<SyncEngine, "childrenOf">,
  id: string,
  seen: Set<string> = new Set(),
): number {
  seen.add(id);
  let deepest = 0;
  for (const child of e.childrenOf(id)) {
    if (child.deletedAt || seen.has(child.id)) continue;
    deepest = Math.max(deepest, taskSubtreeHeight(e, child.id, seen));
  }
  return deepest + 1;
}

/**
 * Whether the task may be placed under `newParentId` (`null` = top level) in the list `listId`
 * (the parent's list for a subtask): the client mirror of the server's task rules. Not itself or
 * one of its descendants, a live parent in `listId`, a live list, `depth(parent) + height(task) <= 10`.
 * A repeating task nests as any task does (ADR 0068, superseding M5b A6).
 */
export function canNest(e: TaskTree, id: string, newParentId: string | null, listId: string): boolean {
  const t = e.tasks.get(id);
  if (!t || t.deletedAt) return false;
  const l = e.lists.get(listId);
  if (!l || l.deletedAt) return false;
  if (newParentId === null) return taskSubtreeHeight(e, id) <= MAX_DEPTH;
  if (newParentId === id) return false;
  const p = e.tasks.get(newParentId);
  // A subtask's list is its parent's (the server ignores the caller's list for one).
  if (!p || p.deletedAt || p.listId !== listId) return false;
  for (let cur: Task | undefined = p, n = 0; cur?.parentTaskId && n <= MAX_DEPTH * 10; n++) {
    if (cur.parentTaskId === id) return false;
    cur = e.tasks.get(cur.parentTaskId);
  }
  return taskDepth(e, newParentId) + taskSubtreeHeight(e, id) <= MAX_DEPTH;
}
