import { keyBetween } from "../core/order";
import type { Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { epochDayOfIso, wallClock } from "../core/time";
import type { SyncEngine } from "../sync";
import { calendarSeries, dayItems, headerOrder, occurrenceItems, type HeaderItem } from "./calendar";
import { keyForDrop, type Keyed } from "./order";
import type { TaskRepo } from "./projection";
import { currentOccurrence } from "./repeat";
import type { Schedule } from "./schedule";
import { updateTask } from "./task-update";

// The header order (spec 2026-11-18 §5.3-5.4, ADR 0021), pure: a start group is the header bars
// that start on one day; a reorder happens inside one group and writes `header_sort_key`s.

/**
 * The start group of `day`: the header items (the day's own and its virtual occurrences, as the
 * calendar draws them on that day of `zone`) whose `from` is `day`, in `headerOrder`. Read from the
 * model, never from rendered lanes. `todayIn` as `occurrenceItems`'.
 */
export function startGroup(engine: SyncEngine, day: number, zone: string, todayIn: (zone: string) => number): HeaderItem[] {
  const own = dayItems(engine, day, zone).header;
  const virtual = occurrenceItems(calendarSeries(engine.repeatingTasks()), day, zone, todayIn).header;
  return [...own, ...virtual].filter((i) => i.from === day).sort(headerOrder);
}

/**
 * The header keys a drop writes (task id → key): `moved` (a task id, in the group or not yet: a copy
 * to be created) stands directly below the bar of task `after` (`null`: the top; an `after` not in the
 * group: the bottom). The group's unkeyed bars ABOVE the drop get keys after the last keyed one, in
 * their order, so the group reads exactly as dropped (the materialization of ADR 0021); unkeyed bars
 * below it stay unkeyed (they already sort after every keyed bar), so a series bar there keeps its
 * other days as they were. Keyed bars keep theirs unless `keyForDrop` rebalances the group (ADR 0006).
 * `null` when the bar is already there.
 */
export function headerDropKeys(group: readonly HeaderItem[], moved: string, after: string | null): Map<string, string> | null {
  let last: string | null = null;
  const unkeyed = new Map<string, string>();
  const keyed: Keyed[] = group.map((i) => {
    if (i.key !== undefined) return { id: i.task, sortKey: (last = i.key) };
    last = keyBetween(last, null);
    unkeyed.set(i.task, last);
    return { id: i.task, sortKey: last };
  });
  const others = keyed.filter((k) => k.id !== moved);
  const found = after === null ? -1 : others.findIndex((k) => k.id === after);
  const index = after === null ? 0 : found < 0 ? others.length : found + 1;
  // Among the others, the moved bar stands at its own index in the group: there already.
  if (keyed.findIndex((k) => k.id === moved) === index) return null;
  const drop = keyForDrop(keyed, moved, index);
  const out = new Map<string, string>();
  for (const k of others.slice(0, index)) {
    const key = unkeyed.get(k.id);
    if (key !== undefined) out.set(k.id, key);
  }
  if (drop.kind === "rebalance") for (const c of drop.changed) out.set(c.id, c.sortKey);
  out.set(moved, drop.sortKey);
  return out;
}

/** One UPDATE of a task's header key. */
export function setHeaderKey(t: Task, key: string): Mutation {
  return updateTask(t, { headerSortKey: key }, ["header_sort_key"]);
}

/** The clock a header placement reads: the device's zone and the instant "now" (ms), each zone's today from it. */
export interface HeaderClock {
  zone: string;
  now: number;
}

/** `startGroup` of `day` on `c` (ADR 0021). */
export function groupAt(engine: SyncEngine, day: number, c: HeaderClock): HeaderItem[] {
  return startGroup(engine, day, c.zone, (tz) => wallClock(c.now, tz).day);
}

/** The start day of a schedule in `zone` (a header bar's `from`); undefined without a date. */
export function startDayOf(s: Schedule, zone: string): number | undefined {
  if (s.kind === "allDay") return epochDayOfIso(s.start);
  if (s.kind === "timed") return wallClock(s.startAt.epochMilliseconds, zone).day;
  return undefined;
}

/** The start day of a schedule drawn as a header bar in `zone` (all-day, or timed across a local midnight); undefined otherwise. */
export function barDay(s: Schedule, zone: string): number | undefined {
  const day = startDayOf(s, zone);
  return s.kind !== "timed" || wallClock(Math.max(s.endAt.epochMilliseconds - 1, s.startAt.epochMilliseconds), zone).day !== day ? day : undefined;
}

/** A row a set step re-dates: the task, the occurrence it acts at (a series), its schedule now and the next. */
export interface HeaderPlaced {
  t: Task;
  occurrence?: string;
  current: Schedule;
  next: Schedule;
}

/**
 * F3 (multi-selection spec §6.1, ADR 0021): a set step's bars that change start day go each to the end of
 * its new start group, in step order — the group as the store has it without the step's leaving items
 * (`stay`: none leaves, the originals of copies stay put; duplicate tasks plan R4), plus the bars placed
 * before. `place(i, id)`: the key of task `id` (the task, or the copy about to be created) and
 * `done(e, holder)`, called once the row's mutation exists: it enters `holder` (the copy, or the series
 * itself at its last occurrence) in the group and returns the UPDATEs of the other keys `headerDropKeys`
 * writes (a first reorder's keying, a rebalance). A placement whose step is null is dropped, so no
 * phantom id ever reaches a later rebalance. Undefined for a row that stays on its start day or is no bar.
 */
export function headerPlacer(engine: SyncEngine, c: HeaderClock, items: readonly HeaderPlaced[], o: { stay?: boolean } = {}) {
  const leaving = o.stay ? [] : items.filter((i) => startDayOf(i.current, c.zone) !== startDayOf(i.next, c.zone));
  const gone = (h: HeaderItem) =>
    leaving.some((i) => i.t.id === h.task && (h.virtual ? h.occ === i.occurrence : i.occurrence === undefined || i.occurrence === currentOccurrence(i.t)));
  const groups = new Map<number, HeaderItem[]>();
  return (i: HeaderPlaced, id: string): { key: string; done(e: TaskRepo, holder: string): Mutation[] } | undefined => {
    const day = barDay(i.next, c.zone);
    if (day === undefined || day === startDayOf(i.current, c.zone)) return undefined;
    let group = groups.get(day);
    if (group === undefined) groups.set(day, (group = groupAt(engine, day, c).filter((h) => !gone(h)).map((h) => ({ ...h }))));
    const writes = headerDropKeys(group, id, group.at(-1)?.task ?? null)!;
    const key = writes.get(id)!;
    writes.delete(id);
    return {
      key,
      done: (e, holder) => {
        // A key written here holds in every group its task is in (a series' bars on other days).
        for (const g of groups.values()) for (const h of g) h.key = writes.get(h.task) ?? h.key;
        group.push({ id: holder, task: holder, from: day, to: day, done: false, wontDo: false, key });
        return [...writes].map(([t, k]) => setHeaderKey(e.tasks.get(t)!, k));
      },
    };
  };
}
