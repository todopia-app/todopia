import { TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { SyncEngine } from "../sync";
import { isClosed, isOpenTask } from "./task";

// The task editor's subtask list: its open and closed children (M2c spec §5.1, M5a A9; closed = done or
// won't do, Won't do 2026-11-22). Its own
// module: only the editor's lazy chunk reads them, so they stay out of the shell, which has the
// completion rules of `subtasks.ts` (task cover R9 size lever).

type Tree = Pick<SyncEngine, "tasks" | "childrenOf">;

const live = (t: Task) => !t.deletedAt;

/** Whether a live child of `id` has a row in the editor's list: open (as `openChildren`) or closed. */
function rowOf(e: Tree, id: string): (t: Task) => boolean {
  const open = e.tasks.get(id)?.status === TaskStatus.BACKLOG ? (t: Task) => !isClosed(t) : isOpenTask;
  return (t) => live(t) && (open(t) || isClosed(t));
}

/**
 * The editor's subtask rows: the open and the closed children (`openChildren`, `doneChildren`) together in their
 * sibling order, as the sidebar draws them when it shows closed subtasks (owner 2026-11-24: one order in both).
 */
export function subtaskRows(e: Tree, id: string): Task[] {
  return e.childrenOf(id).filter(rowOf(e, id));
}

/**
 * Live children of a task that are open, in order: with a row (`isOpenTask`: to do or a note), or not
 * closed under a backlog parent (its backlog subtasks, the tolerated to-do ones (A9) and its notes,
 * notes spec §5.4).
 */
export function openChildren(e: Tree, id: string): Task[] {
  return subtaskRows(e, id).filter((t) => !isClosed(t));
}

/** Live closed children of a task (done and won't do), in order. */
export function doneChildren(e: Tree, id: string): Task[] {
  return subtaskRows(e, id).filter(isClosed);
}
