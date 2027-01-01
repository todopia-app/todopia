import { create } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { t as tr } from "../core/i18n";
import { EntityKind, Op, TaskStatus, type Goal, type GoalCheckin, type List, type Tag, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import type { SyncEngine } from "../sync";
import { intoBacklog } from "./backlog";
import { reopenUnderTask } from "./subtasks";
import { isClosed } from "./task";

// The trash's batches as the commands see them (M5a spec §4.3, A19-A23, ADR 0016): a batch's root,
// its container, the batch RESTORE and PURGE. Pure over the engine's batch index; titles, counts
// and day labels live in `features/trash` (its lazy chunk).

export type TrashKind = "list" | "task" | "tag" | "goal";

/** A batch's root: what `trash.restore` / `trash.purge` act on. */
export interface TrashRoot {
  kind: TrashKind;
  id: string;
  batch: string;
}

export interface BatchInfo {
  /** The single root; undefined when the batch has none or several (a corrupt or partial batch). */
  root: TrashRoot | undefined;
  /** The root's container: live (restorable), trashed (nested, A20), missing (being purged: hidden). */
  container: "live" | "trashed" | "missing";
  /** The trashed container's id when `container === "trashed"`. */
  containerId?: string;
  /**
   * The root's own row and, when `container === "trashed"`, the container's row with its kind: the store's objects
   * `batchInfo` already holds, so a reader that names them (`trashEntries`) looks nothing up again (each `engine.lists` /
   * `tasks` / `tags` read is a `SvelteMap.get`, a sizeable part of the 1 ms budget over 200 batches).
   */
  row?: List | Task | Tag | Goal;
  containerRow?: { kind: "list"; row: List } | { kind: "task"; row: Task };
  /** `deleted_at` of the root, ms (0 without a root). */
  deletedAt: number;
  /** A goal's batch holds its check-ins too (never roots). */
  rows: { lists: readonly List[]; tasks: readonly Task[]; tags: readonly Tag[]; goals: readonly Goal[]; goalCheckins: readonly GoalCheckin[] };
}

export type TrashTree = Pick<SyncEngine, "lists" | "tasks" | "tags" | "trashBatches" | "inBatch">;

const ENTITY: Record<TrashKind, EntityKind> = { list: EntityKind.LIST, task: EntityKind.TASK, tag: EntityKind.TAG, goal: EntityKind.GOAL };

export function batchInfo(e: TrashTree, batch: string): BatchInfo {
  const rows = e.inBatch(batch);
  // One pass over the rows. Store rows are `$state` proxies, where every field read costs a signal
  // read, so each row's container key is read once and its membership in the batch is an identity
  // check (`inBatch` and the maps hand out the same row objects); a second root ends the search.
  const lists = new Set<List | Task | undefined>(rows.lists);
  const tasks = rows.tasks.length > 1 ? new Set<List | Task | undefined>(rows.tasks) : undefined;
  let root: TrashRoot | undefined;
  let at: List | Task | Tag | Goal | undefined;
  let top = false;
  let container: List | Task | undefined;
  let containerIsTask = false;
  // A tag and a goal are always roots (their own batch, nothing above them); a goal's check-ins never are.
  let roots = rows.tags.length + rows.goals.length;
  if (roots === 1) {
    const g = rows.tags[0];
    const goal = rows.goals[0];
    if (g !== undefined) [root, at, top] = [{ kind: "tag", id: g.id, batch }, g, true];
    else if (goal !== undefined) [root, at, top] = [{ kind: "goal", id: goal.id, batch }, goal, true];
  }
  for (let i = 0; i < rows.lists.length && roots < 2; i++) {
    const l = rows.lists[i] as List;
    const parentId = l.parentId;
    const parent = parentId === "" ? undefined : e.lists.get(parentId);
    if (parent !== undefined && lists.has(parent)) continue;
    if (++roots === 1) [root, at, top, container] = [{ kind: "list", id: l.id, batch }, l, parentId === "", parent];
  }
  for (let i = 0; i < rows.tasks.length && roots < 2; i++) {
    const t = rows.tasks[i] as Task;
    const parentId = t.parentTaskId;
    const c = parentId ? e.tasks.get(parentId) : e.lists.get(t.listId);
    if (c !== undefined && (parentId ? tasks?.has(c) : lists.has(c))) continue;
    if (++roots === 1) [root, at, container, containerIsTask] = [{ kind: "task", id: t.id, batch }, t, c, !!parentId];
  }
  if (roots !== 1 || root === undefined || at === undefined) return { root: undefined, container: "missing", deletedAt: 0, rows };
  const deletedAt = at.deletedAt ? timestampMs(at.deletedAt) : 0;
  // A tag, a goal and a top-level list sit in nothing: live.
  if (top) return { root, container: "live", deletedAt, rows, row: at };
  if (container === undefined) return { root, container: "missing", deletedAt, rows, row: at };
  if (container.deletedAt) {
    const containerRow = containerIsTask ? { kind: "task" as const, row: container as Task } : { kind: "list" as const, row: container as List };
    return { root, container: "trashed", containerId: container.id, deletedAt, rows, row: at, containerRow };
  }
  return { root, container: "live", deletedAt, rows, row: at };
}

/** The roots of every batch whose container is live, newest first (Empty trash, A23). */
export function topRoots(e: TrashTree): TrashRoot[] {
  const out: { r: TrashRoot; at: number }[] = [];
  for (const b of e.trashBatches()) {
    const info = batchInfo(e, b);
    if (info.root !== undefined && info.container === "live") out.push({ r: info.root, at: info.deletedAt });
  }
  // Ties by batch id, newest first too (UUIDv7 ids sort by time).
  return out.sort((a, b) => b.at - a.at || (a.r.batch < b.r.batch ? 1 : a.r.batch > b.r.batch ? -1 : 0)).map((x) => x.r);
}

/** Whether some batch's container is a row of `batch` (the purge confirm's "and what was deleted from it before", A22). */
export function hasNested(e: TrashTree, batch: string): boolean {
  const rows = e.inBatch(batch);
  const ids = new Set<string>([...rows.lists.map((l) => l.id), ...rows.tasks.map((t) => t.id)]);
  if (ids.size === 0) return false;
  for (const b of e.trashBatches()) {
    if (b === batch) continue;
    const info = batchInfo(e, b);
    if (info.container === "trashed" && info.containerId !== undefined && ids.has(info.containerId)) return true;
  }
  return false;
}

/** The root's name for the commands' texts: "Untitled list" / "Untitled task" when empty. */
export function rootName(e: Pick<SyncEngine, "lists" | "tasks" | "tags" | "goalRow">, r: TrashRoot): string {
  if (r.kind === "list") return e.lists.get(r.id)?.name || tr("Untitled list");
  if (r.kind === "task") return e.tasks.get(r.id)?.title || tr("Untitled task");
  if (r.kind === "goal") return e.goalRow(r.id)?.title || tr("Untitled goal");
  return e.tags.get(r.id)?.name || tr("Untitled tag");
}

/** Whether `r` is its batch's single root (any container). */
export function isBatchRoot(e: TrashTree, r: TrashRoot): boolean {
  const root = batchInfo(e, r.batch).root;
  return root !== undefined && root.kind === r.kind && root.id === r.id;
}

/**
 * The batch RESTORE of a root (the engine shows the whole batch at once, ADR 0016), plus for an open
 * task the reopening of a closed parent chain (A21, the M2c rule of `task.create` and the moves; a closed
 * root, done or won't do, reopens nothing: Won't do 2026-11-22); an
 * open task that lands under a backlog parent, as that parent is once the chain reopens, goes back
 * into the backlog with the batch's open rows, its subtree (A9, C2); a note among them, the root
 * included, stays a note, and a note root reopens no done parent chain (notes spec §5.4: a note under a
 * done parent is a valid state). `null` when `r` is not its batch's root or its container
 * is not live (A20).
 */
export function restoreStep(e: TrashTree & Pick<SyncEngine, "childrenOf">, r: TrashRoot): Mutation[] | null {
  const info = batchInfo(e, r.batch);
  if (info.root === undefined || info.root.kind !== r.kind || info.root.id !== r.id || info.container !== "live") return null;
  const out = [create(MutationSchema, { clientMutId: "", id: r.id, entity: ENTITY[r.kind], op: Op.RESTORE, trashBatchId: r.batch })];
  const t = r.kind === "task" ? e.tasks.get(r.id) : undefined;
  if (t === undefined || isClosed(t)) return out;
  const up = reopenUnderTask(e, t, t.parentTaskId || null); // a note reopens nothing (notes spec §5.4)
  out.push(...up.mutations);
  if (up.status === TaskStatus.BACKLOG && t.status !== TaskStatus.BACKLOG) {
    // The batch is the root's trashed subtree: the root first, then its rows that are to do (not done,
    // backlog or a note).
    for (const c of [t, ...info.rows.tasks.filter((x) => x.id !== t.id)]) {
      if (c.status === TaskStatus.TODO) out.push(intoBacklog(c));
    }
  }
  return out;
}

/** The batch PURGE of a root (ADR 0016): the server deletes the batch and what is nested in it. */
export function purgeBatch(r: TrashRoot): Mutation {
  return create(MutationSchema, { clientMutId: "", id: r.id, entity: ENTITY[r.kind], op: Op.PURGE, trashBatchId: r.batch });
}
