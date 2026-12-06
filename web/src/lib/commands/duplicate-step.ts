import { uuidv7 } from "../core/id";
import type { Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { copyTags, copyTree, insertKey } from "../model/duplicate";
import { groupAt, headerDropKeys, headerPlacer, setHeaderKey, type HeaderClock } from "../model/header-order";
import { project } from "../model/projection";
import type { ReminderDefaults } from "../model/reminders";
import type { Schedule } from "../model/schedule";
import { placeable } from "../model/sidebar";
import { reopenUnderTask } from "../model/subtasks";
import { liveTagsOf } from "../model/tag";
import { siblingsOf } from "../model/task";
import type { Mutation, SyncEngine } from "../sync";
import type { CopyTarget } from "./types";

// The copy step of duplicate tasks (spec 2026-11-19 §4, §5.2, §6; plan R3, R4), a lazy chunk of its own
// (`assets/duplicate-[hash].js`, O1 = B, pre-flight F1): the shell keeps `task.duplicate`'s plan, titles,
// `when` and key, and loads this module through `duplicate-chunk.ts` (preloaded at idle) before its
// internal `task.copy` runs. It imports nothing of `defs/` (which loads it: a cycle), only `model`.

/**
 * An item to copy: the live task, the occurrence it acts at (a series), the copy's schedule, the
 * original's schedule now (the occurrence's; a header placement compares start days) and, for a Tag-mode
 * drop, the source row's tag (`undefined`: the target's `from`).
 */
export interface CopyStepItem {
  t: Task;
  occurrence?: string;
  schedule: Schedule;
  current: Schedule;
  from?: string | null;
}

/** A copied item: its copy's id and `ids`, every original of its subtree → its copy. */
export interface CopiedRoot<I extends CopyStepItem = CopyStepItem> {
  item: I;
  copy: string;
  ids: ReadonlyMap<string, string>;
}

/**
 * What the step reads besides the items: the user's default reminders, the drop's target (none: the plain
 * forms), the header's clock, the sidebar's filters (a `task-move` index counts the rows it shows, `placeable`),
 * whether a calendar drop is a set's (`group`: its bars that change start day take their new group's end,
 * F3; a lone copy keeps the original's key, spec §4.2) and the own schedules of selected descendants of
 * the copied roots (`copyTree`'s `schedules`, T3 ruling I1).
 */
export interface CopyStepOptions {
  defaults: ReminderDefaults;
  to?: CopyTarget;
  clock: HeaderClock;
  /** The sidebar's "hide scheduled", the synced "hide notes" and "hide completed subtasks": what a `task-move` index counts. */
  hideScheduled: boolean;
  hideNotes: boolean;
  hideCompletedSubtasks: boolean;
  group?: boolean;
  schedules?: ReadonlyMap<string, Schedule>;
}

/**
 * The copy step on a projection of `e`, each copy with its whole live subtree (`copyTree`), the done parent
 * chain above reopened first (ADR 0006: a rebalance when the keys run out). Where each copy goes is the
 * move's (spec §4.1, R4): without `to` or for a calendar, priority or tag drop right after its original
 * among its live siblings — or after the copy of it placed last, so a series' occurrences, taken in date
 * order, give copies in date order; for `task-move` consecutively, in the items' order, before its `before`
 * row, else before the row the sidebar shows at `index` with the originals counted (they stay), or at the end. A priority drop sets the
 * copies' priority, a tag drop applies the move's retag to their tags; a calendar copy's header key is the
 * place's (`header`, one item), in a set drop the end of its new start group when it changes start day
 * (F3, `stay`), else the original's.
 * The originals are never written, but for a rebalance's sibling keys, the reopened chain and the keys a
 * header place materializes above it (ADR 0021).
 */
export function duplicateStep<I extends CopyStepItem>(e: SyncEngine, items: readonly I[], o: CopyStepOptions): { mutations: readonly Mutation[]; roots: CopiedRoot<I>[] } {
  const p = project(e);
  const to = o.to;
  const move = to?.kind === "task-move" ? to : undefined;
  const at = to?.kind === "calendar" && to.header !== undefined && items.length === 1 ? to.header : undefined;
  const place = to?.kind === "calendar" && at === undefined && o.group ? headerPlacer(e, o.clock, items.map((i) => ({ ...i, next: i.schedule })), { stay: true }) : undefined;
  // The row the copies go before: the move's `before` (the task editor's subtask list, `null` the end), else counted
  // among the rows the sidebar shows with the originals (spec §6.3; closed subtasks shown count, as `task.move`'s).
  const before =
    move &&
    (move.before !== undefined
      ? (move.before ?? undefined)
      : siblingsOf(e, move.listId, move.parentTaskId).filter(placeable(e, o, move.parentTaskId))[move.index]?.id);
  const last = new Map<string, string>();
  const roots: CopiedRoot<I>[] = [];
  const first = new Map<string, number>();
  items.forEach((i, n) => first.has(i.t.id) || first.set(i.t.id, n));
  const byOccurrence = (x: I, y: I) => {
    const a = x.occurrence ?? "";
    const b = y.occurrence ?? "";
    return a < b ? -1 : a > b ? 1 : 0;
  };
  const ordered = [...items].sort((x, y) => first.get(x.t.id)! - first.get(y.t.id)! || byOccurrence(x, y));
  // The live siblings of each place a copy goes to, read once and kept up to date as the copies are placed:
  // a set of 200 over a long list would otherwise filter and search the whole list per item (spec §11 budget).
  const spots = new Map<string, Task[]>();
  const indexOf = (siblings: readonly Task[], id: string) => {
    const row = p.tasks.get(id);
    const i = row === undefined ? -1 : siblings.indexOf(row);
    return i >= 0 ? i : siblings.findIndex((x) => x.id === id);
  };
  for (const item of ordered) {
    const t = p.tasks.get(item.t.id)!;
    const listId = move?.listId ?? t.listId;
    const parentId = move ? move.parentTaskId : t.parentTaskId || null;
    const spot = `${listId}/${parentId ?? ""}`;
    let siblings = spots.get(spot) ?? siblingsOf(p, listId, parentId);
    spots.set(spot, siblings);
    const indexIn = (rows: readonly Task[]) => (move ? (before === undefined ? rows.length : indexOf(rows, before)) : indexOf(rows, last.get(t.id) ?? t.id) + 1);
    let index = Math.max(0, indexIn(siblings)); // a row not found (-1) puts the copy first, as `keyForDrop` clamps
    const up = reopenUnderTask(p, t, parentId); // a note copy reopens nothing (notes spec §5.4)
    const id = uuidv7();
    // The neighbours decide a plain key; only a rebalance (ADR 0006) needs the whole, fresh, set.
    const near = siblings.slice(Math.max(0, index - 1), index + 1);
    let key = insertKey(near, id, Math.min(index, 1));
    if (key.rebalance.length > 0) {
      siblings = siblingsOf(p, listId, parentId);
      index = Math.max(0, indexIn(siblings));
      key = insertKey(siblings, id, index);
      spots.delete(spot);
    }
    const writes = at && headerDropKeys(groupAt(e, at.day, o.clock), id, at.after)!;
    const h = place?.({ ...item, next: item.schedule }, id);
    const copy = copyTree(
      p,
      t,
      {
        id,
        listId,
        parentId,
        sortKey: key.sortKey,
        schedule: item.schedule,
        under: up.status,
        priority: to?.kind === "task-priority" ? to.priority : undefined,
        tagIds:
          to?.kind === "task-retag"
            ? copyTags(
                liveTagsOf(p, t.id).map((g) => g.id),
                { from: item.from !== undefined ? item.from : to.from, to: to.to },
              )
            : undefined,
        headerSortKey: writes ? writes.get(id) : h?.key,
        schedules: o.schedules,
      },
      o.defaults,
    );
    writes?.delete(id);
    p.add([...up.mutations, ...key.rebalance, ...copy.mutations, ...[...(writes ?? [])].map(([x, k]) => setHeaderKey(p.tasks.get(x)!, k))]);
    if (h) p.add(h.done(p, id));
    spots.get(spot)?.splice(index, 0, p.tasks.get(id)!);
    last.set(t.id, id);
    roots.push({ item, copy: id, ids: copy.ids });
  }
  return { mutations: p.mutations, roots };
}
