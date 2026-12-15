import { ScheduleKind, TaskStatus, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, dateOfEpochDay, epochDayOf, epochDayOfIso, isoOfEpochDay, wallClock } from "../core/time";
import type { SyncEngine } from "../sync";
import { futureOccurrences, occurrenceSchedule, seriesOf, type Series } from "./repeat";
import { daysOf, wallOf, type Schedule, type Timed } from "./schedule";

// Calendar items and their layout (M3a spec §5.4), pure. Days are epoch days (integers since
// 1970-01-01) and times are minutes of the wall clock of the zone the calendar is shown in, so
// the hot path does integer arithmetic and calls Temporal (through `core/time`) only for the
// wall clock of a task that is on screen. M5b (spec §4.3, ADR 0017): an item is a task or one
// occurrence of a repeating task; its `id` is the item key (`itemKey`): the task id, or
// `<task id>/<YYYY-MM-DD>` for a virtual occurrence (a later rule date, computed, never stored).

/** A timed card of one day; `endMin` is 1440 for a task that ends at local midnight. */
export interface GridItem {
  /** The item key (`itemKey`): the task id, or `<task id>/<YYYY-MM-DD>` for a virtual occurrence. */
  id: string;
  /** The task (the series for an occurrence). */
  task: string;
  /** Due-mode series items (the current occurrence and virtual ones): the occurrence's date on the series' wall clock. */
  occ?: string;
  /** A virtual occurrence (drawn faded). */
  virtual?: true;
  startMin: number;
  endMin: number;
  /** Done (a won't-do task is not: Won't do 2026-11-22). */
  done: boolean;
  /** Won't do (closed without being done, Won't do 2026-11-22); `done` is false then. */
  wontDo: boolean;
  /** An external calendar's event (ADR 0045): `task` (and `id`) hold the event id; never done, never dragged. */
  event?: true;
}

/**
 * A header bar: `from` and `to` are epoch days, inclusive and not clipped; `startMin` only for a timed bar;
 * `key` the task's (a virtual occurrence's series') `headerSortKey`, absent when empty (ADR 0021). Keys as `GridItem`.
 */
export interface HeaderItem {
  id: string;
  task: string;
  occ?: string;
  virtual?: true;
  from: number;
  to: number;
  startMin?: number;
  key?: string;
  done: boolean;
  wontDo: boolean;
  /** An external calendar's event (ADR 0045), as `GridItem.event`. */
  event?: true;
}

/** The key of an item for a task and an occurrence date: only a `virtual` item gets the date suffix (ADR 0017). */
export function itemKey(task: string, occ?: string, virtual?: boolean): string {
  return virtual && occ !== undefined ? `${task}/${occ}` : task;
}

/** The task and (a virtual item's) occurrence date an item key names: `itemKey`'s inverse (task ids hold no `/`). */
export function parseItemKey(key: string): { task: string; occ?: string } {
  const at = key.indexOf("/");
  return at < 0 ? { task: key } : { task: key.slice(0, at), occ: key.slice(at + 1) };
}

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
/** The card's minimum height in minutes: layout packs a shorter task as this long (and the card is drawn so). */
export const MIN_PACK_MIN = 15;

/** The schedule fields a task and an external event share (ADR 0045). */
export type ScheduleFields = Pick<Task, "scheduleKind" | "startDate" | "endDate" | "startAt" | "endAt">;

/** Whole milliseconds, rounded down; the instants of a task are minute-aligned in practice. */
function startMsOf(t: ScheduleFields): number {
  return Number(t.startAt!.seconds) * 1000 + Math.floor(t.startAt!.nanos / 1e6);
}

/** Whole milliseconds, rounded up, so an end 1 µs past midnight is not an end at midnight. */
function endMsOf(t: ScheduleFields, startMs: number): number {
  if (t.endAt === undefined) return startMs;
  return Math.max(startMs, Number(t.endAt.seconds) * 1000 + Math.ceil(t.endAt.nanos / 1e6));
}

/** The inclusive epoch days of an all-day task; undefined when its start cannot be read. */
function allDaySpan(t: ScheduleFields): { from: number; to: number } | undefined {
  const from = epochDayOfIso(t.startDate);
  if (from === undefined) return undefined;
  const end = t.endDate === "" ? undefined : epochDayOfIso(t.endDate);
  return { from, to: end === undefined ? from : Math.max(from, end) };
}

/** What shows on the calendar: live, and not in the backlog. Done tasks show (flagged). */
function shown(t: Task): boolean {
  return t.deletedAt === undefined && t.status !== TaskStatus.BACKLOG;
}

function dayStartMs(day: number, zone: string): number {
  return atWallTime(dateOfEpochDay(day), 0, zone).epochMilliseconds;
}

/**
 * One local day of a zone: its first and its end millisecond, and whether it is 24 h long (no DST
 * change). `steady` (occurrence placement only): the zone's UTC offset while it holds through `lo`
 * … `hi` (ms), so the wall clock of an instant there is integer arithmetic.
 */
export interface DayBounds {
  start: number;
  end: number;
  flat: boolean;
  steady?: { offset: number; lo: number; hi: number };
}

export function boundsOf(day: number, zone: string): DayBounds {
  const start = dayStartMs(day, zone);
  const end = dayStartMs(day + 1, zone);
  // On a 24 h day the wall clock is the elapsed time since local midnight; on a DST day it is not.
  return { start, end, flat: end - start === MS_PER_DAY };
}

/** The wall clock of `ms` on the day's zone: arithmetic inside its steady range, else Temporal. */
function wallAt(ms: number, b: DayBounds, zone: string): { day: number; minute: number } {
  const st = b.steady;
  if (st === undefined || ms < st.lo || ms >= st.hi) return wallClock(ms, zone);
  const min = Math.floor((ms + st.offset) / MS_PER_MINUTE);
  const day = Math.floor(min / 1440);
  return { day, minute: min - day * 1440 };
}

type Placed = { card: true; startMin: number; endMin: number } | { card: false; from: number; to: number; startMin: number };

/**
 * Where a timed `[start, end)` (ms) sits on the day `b` of `zone`: a card inside the day (wall
 * minutes), a bar when it crosses a local midnight (the wall-clock days of its first and last
 * millisecond, and its start minute), or undefined when it does not meet the day (a zero-length
 * one counts as one millisecond long).
 */
function placeTimed(start: number, end: number, b: DayBounds, zone: string): Placed | undefined {
  if (start >= b.end || Math.max(end, start + 1) <= b.start) return undefined;
  if (start >= b.start && end <= b.end) {
    const startMin = b.flat ? Math.floor((start - b.start) / MS_PER_MINUTE) : wallClock(start, zone).minute;
    const endMin =
      end <= start ? startMin : Math.max(startMin, b.flat ? Math.ceil((end - b.start) / MS_PER_MINUTE) : wallClock(end - 1, zone).minute + 1);
    return { card: true, startMin, endMin };
  }
  const first = wallAt(start, b, zone);
  const last = end > start ? wallAt(end - 1, b, zone) : first;
  return { card: false, from: first.day, to: Math.max(first.day, last.day), startMin: first.minute };
}

/** The UTC offset of `zone` at `ms` (a whole minute), ms. */
function offsetAt(ms: number, zone: string): number {
  const w = wallClock(ms, zone);
  return (w.day * 1440 + w.minute) * MS_PER_MINUTE - ms;
}

/** Memo of `steadyOffset`: a pure function of the zone rules, kept small. */
const steadyOffsets = new Map<string, number | null>();

/**
 * The UTC offset of `zone` when it is the same from the UTC start of epoch day `day − 3` to that of
 * `day + 4` (no DST change near: every instant of the local days `day − 2` … `day + 2` has it),
 * else null. Memoized: the calendar re-derives the same days for every series change.
 */
function steadyOffset(zone: string, day: number): number | null {
  const key = `${day} ${zone}`;
  let v = steadyOffsets.get(key);
  if (v === undefined) {
    const a = offsetAt((day - 3) * MS_PER_DAY, zone);
    v = a === offsetAt((day + 4) * MS_PER_DAY, zone) ? a : null;
    if (steadyOffsets.size >= 4096) steadyOffsets.clear();
    steadyOffsets.set(key, v);
  }
  return v;
}

/** The day's bounds for placing occurrences: arithmetic when the zone's offset is steady around it, else `boundsOf`. */
function occurrenceBounds(day: number, zone: string): DayBounds {
  const offset = steadyOffset(zone, day);
  if (offset === null) return boundsOf(day, zone);
  const start = day * MS_PER_DAY - offset;
  return { start, end: start + MS_PER_DAY, flat: true, steady: { offset, lo: (day - 3) * MS_PER_DAY, hi: (day + 4) * MS_PER_DAY } };
}

/** A due-mode series' current occurrence (its items carry it, A12); undefined for any other task. */
function currentOcc(t: Task): string | undefined {
  if (t.rrule === "") return undefined;
  const s = seriesOf(t);
  return s?.mode === "due" ? isoOfEpochDay(s.anchor) : undefined;
}

function gridItem(id: string, occ: string | undefined, startMin: number, endMin: number, done: boolean, wontDo: boolean): GridItem {
  return occ === undefined ? { id, task: id, startMin, endMin, done, wontDo } : { id, task: id, occ, startMin, endMin, done, wontDo };
}

function headerItem(id: string, occ: string | undefined, from: number, to: number, startMin: number | undefined, key: string, done: boolean, wontDo: boolean): HeaderItem {
  const item: HeaderItem = occ === undefined ? { id, task: id, from, to, done, wontDo } : { id, task: id, occ, from, to, done, wontDo };
  if (startMin !== undefined) item.startMin = startMin;
  if (key !== "") item.key = key;
  return item;
}

/** Where a schedule sits on one local day: a card (wall minutes), a bar (inclusive epoch days; `startMin` when timed). */
export type DayPlace = { card: true; startMin: number; endMin: number } | { card: false; from: number; to: number; startMin?: number };

/**
 * Where a task's or an event's schedule sits on the local day `b` (`boundsOf(day, zone)`) of
 * `zone`: an all-day schedule is a bar of its whole span when it covers `day`; a timed one a card
 * inside the day or a bar when it crosses a local midnight; undefined when it misses the day or has
 * no schedule.
 */
export function placeOnDay(s: ScheduleFields, day: number, b: DayBounds, zone: string): DayPlace | undefined {
  if (s.scheduleKind === ScheduleKind.ALL_DAY) {
    const span = allDaySpan(s);
    return span !== undefined && span.from <= day && day <= span.to ? { card: false, from: span.from, to: span.to } : undefined;
  }
  if (s.scheduleKind !== ScheduleKind.TIMED || s.startAt === undefined) return undefined;
  const start = startMsOf(s);
  return placeTimed(start, endMsOf(s, start), b, zone);
}

/**
 * The live, non-backlog tasks of one local day of `zone`, split the way the calendar draws them:
 * `grid` holds the timed tasks inside the day, `header` the all-day tasks and the timed tasks that
 * cross a local midnight (header items carry their whole span). Reads the UTC buckets of the day
 * before, the day and the day after (a zone is at most a day away from UTC), never a window.
 */
export function dayItems(engine: SyncEngine, day: number, zone: string): { grid: GridItem[]; header: HeaderItem[] } {
  const grid: GridItem[] = [];
  const header: HeaderItem[] = [];
  const b = boundsOf(day, zone);
  for (const t of engine.tasksInDays(day - 1, day + 1)) {
    if (!shown(t)) continue;
    const p = placeOnDay(t, day, b, zone);
    if (p === undefined) continue;
    const status = t.status;
    const done = status === TaskStatus.DONE;
    const wontDo = status === TaskStatus.WONT_DO;
    if (p.card) grid.push(gridItem(t.id, currentOcc(t), p.startMin, p.endMin, done, wontDo));
    else header.push(headerItem(t.id, currentOcc(t), p.from, p.to, p.startMin, t.headerSortKey, done, wontDo));
  }
  return { grid, header };
}

/** A due-mode series as the calendar expands it (A29, controller ruling C6): the task id and header key beside its `Series`, all plain. */
export interface CalendarSeries {
  id: string;
  key: string;
  series: Series;
}

/**
 * The series whose virtual occurrences the calendar draws, from `engine.repeatingTasks()`: live,
 * not closed (done or won't do), not in the backlog, due mode (a completion-mode series has none, A9). Built once per
 * change for every rendered day (`seriesOf` reads 13 fields of each store row), so a day's
 * `occurrenceItems` reads plain objects only.
 */
export function calendarSeries(tasks: readonly Task[]): CalendarSeries[] {
  const out: CalendarSeries[] = [];
  for (const t of tasks) {
    const s = seriesOf(t);
    if (s !== undefined && s.mode === "due" && t.status !== TaskStatus.BACKLOG) out.push({ id: t.id, key: t.headerSortKey, series: s });
  }
  return out;
}

function virtualGrid(id: string, day: number, startMin: number, endMin: number): GridItem {
  const occ = isoOfEpochDay(day);
  return { id: `${id}/${occ}`, task: id, occ, virtual: true, startMin, endMin, done: false, wontDo: false };
}

function virtualBar(id: string, key: string, day: number, from: number, to: number, startMin?: number): HeaderItem {
  const occ = isoOfEpochDay(day);
  const item: HeaderItem = { id: `${id}/${occ}`, task: id, occ, virtual: true, from, to, done: false, wontDo: false };
  if (startMin !== undefined) item.startMin = startMin;
  if (key !== "") item.key = key;
  return item;
}

/**
 * The virtual occurrences touching local day `day` of `zone` (spec §4.3), split like `dayItems`:
 * for every series, the occurrences after its current one (`futureOccurrences`: exdates, COUNT,
 * UNTIL) whose span meets the day — an all-day one on its floating dates, a timed one at its wall
 * start minute in `tz`, shown on the device's wall clock. Controller ruling C1: an all-day series
 * draws none on a day before the calendar's today (`todayIn(zone)`); a timed series none whose
 * last day in `tz` is before `todayIn(tz)` (each occurrence in its own zone, so a zone ahead of the
 * device's still draws its today's occurrence on the device's yesterday); an occurrence that began
 * before today and still covers it shows. The current occurrence is the task's own item
 * (`dayItems`). Temporal only near a DST change of a zone (instants and wall
 * clocks are integer arithmetic over a steady UTC offset otherwise, memoized per zone and day).
 */
export function occurrenceItems(
  series: readonly CalendarSeries[],
  day: number,
  zone: string,
  todayIn: (zone: string) => number,
): { grid: GridItem[]; header: HeaderItem[] } {
  const grid: GridItem[] = [];
  const header: HeaderItem[] = [];
  let b: DayBounds | undefined;
  for (const { id, key, series: s } of series) {
    const t = s.timed;
    if (t === undefined) {
      if (day < todayIn(zone)) continue;
      for (const d of futureOccurrences(s, day - s.spanDays, day)) header.push(virtualBar(id, key, d, d, d + s.spanDays));
      continue;
    }
    // The series' dates that can reach the day: its own in the calendar's zone, else up to two
    // days off (zones are at most 26 h apart); near a DST change one more each side. C1 in the
    // series' own zone: an occurrence whose last day there is before its today is past (a zone
    // ahead of the device's may draw a later date on an earlier device day).
    const steady = steadyOffset(t.tz, day);
    const near = t.tz === zone && steady !== null ? 0 : 2;
    const ds = futureOccurrences(s, Math.max(day - s.spanDays - near, todayIn(t.tz) - s.spanDays), day + near);
    if (ds.length === 0) continue;
    b ??= occurrenceBounds(day, zone);
    for (const d of ds) {
      // A steady offset makes the wall start an instant by arithmetic (no gap, no overlap there).
      if (steady !== null && d >= day - 2 && d <= day + 2) {
        const start = d * MS_PER_DAY + t.startMinute * MS_PER_MINUTE - steady;
        place(id, key, d, start, start + t.durationMs, b);
      } else {
        const o = occurrenceSchedule(s, d) as Timed;
        place(id, key, d, o.startAt.epochMilliseconds, o.endAt.epochMilliseconds, b);
      }
    }
  }
  return { grid, header };

  function place(id: string, key: string, d: number, start: number, end: number, bounds: DayBounds) {
    const p = placeTimed(start, end, bounds, zone);
    if (p === undefined) return;
    if (p.card) grid.push(virtualGrid(id, d, p.startMin, p.endMin));
    else header.push(virtualBar(id, key, d, p.from, p.to, p.startMin));
  }
}

/**
 * The header of a window: the per-day `dayItems(...).header` (and `occurrenceItems`) lists merged
 * into one list, each key once (the first wins; a bar's span is whole, so every day gives the same
 * item; two occurrences of one series are two keys), sorted by `headerOrder`. Build the header this way, from per-day lists (each is
 * memoized by its caller), never by reading every task of the window.
 */
export function mergeHeader(perDay: Iterable<readonly HeaderItem[]>): HeaderItem[] {
  const seen = new Map<string, HeaderItem>();
  for (const day of perDay) for (const item of day) if (!seen.has(item.id)) seen.set(item.id, item);
  return [...seen.values()].sort(headerOrder);
}

/**
 * The order of header bars (spec 2026-11-18 §5.2, ADR 0021): start day; within a start day the task
 * bars before the external events' (ADR 0045); then the bars with a header key by key (byte order, as
 * `sort_key`), then the bars without one, longer first, then id (the order before header keys existed).
 */
export function headerOrder(a: HeaderItem, b: HeaderItem): number {
  if (a.from !== b.from) return a.from - b.from;
  // An external event's bar (ADR 0045) after every task bar of its start day: the tasks' rows stay together, so a
  // header move between them never names an event (whose place no task's key can take).
  if (!a.event !== !b.event) return a.event ? 1 : -1;
  if (a.key !== undefined || b.key !== undefined) {
    if (a.key === undefined) return 1;
    if (b.key === undefined) return -1;
    if (a.key !== b.key) return a.key < b.key ? -1 : 1;
  }
  return b.to - b.from - (a.to - a.from) || byId(a, b);
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Two grid or header items with the same fields (items are flat: every field is a primitive). */
function sameItem(a: GridItem | HeaderItem, b: GridItem | HeaderItem): boolean {
  const ka = Object.keys(a) as (keyof typeof a)[];
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === (b as typeof a)[k]);
}

/**
 * A fresh `dayItems` list (`next`) made to keep what did not change since `prev`: an item with the
 * same fields as `prev`'s item of that id is `prev`'s object, and when every item is kept in the same
 * order the result is `prev` itself. A day re-derived for a change that leaves it as it was then
 * hands its readers the same list and objects, so nothing that reads it runs again.
 */
export function keepUnchanged<T extends GridItem | HeaderItem>(prev: readonly T[], next: readonly T[]): readonly T[] {
  if (prev.length === 0) return next.length === 0 ? prev : next;
  const before = new Map(prev.map((i) => [i.id, i]));
  let same = prev.length === next.length;
  const out = next.map((item, i) => {
    const was = before.get(item.id);
    const kept = was !== undefined && sameItem(was, item) ? was : item;
    if (kept !== prev[i]) same = false;
    return kept;
  });
  return same ? prev : out;
}

/**
 * Side-by-side columns of one day's cards (foundation §9.3). Items are packed greedily by start,
 * then longer first, then id; an item takes the first column whose last card has ended, and every
 * item of an overlap cluster gets the cluster's column count as `columns`. For packing an item is
 * never shorter than 15 minutes.
 */
export function layoutDay(items: readonly GridItem[]): Map<string, { column: number; columns: number }> {
  const out = new Map<string, { column: number; columns: number }>();
  if (items.length === 0) return out;
  const packedEnd = (i: GridItem) => Math.max(i.endMin, i.startMin + MIN_PACK_MIN);
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || packedEnd(b) - packedEnd(a) || byId(a, b));
  let clusterEnd = -Infinity;
  let columnEnds: number[] = [];
  let cluster: { id: string; column: number }[] = [];
  const close = () => {
    for (const c of cluster) out.set(c.id, { column: c.column, columns: columnEnds.length });
    cluster = [];
    columnEnds = [];
  };
  for (const item of sorted) {
    if (item.startMin >= clusterEnd) close();
    const end = packedEnd(item);
    let column = columnEnds.findIndex((e) => e <= item.startMin);
    if (column === -1) column = columnEnds.length;
    columnEnds[column] = end;
    cluster.push({ id: item.id, column });
    clusterEnd = cluster.length === 1 ? end : Math.max(clusterEnd, end);
  }
  close();
  return out;
}

/** A header bar placed: `startCol` and `span` are in days of the laid-out range. */
export interface Lane {
  id: string;
  lane: number;
  startCol: number;
  span: number;
}

/**
 * The most days `headerPackStart` reads back: two of the longest all-day bars (366 days each, `model/schedule`). A
 * chain of bars that crosses every day boundary for longer is cut there (the calendar would otherwise keep every day of
 * it alive), and only then may a bar's lane depend on where the window is.
 */
export const PACK_BACK_DAYS = 2 * 366;

/**
 * The day the header must be packed from for every bar on `day` or later to get its lane (ADR 0075): `day` itself when
 * no bar crosses into it from an earlier day, else the earliest start among the bars that do, and so on back until none
 * does, at most `PACK_BACK_DAYS` back. A bar that starts before that day ends before it, so it can move no lane from
 * there on. `headerOn(d)`: every header bar on day `d` (a day's `dayItems` header and its occurrences).
 */
export function headerPackStart(day: number, headerOn: (d: number) => readonly HeaderItem[]): number {
  const floor = day - PACK_BACK_DAYS;
  let at = day;
  for (;;) {
    let from = at;
    for (const i of headerOn(at)) if (i.from < from) from = i.from;
    if (from === at) return at;
    if (from <= floor) return floor;
    at = from;
  }
}

/**
 * Packs header bars into lanes and lays out the ones in `range.from` … `range.to` (epoch days, inclusive). Bars are
 * ordered by `headerOrder` and placed greedily in the lowest free lane, each from its own start day, never clipped at
 * the range's left edge (ADR 0075): a bar's lane depends on the bars alone, never on the range, so a scroll moves no
 * bar. That needs every bar from `headerPackStart(range.from)` on in `items`: the bars before the range are packed but
 * not laid out. `lanes` holds every bar in the range, clipped to it (`startCol`, `span`; the calendar renders them all
 * and scrolls the header when they need more lanes than it shows); `laneCount` counts the lanes they use.
 */
export function layoutHeader(range: { from: number; to: number }, items: readonly HeaderItem[]): { lanes: Lane[]; laneCount: number } {
  const bars = items.filter((i) => i.from <= range.to).sort(headerOrder);
  // Columns from the earliest packed start: a bar's own days, before the range included.
  let first = range.from;
  for (const bar of bars) if (bar.from < first) first = bar.from;
  const width = range.to - first + 1;
  const taken: Uint8Array[] = []; // per lane, the columns in use
  const fits = (lane: number, from: number, span: number) => {
    const cols = taken[lane];
    if (cols === undefined) return true;
    for (let c = from; c < from + span; c++) if (cols[c] === 1) return false;
    return true;
  };
  const lanes: Lane[] = [];
  let laneCount = 0;
  for (const bar of bars) {
    const from = bar.from - first;
    const span = Math.min(bar.to, range.to) - first + 1 - from;
    let lane = 0;
    while (!fits(lane, from, span)) lane++;
    (taken[lane] ??= new Uint8Array(width)).fill(1, from, from + span);
    if (bar.to < range.from) continue;
    const startCol = Math.max(bar.from, range.from) - range.from;
    lanes.push({ id: bar.id, lane, startCol, span: Math.min(bar.to, range.to) - range.from + 1 - startCol });
    laneCount = Math.max(laneCount, lane + 1);
  }
  return { lanes, laneCount };
}

/**
 * The calendar's reading order of two schedules on the wall clock of `zone` (a group drop orders its
 * members by it, multi-selection R7): start day, then an all-day schedule before a timed one, then the
 * start minute. An unscheduled item comes after every scheduled one; items that read alike are equal
 * (a stable sort keeps their order).
 */
export function readingCompare(a: Schedule, b: Schedule, zone: string): number {
  const x = reading(a, zone);
  const y = reading(b, zone);
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  return x.day - y.day || x.timed - y.timed || x.minute - y.minute;
}

function reading(s: Schedule, zone: string): { day: number; timed: 0 | 1; minute: number } | null {
  const span = daysOf(s, zone);
  if (span === null) return null;
  return { day: epochDayOf(span.from), timed: s.kind === "timed" ? 1 : 0, minute: s.kind === "timed" ? wallOf(s, zone).startMinute : 0 };
}
