import { TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { uuidv7 } from "../core/id";
import { openStatusUnder } from "./backlog";
import { listGoal, liveGoal } from "./goal";
import { keyForDrop } from "./order";
import type { TaskRepo } from "./projection";
import { remindersFor, remindersOf, type Reminder, type ReminderDefaults } from "./reminders";
import { scheduleOf, type Schedule } from "./schedule";
import { liveTagsOf } from "./tag";
import { createTask, moveTask, type Priority } from "./task";
import { addTag } from "./task-tag";

// Duplicate tasks (spec 2026-11-19 §4, ADR 0025), pure: the copy of a task and its live subtree as task
// CREATEs and `task_tag` CREATEs, which the command puts in one undo step. A copy is a new task with the
// original's fields — title, description verbatim (its `att:` references point at the same attachments,
// ADR 0022), priority, cover, tags, schedule, reminders, header key — and never a repeat rule; the
// original is never written. Where the root copy goes (list, parent, key, schedule, open status) is the
// caller's (`CopyRoot`); each subtask copy keeps its own sort key and fields under its parent's copy.

export interface CopyRoot {
  /** The root copy's id (a header place's keys name it before the copy exists, pre-flight F13); default `newId()`. */
  id?: string;
  listId: string;
  parentId: string | null;
  sortKey: string;
  /** The root copy's schedule; `{ kind: "none" }` = undated. */
  schedule: Schedule;
  /** The open status a child of the new parent takes (`reopenUnder(e, parentId).status`). */
  under: TaskStatus.TODO | TaskStatus.BACKLOG;
  /** Default: the original's. */
  priority?: Priority;
  /** Default: the original's live tags, in order. */
  tagIds?: readonly string[];
  /** Default: the original's. */
  headerSortKey?: string;
  /**
   * A descendant's own schedule by its original's id (a calendar set drop: a subtask selected with its
   * parent lands at its own offset, as its move would; T3 ruling I1). Default: the descendant's own.
   */
  schedules?: ReadonlyMap<string, Schedule>;
}

/**
 * A copy's status (spec §4.3, D5): a note copies a note wherever it goes (notes spec §5.2, §5.4: a note
 * stays a note); else backlog under a backlog parent (M5a A9); to-do when it leaves the backlog (`out`:
 * the root copy is dated, or for a subtask the root left the backlog, A15); else a backlog original stays
 * backlog and anything else — done and won't do included — copies to-do.
 */
export function copyStatus(
  original: Pick<Task, "status">,
  under: TaskStatus.TODO | TaskStatus.BACKLOG,
  out: boolean,
): TaskStatus.TODO | TaskStatus.BACKLOG | TaskStatus.NOTE {
  if (original.status === TaskStatus.NOTE) return TaskStatus.NOTE;
  if (under === TaskStatus.BACKLOG) return TaskStatus.BACKLOG;
  if (out) return TaskStatus.TODO;
  return original.status === TaskStatus.BACKLOG ? TaskStatus.BACKLOG : TaskStatus.TODO;
}

/**
 * The copy of `t` and of every live descendant, depth-first in sibling order (parents first, each CREATE
 * followed by its tag links; each keeps its goal link, goals spec §4.3), and the map original id → copy id. A backlog copy is written undated with
 * no reminders; a note's copy is a note written as the notes invariant has it (undated, no reminders,
 * priority 0, no header key; spec §4), and its subtasks copy as under a to-do parent (`openStatusUnder`). The root's reminders are what `setSchedule` would leave on `t` for `root.schedule`
 * (`remindersFor`: same kind kept, a kind change converted, a first date the defaults); a subtask keeps
 * its own (same schedule) unless `root.schedules` gives it one, which it takes the same way (a dated
 * backlog subtask then leaves the backlog with its subtree). Trashed subtasks and what hangs under them are left out.
 */
export function copyTree(
  e: TaskRepo,
  t: Task,
  root: CopyRoot,
  defaults: ReminderDefaults,
  newId: () => string = uuidv7,
): { mutations: Mutation[]; ids: ReadonlyMap<string, string> } {
  const mutations: Mutation[] = [];
  const ids = new Map<string, string>();
  const dated = root.schedule.kind !== "none";
  // A subtask leaves the backlog with its root (a backlog original given a date, A15).
  const left = dated && t.status === TaskStatus.BACKLOG;

  const write = (
    o: Task,
    id: string,
    at: { listId: string; parentId: string | null; sortKey: string },
    status: TaskStatus.TODO | TaskStatus.BACKLOG | TaskStatus.NOTE,
    schedule: Schedule,
    reminders: readonly Reminder[],
    rest: { priority: Priority; tagIds: readonly string[]; headerSortKey: string },
  ) => {
    ids.set(o.id, id);
    const undated = status !== TaskStatus.TODO;
    const note = status === TaskStatus.NOTE;
    mutations.push(
      createTask({
        id,
        listId: at.listId,
        ...(at.parentId === null ? {} : { parentTaskId: at.parentId }),
        title: o.title,
        descriptionMd: o.descriptionMd,
        priority: note ? 0 : rest.priority,
        cover: o.cover,
        sortKey: at.sortKey,
        schedule: undated ? { kind: "none" } : schedule,
        ...(undated ? { status } : { reminders }),
        headerSortKey: note ? "" : rest.headerSortKey,
        // Its original's live goal, else its new list's (ADR 0076); a note takes none.
        goalId: liveGoal(e, o.goalId) !== undefined ? o.goalId : note ? "" : listGoal(e, at.listId),
      }),
      ...rest.tagIds.map((g) => addTag(id, g)),
    );
  };
  const tagsOf = (o: Task) => liveTagsOf(e, o.id).map((g) => g.id);
  // The status an open child of a copy takes (A9): under a note copy, to-do.
  const openUnder = (status: TaskStatus) => openStatusUnder({ status });

  const status = copyStatus(t, root.under, dated);
  write(
    t,
    root.id ?? newId(),
    { listId: root.listId, parentId: root.parentId, sortKey: root.sortKey },
    status,
    root.schedule,
    dated ? (remindersFor(t, root.schedule, defaults) ?? remindersOf(t.reminders)) : [],
    {
      priority: root.priority ?? (t.priority as Priority),
      tagIds: root.tagIds ?? tagsOf(t),
      headerSortKey: root.headerSortKey ?? t.headerSortKey,
    },
  );

  // `ids` doubles as the walk's seen set: a transient cycle in the optimistic view cannot recurse forever.
  // `out`: the subtree left the backlog (a backlog task above it given a date, A15).
  const walk = (parent: Task, under: TaskStatus.TODO | TaskStatus.BACKLOG, out: boolean) => {
    const parentCopy = ids.get(parent.id)!;
    for (const c of e.childrenOf(parent.id)) {
      if (c.deletedAt || ids.has(c.id)) continue;
      // A given schedule is a date change of this copy: its reminders as `setSchedule` leaves them.
      const given = root.schedules?.get(c.id);
      const on = given !== undefined && given.kind !== "none";
      const s = copyStatus(c, under, out || on);
      write(
        c,
        newId(),
        { listId: root.listId, parentId: parentCopy, sortKey: c.sortKey },
        s,
        given ?? scheduleOf(c),
        given === undefined ? remindersOf(c.reminders) : on ? (remindersFor(c, given, defaults) ?? remindersOf(c.reminders)) : [],
        { priority: c.priority as Priority, tagIds: tagsOf(c), headerSortKey: c.headerSortKey },
      );
      walk(c, openUnder(s), out || (on && c.status === TaskStatus.BACKLOG));
    }
  };
  walk(t, openUnder(status), left);
  return { mutations, ids };
}

/**
 * The key of a new task `id` at open position `at` of `siblings` (live, in order) and the UPDATEs of a
 * rebalance (ADR 0006: `keyForDrop`, `moveTask` with the sibling's own list and parent).
 */
export function insertKey(siblings: readonly Task[], id: string, at: number): { sortKey: string; rebalance: Mutation[] } {
  const k = keyForDrop(siblings, id, at);
  if (k.kind === "key") return { sortKey: k.sortKey, rebalance: [] };
  const byId = new Map(siblings.map((s) => [s.id, s]));
  const rebalance = k.changed.map(({ id: sid, sortKey }) => {
    const s = byId.get(sid)!;
    return moveTask(s, { listId: s.listId, parentTaskId: s.parentTaskId || null, sortKey });
  });
  return { sortKey: k.sortKey, rebalance };
}

/** The copy's tag ids: `own` with a Tag-mode retag applied (`to: null` clears; `from` replaced by `to`; `to` added once). */
export function copyTags(own: readonly string[], retag?: { from: string | null; to: string | null }): string[] {
  if (retag === undefined) return [...own];
  const { from, to } = retag;
  if (to === null) return [];
  const out: string[] = [];
  for (const g of own) {
    const next = g === from ? to : g;
    if (!out.includes(next)) out.push(next);
  }
  if (!out.includes(to)) out.push(to);
  return out;
}
