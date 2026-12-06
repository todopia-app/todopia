import { timestampMs } from "@bufbuild/protobuf/wkt";
import { ListKind, TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { SyncEngine } from "../sync";
import { isClosed, isOpenTask } from "./task";

// Selectors over the engine's reactive indexes. Plain functions: components call them inside
// `$derived`, so the engine reads they make are tracked. Engine reads include trashed rows.

/** A list's "Completed" keeps the tasks completed within this many days (M4b spec §8.1, A28). */
export const DONE_WINDOW_DAYS = 90;

/** The id of the live Inbox list, once the first bootstrap has delivered it. */
export function inboxId(engine: Pick<SyncEngine, "listsIn">): string | undefined {
  return engine.listsIn(null).find((l) => l.kind === ListKind.INBOX && !l.deletedAt)?.id;
}

/** Live top-level tasks (no subtasks) of a list that have a row (`isOpenTask`: to do, or a note), in list order. */
export function openTasks(engine: Pick<SyncEngine, "tasksIn">, listId: string): Task[] {
  return engine
    .tasksIn(listId)
    .filter((t) => !t.deletedAt && !t.parentTaskId && isOpenTask(t));
}

/** When a task was completed, in ms; a task without `completed_at` (completed here, delta not yet arrived) is the newest of all. */
export function completedMs(t: Task): number {
  return t.completedAt ? timestampMs(t.completedAt) : Infinity;
}

/** Newest completion first (`at` = `completedMs`); ties by id. */
export function compareCompletion(a: { id: string; at: number }, b: { id: string; at: number }): number {
  const d = b.at - a.at;
  if (d !== 0 && !Number.isNaN(d)) return d;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** `compareCompletion` of two tasks. */
export function compareDone(a: Task, b: Task): number {
  return compareCompletion({ id: a.id, at: completedMs(a) }, { id: b.id, at: completedMs(b) });
}

/** Live top-level closed tasks of a list (done and won't do, Won't do 2026-11-22), newest closing first (`compareDone`). */
export function doneTasks(engine: Pick<SyncEngine, "tasksIn">, listId: string): Task[] {
  return engine
    .tasksIn(listId)
    .filter((t) => !t.deletedAt && !t.parentTaskId && isClosed(t))
    .sort(compareDone);
}

/**
 * A task's subtask progress (UX polish 2, the subtask ring): its live direct subtasks and how many are done;
 * undefined without any. It counts tasks only: a note subtask is in neither number (notes spec §5.2), so a
 * parent of notes alone has no progress; nor is a won't-do one (Won't do 2026-11-22: dropped, not to do
 * and not done). `childrenOf` includes trashed rows (filtered here).
 */
export function subtaskProgress(engine: Pick<SyncEngine, "childrenOf">, id: string): { done: number; total: number } | undefined {
  let done = 0;
  let total = 0;
  for (const c of engine.childrenOf(id)) {
    if (c.deletedAt !== undefined) continue;
    const status = c.status;
    if (status === TaskStatus.NOTE || status === TaskStatus.WONT_DO) continue;
    total++;
    if (status === TaskStatus.DONE) done++;
  }
  return total === 0 ? undefined : { done, total };
}
