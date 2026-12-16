import { TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import type { SyncEngine } from "../sync";
import { intoBacklog, isScheduled, openStatusUnder } from "./backlog";
import { stampedGoal } from "./goal";
import { listTreeOrder } from "./sidebar";
import { closeTask, isClosed, isNote, linkGoal, setDone, setTaskList, trashTask, type ClosedStatus } from "./task";
import { inboxId } from "./tasks";

// Subtask completion rules (M2c spec §2, §5.1), pure over the engine. They only compute the
// mutations; the commands put them in one undo step. Engine reads include trashed rows, so every
// walk skips them (and never writes one). "Open" (`isOpenTask`) is a task with a row (to do or a note) wherever
// rows are shown or ordered; the sweeps here (`closeTree`, the reopen guards) use "not closed" (`isClosed`:
// done or won't do, Won't do 2026-11-22), so a closed subtask keeps its own closed status. A note
// subtask follows its parent and keeps being a note (notes spec §5.4): no sweep writes its status.
// Under a backlog parent the backlog's rule applies (M5a A9, `model/backlog`): its open children are
// the not-closed ones, and a task reopened there reopens as backlog.

type Tree = Pick<SyncEngine, "tasks" | "childrenOf">;

const live = (t: Task) => !t.deletedAt;

/**
 * The task's mutation to the closed `status` plus one for every open (to-do, backlog) live descendant,
 * parents before children. A trashed task's subtree is skipped; a closed task's is not (an open child of
 * a closed parent can arrive from another device). A closed descendant keeps its own status (completing
 * a parent leaves a won't-do subtask won't do, Won't do 2026-11-22); a note descendant is skipped (it
 * stays a note, notes spec §5.4); the open subtasks of either close.
 */
export function closeTree(e: Tree, t: Task, status: ClosedStatus): Mutation[] {
  const out = [closeTask(t, status)];
  const seen = new Set([t.id]);
  const walk = (id: string) => {
    for (const c of e.childrenOf(id)) {
      if (!live(c) || seen.has(c.id)) continue;
      seen.add(c.id);
      const s = c.status;
      if (s === TaskStatus.TODO || s === TaskStatus.BACKLOG) out.push(closeTask(c, status));
      walk(c.id);
    }
  };
  walk(t.id);
  return out;
}

/** The UPDATE that reopens a task as `status`: to-do (status only), or backlog (`model/backlog`'s `intoBacklog`, the date cleared). */
const reopen = (t: Task, status: TaskStatus) => (status === TaskStatus.TODO ? setDone(t, false) : intoBacklog(t));

/**
 * The reopen of the parent chain: one UPDATE for the parent and every ancestor above it that is
 * closed (done or won't do, `isClosed`), nearest first, and the parent as it is once they apply (its
 * status). Each reopened task takes `openStatusUnder` its own parent as it will be, so a closed chain
 * under a backlog ancestor reopens as backlog throughout (A9), under anything else as to-do; `backlog`
 * reopens the run of undated closed ancestors right above the task as backlog (C1: a reopen in the
 * backlog panel); from the first open or dated ancestor up the usual rule applies, so a date is kept.
 * The walk goes past open ancestors.
 */
function reopenUp(
  e: Pick<SyncEngine, "tasks">,
  parentId: string | null,
  backlog = false,
): { out: Mutation[]; parent: Pick<Task, "status"> | undefined } {
  const chain: Task[] = []; // nearest first
  const seen = new Set<string>();
  for (let cur = parentId ? e.tasks.get(parentId) : undefined; cur && !seen.has(cur.id); ) {
    seen.add(cur.id);
    chain.push(cur);
    cur = cur.parentTaskId ? e.tasks.get(cur.parentTaskId) : undefined;
  }
  // `backlog` forces only the undated closed run right above the task (chain[0 .. forced)); from the
  // first open or dated ancestor up the usual rule (a dated one keeps its day).
  const reopens = (t: Task) => live(t) && isClosed(t);
  const stop = chain.findIndex((t) => !reopens(t) || isScheduled(t));
  const forced = !backlog ? 0 : stop < 0 ? chain.length : stop;
  // From the top down, so each task knows its parent as it will be after the reopen.
  const out: Mutation[] = [];
  let above: Pick<Task, "status"> | undefined;
  for (let i = chain.length - 1; i >= 0; i--) {
    const cur = chain[i] as Task;
    if (reopens(cur)) {
      const status = i < forced ? TaskStatus.BACKLOG : openStatusUnder(above);
      out.push(reopen(cur, status));
      above = { status };
    } else {
      above = cur;
    }
  }
  return { out: out.reverse(), parent: above };
}

/**
 * The reopen mutations for a parent and every ancestor above it that is closed (none for an open chain or
 * no parent), nearest first, plus the status an open child of `parentId` takes once they apply
 * (`openStatusUnder` the parent as it will be; to-do without a parent): a new or moved child under a
 * closed parent whose grandparent is backlog is backlog too (A9, C2).
 */
export function reopenUnder(e: Pick<SyncEngine, "tasks">, parentId: string | null): { mutations: Mutation[]; status: TaskStatus.TODO | TaskStatus.BACKLOG } {
  const up = reopenUp(e, parentId);
  return { mutations: up.out, status: openStatusUnder(up.parent) };
}

/**
 * `reopenUnder` for the task that lands under `parentId`: a note reopens nothing (a note under a closed parent
 * is a valid state, notes spec §5.4) and takes the status answer of the parent as it is; any other task reopens
 * the closed chain above it.
 */
export function reopenUnderTask(e: Pick<SyncEngine, "tasks">, t: Pick<Task, "status">, parentId: string | null): { mutations: Mutation[]; status: TaskStatus.TODO | TaskStatus.BACKLOG } {
  return isNote(t) ? { mutations: [], status: openStatusUnder(parentId ? e.tasks.get(parentId) : undefined) } : reopenUnder(e, parentId);
}

/**
 * The task's reopen mutation (backlog under a backlog parent, `openStatusUnder`) plus one for every
 * closed ancestor, nearest first. `backlog: true` (C1: unchecking in the backlog panel keeps the task
 * there; the caller passes it for an undated task only) reopens the run of undated closed ancestors
 * right above it as backlog, and the task as backlog unless its parent, as it will be, is an open
 * to-do task (then to-do, `openStatusUnder`); from the first open or dated ancestor up the usual rule.
 */
export function reopenChain(e: Pick<SyncEngine, "tasks">, t: Task, o: { backlog?: boolean } = {}): Mutation[] {
  const backlog = o.backlog ?? false;
  const up = reopenUp(e, t.parentTaskId || null, backlog);
  const status = backlog && up.parent?.status !== TaskStatus.TODO ? TaskStatus.BACKLOG : openStatusUnder(up.parent);
  return [reopen(t, status), ...up.out];
}

/**
 * One `list_id` UPDATE per live descendant of the task whose list is not `listId`, parents
 * first. The server cascades a parent's list move to its live subtasks; the optimistic view only
 * applies the parent's own mutation, so the commands that move a task to another list append
 * these in the same step to keep the local view right (also offline).
 */
export function subtreeListMoves(e: Pick<SyncEngine, "childrenOf" | "lists" | "goals">, id: string, listId: string): Mutation[] {
  const out: Mutation[] = [];
  const seen = new Set([id]);
  const walk = (parent: string) => {
    for (const c of e.childrenOf(parent)) {
      if (c.deletedAt || seen.has(c.id)) continue;
      seen.add(c.id);
      if (c.listId !== listId) {
        // A subtask without a live goal takes its new list's (ADR 0076), as its parent does: a link of its own.
        const g = stampedGoal(e, c, listId);
        out.push(setTaskList(c, listId), ...(g === undefined ? [] : [linkGoal(c, g)]));
      }
      walk(c.id);
    }
  };
  walk(id);
  return out;
}

/**
 * One task DELETE per live descendant of the task, parents first, trashed subtrees skipped. The
 * server cascades a task's DELETE to its live subtasks (into the same batch); the live demo has no
 * server (ADR 0042), so its delete steps append these to trash the subtree locally. Never sent to
 * the server: a DELETE of a row its cascade already trashed is rejected.
 */
export function subtreeTrash(e: Pick<SyncEngine, "childrenOf">, id: string): Mutation[] {
  const out: Mutation[] = [];
  const seen = new Set([id]);
  const walk = (parent: string) => {
    for (const c of e.childrenOf(parent)) {
      if (c.deletedAt || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(trashTask(c));
      walk(c.id);
    }
  };
  walk(id);
  return out;
}

/**
 * The ids with every task that has an ancestor among the `covers` ids (default: the ids themselves)
 * left out (a selected task's subtree is acted on as a whole, multi-selection D4), input order kept,
 * each id once. An id the store does not know stays (nothing says it hangs under another).
 */
export function topmost(e: Pick<SyncEngine, "tasks">, ids: readonly string[], covers: ReadonlySet<string> = new Set(ids)): string[] {
  const out: string[] = [];
  for (const id of new Set(ids)) {
    const seen = new Set([id]);
    let covered = false;
    for (let p = e.tasks.get(id)?.parentTaskId; p && !seen.has(p); p = e.tasks.get(p)?.parentTaskId) {
      if (covers.has(p)) {
        covered = true;
        break;
      }
      seen.add(p);
    }
    if (!covered) out.push(id);
  }
  return out;
}

/**
 * The ids in the order the sidebar reads them: lists in sidebar order (Inbox first, then depth-first),
 * within a list depth-first by sort key. An id the store does not know is left out and an id once.
 * A task that cannot be reached from the top of its list (a broken chain, a trashed list) comes
 * last, input order kept.
 */
export function treeOrder(
  e: Pick<SyncEngine, "tasks" | "lists" | "listsIn" | "childrenOf" | "tasksIn">,
  ids: readonly string[],
): string[] {
  const wanted = new Set(ids.filter((id) => e.tasks.has(id)));
  const out: string[] = [];
  const done = new Set<string>();
  const visit = (id: string) => {
    done.add(id);
    if (wanted.has(id)) out.push(id);
    for (const c of e.childrenOf(id)) if (!done.has(c.id)) visit(c.id);
  };
  // The lists to walk: those of the tops of the wanted tasks (a subtask's own list may lag its parent's).
  const listIds = new Set<string>();
  for (const id of wanted) {
    const seen = new Set([id]);
    let top = e.tasks.get(id)!;
    for (let p = e.tasks.get(top.parentTaskId); p && !seen.has(p.id); p = e.tasks.get(top.parentTaskId)) {
      seen.add(p.id);
      top = p;
    }
    listIds.add(top.listId);
  }
  for (const listId of listTreeOrder(e, inboxId(e))) {
    if (!listIds.has(listId)) continue;
    for (const t of e.tasksIn(listId)) if (!t.parentTaskId && !done.has(t.id)) visit(t.id);
  }
  for (const id of wanted) if (!done.has(id)) out.push(id);
  return out;
}
