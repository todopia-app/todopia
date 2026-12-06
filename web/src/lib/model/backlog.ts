import { ScheduleKind, TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import type { SyncEngine } from "../sync";
import { NO_REPEAT, REPEAT_PATHS, scheduleFields, SCHEDULE_PATHS } from "./schedule";
import { isClosed } from "./task";
import { updateTask, type TaskInit } from "./task-update";

// The backlog's membership rule (M5a spec §4.2, A9): an open subtask of a backlog task is in the
// backlog. A client rule (the server does not enforce it): these builders keep it when a task goes
// in or out with its subtree; `createTask` and the reopen builders (`model/subtasks`) keep it for a
// task created or reopened under a backlog parent. Only mutations: the commands put them in one undo
// step. Engine reads include trashed rows, so every walk skips them and what hangs under them.

type Children = Pick<SyncEngine, "childrenOf">;

const NO_SCHEDULE = scheduleFields({ kind: "none" });

/** A task with a date: going into the backlog clears it (a backlog task has none, `planner.Normalize`). */
export const isScheduled = (t: Task) => t.scheduleKind === ScheduleKind.ALL_DAY || t.scheduleKind === ScheduleKind.TIMED;

/**
 * The UPDATE that makes `t` backlog whatever its status: `status` alone, or with the six schedule
 * fields cleared for a scheduled task (the server's `Normalize` turns a dated backlog task to-do, so
 * the optimistic view would disagree), the repeat cleared with them for a repeating one (M5b A26, A5)
 * and the reminders for one that has any (M5c O2) — written explicitly, so undo restores them. The
 * one builder of a backlog entry: `toBacklog`, the reopens of `model/subtasks` and `model/trash`'s
 * `restoreStep` use it.
 */
export function intoBacklog(t: Task): Mutation {
  const fields: TaskInit = { status: TaskStatus.BACKLOG };
  const paths = ["status"];
  if (t.rrule !== "" || isScheduled(t)) {
    Object.assign(fields, NO_SCHEDULE);
    paths.push(...SCHEDULE_PATHS);
  }
  if (t.rrule !== "") {
    Object.assign(fields, NO_REPEAT);
    paths.push(...REPEAT_PATHS);
  }
  if (t.reminders.length > 0) {
    fields.reminders = [];
    paths.push("reminders");
  }
  return updateTask(t, fields, paths);
}

/** The task's live descendants, parents before children; a `seen` set against a transient cycle. */
function eachDescendant(e: Children, t: Task, visit: (c: Task) => void): void {
  const seen = new Set([t.id]);
  const walk = (id: string) => {
    for (const c of e.childrenOf(id)) {
      if (c.deletedAt || seen.has(c.id)) continue;
      seen.add(c.id);
      visit(c);
      walk(c.id);
    }
  };
  walk(t.id);
}

/**
 * The UPDATEs that put `t` and its live to-do descendants into the backlog, parents first: `status`
 * alone, or `status` with the six schedule fields cleared for a scheduled task. [] for a closed (done
 * or won't do) or trashed task; a task already in the backlog gives only its descendants; a closed
 * descendant keeps its status (Won't do 2026-11-22). A note is skipped (notes spec
 * §5.4: it stays a note and travels with the subtree, a child row of its backlog parent); its own to-do
 * subtasks go in.
 */
export function toBacklog(e: Children, t: Task): Mutation[] {
  if (t.deletedAt || isClosed(t)) return [];
  const out: Mutation[] = [];
  const put = (c: Task) => {
    const status = c.status;
    if (status === TaskStatus.TODO) out.push(intoBacklog(c));
  };
  put(t);
  eachDescendant(e, t, put);
  return out;
}

/**
 * The UPDATEs (`status` alone) that turn `t` (when backlog) and its live backlog descendants to-do,
 * parents first; `t` itself is left out with `includeSelf: false` (a date already changes its
 * status, `setSchedule`). [] for a trashed task.
 */
export function fromBacklog(e: Children, t: Task, o: { includeSelf?: boolean } = {}): Mutation[] {
  if (t.deletedAt) return [];
  const out: Mutation[] = [];
  const take = (c: Task) => {
    if (c.status === TaskStatus.BACKLOG) out.push(updateTask(c, { status: TaskStatus.TODO }, ["status"]));
  };
  if (o.includeSelf ?? true) take(t);
  eachDescendant(e, t, take);
  return out;
}

/** A9: the status an open task gets under `parent` (backlog under a backlog parent, else to-do). */
export function openStatusUnder(parent: Pick<Task, "status"> | undefined): TaskStatus.TODO | TaskStatus.BACKLOG {
  return parent?.status === TaskStatus.BACKLOG ? TaskStatus.BACKLOG : TaskStatus.TODO;
}
