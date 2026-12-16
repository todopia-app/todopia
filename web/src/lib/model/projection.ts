import { EntityKind, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { compareOrder } from "../core/order";
import { rebase, type SyncEngine } from "../sync";

// The step projection (multi-selection plan R5, F2): the task reads of an engine with the step built
// so far laid over them. A bulk command computes its mutations item by item, and item n + 1 must see
// what item n wrote (a move to the end of a list, a copy created after the previous copy), so each
// item's mutations are `add`ed here and the next reads go through the overlay. The base is never
// touched; the overlay is `sync`'s `rebase` of the base row (or of nothing, for a CREATE) with the
// mutations of that row, computed lazily on the first read after an `add`. Only task mutations
// overlay: `lists`, `goals`, `tags` and `tagsOf` pass through (a set step never reads a link or a list it wrote).

/** What the per-item helpers of a set step read: `ctx.engine` for a single item, a `Projection` for a set. */
export type TaskRepo = Pick<SyncEngine, "tasks" | "lists" | "goals" | "tasksIn" | "childrenOf" | "tagsOf" | "tags">;

export interface Projection extends TaskRepo {
  /** Lay mutations over the reads, in order. */
  add(mutations: readonly Mutation[]): void;
  /** Every mutation added so far, in order. */
  readonly mutations: readonly Mutation[];
}

export function project(base: TaskRepo): Projection {
  const added: Mutation[] = [];
  // The task mutations of each row they touch, and the row they make (undefined = purged / never existed).
  const overlay = new Map<string, Mutation[]>();
  const rows = new Map<string, Task | undefined>();
  // The ids touched, in the order of the adds: each index key reads on from where it stopped.
  const touched: string[] = [];

  const rowOf = (id: string): Task | undefined => {
    if (!rows.has(id)) rows.set(id, rebase(base.tasks.get(id), overlay.get(id)!) as Task | undefined);
    return rows.get(id);
  };
  /** The row as the projection shows it: the overlay's when the row has one, the base's otherwise. */
  const read = (id: string): Task | undefined => (overlay.has(id) ? rowOf(id) : base.tasks.get(id));

  // One index key's rows as the projection shows them (`rows`, a new array whenever it changed, never the
  // base's own once changed), and the row each overlaid id was last applied as (`seen`; absent = the base's).
  // The base's read is taken once per key: the base does not change during a step (it is synchronous), and
  // the engine sorts the whole index on every `tasksIn` / `childrenOf`.
  interface Keyed {
    rows: readonly Task[];
    seen: Map<string, Task | undefined>;
    /** How much of `touched` is applied to `rows`. */
    cursor: number;
  }
  const keyed = new Map<string, Keyed>();

  // The position of the first row not before `t` in `compareOrder` (rows are sorted).
  const lowerBound = (rows: readonly Task[], t: Task): number => {
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (compareOrder(rows[mid]!, t) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  /**
   * The rows of an index key in `compareOrder`: the base's rows, those the overlay touched replaced by
   * their projected row (or dropped when it no longer has the key), plus every overlaid row that now
   * has it (created, or moved in by an UPDATE). Only the ids whose row changed since the last read are
   * applied, each by a binary search and a splice into a copy (O(adds since the last read) to find them, never a sort
   * or a pass over the index); the previous array itself when nothing changed (the base's own when
   * no overlaid row touches the key). F2.
   */
  const indexed = (key: string, read: () => readonly Task[], has: (t: Task) => boolean): readonly Task[] => {
    let k = keyed.get(key);
    if (k === undefined) keyed.set(key, (k = { rows: read(), seen: new Map(), cursor: 0 }));
    let next: Task[] | undefined;
    for (; k.cursor < touched.length; k.cursor++) {
      const id = touched[k.cursor]!;
      const now = rowOf(id);
      if (k.seen.has(id) && k.seen.get(id) === now) continue;
      const before = k.seen.has(id) ? k.seen.get(id) : base.tasks.get(id);
      next ??= k.rows.slice();
      if (before !== undefined && has(before)) {
        let at = lowerBound(next, before);
        if (next[at]?.id !== before.id) at = next.findIndex((t) => t.id === id);
        if (at >= 0) next.splice(at, 1);
      }
      if (now !== undefined && has(now)) next.splice(lowerBound(next, now), 0, now);
      k.seen.set(id, now);
    }
    if (next !== undefined) k.rows = next;
    return k.rows;
  };

  const view: ReadonlyMap<string, Task> = {
    get: read,
    has: (id) => read(id) !== undefined,
    get size() {
      let n = base.tasks.size;
      for (const id of overlay.keys()) n += (rowOf(id) === undefined ? 0 : 1) - (base.tasks.has(id) ? 1 : 0);
      return n;
    },
    *entries(): Generator<[string, Task], undefined> {
      for (const id of base.tasks.keys()) {
        const t = read(id);
        if (t !== undefined) yield [id, t] as [string, Task];
      }
      for (const id of overlay.keys()) {
        if (base.tasks.has(id)) continue;
        const t = rowOf(id);
        if (t !== undefined) yield [id, t] as [string, Task];
      }
    },
    *keys(): Generator<string, undefined> {
      for (const [id] of view.entries()) yield id;
    },
    *values(): Generator<Task, undefined> {
      for (const [, t] of view.entries()) yield t;
    },
    forEach(fn) {
      for (const [id, t] of view.entries()) fn(t, id, view);
    },
    [Symbol.iterator]: () => view.entries(),
  };

  return {
    tasks: view,
    lists: base.lists,
    goals: base.goals,
    tags: base.tags,
    tagsOf: (id) => base.tagsOf(id),
    tasksIn: (listId) => indexed(`l:${listId}`, () => base.tasksIn(listId), (t) => t.listId === listId),
    childrenOf: (taskId) => indexed(`p:${taskId}`, () => base.childrenOf(taskId), (t) => t.parentTaskId === taskId),
    add(mutations) {
      for (const m of mutations) {
        added.push(m);
        if (m.entity !== EntityKind.TASK) continue;
        touched.push(m.id);
        const list = overlay.get(m.id);
        if (list) list.push(m);
        else overlay.set(m.id, [m]);
        rows.delete(m.id);
      }
    },
    get mutations() {
      return added;
    },
  };
}
