import { tick } from "svelte";
import type { TaskCover } from "../../core/pb/todopia/sync/v1/entities_pb";
import { deviceZone, wallClock } from "../../core/time";
import { plainTitle } from "../../core/title-links";
import {
  calendarSeries,
  dayItems,
  keepUnchanged,
  layoutDay,
  layoutHeader,
  mergeHeader,
  occurrenceItems,
  type GridItem,
  type HeaderItem,
  type Lane,
} from "../../model/calendar";
import { shownCover } from "../../model/cover";
import { eventItems } from "../../model/external-calendars";
import { formatCompact, goalProgress, liveGoal } from "../../model/goal";
import { hueOf, type Hue } from "../../model/list";
import { seriesOf } from "../../model/repeat";
import type { SyncEngine } from "../../sync";
import type { DayRange } from "./Ribbon.svelte";

// The calendar's reactive state below the components (spec M3a §6.2–§6.4): the per-day items and
// layouts, the header of the rendered window and its repacks, the device zone and the
// minute clock. Every rendered day is a derived of its own, memoized here by epoch day (ruling
// P16): a task change re-derives the days that read it, and the header is merged from the per-day
// header lists, never from a read of the whole window (5–12 ms, over the frame budget). M5b (spec
// §6.1, A29, controller ruling C6): the repeating series are listed once per change
// (`calendarSeries` over `engine.repeatingTasks()`), and each day adds its virtual occurrences
// (`occurrenceItems` over that plain list) to its own tasks' items; items are keyed (`itemKey`).

/** One header lane (a bar and the gap below it), px. */
export const LANE_PX = 28;
/** The header's vertical padding around its lanes, px (the header is `lanes × LANE_PX + HEADER_PAD` tall). */
export const HEADER_PAD = 4;
const MINUTE_MS = 60_000;

/**
 * How a task's card or bar looks: its title ("Untitled task" when empty, as in every label), its
 * list's hue (a list without a colour, the Inbox by default, is `neutral`) and whether it is a
 * repeating series (the repeat icon, A11; a done copy or a completed series is not) and its cover
 * (task cover spec §6.3: a series' occurrences show the series'; `shownCover`: the task's own photo, else its list's, list covers spec §4.3) and its goal's mark (`GoalMark`). Read per card, so a rename, a
 * recolour or a new cover re-renders that card alone.
 */
export function lookOf(engine: SyncEngine, id: string): { title: string; hue: Hue; repeats: boolean; cover: TaskCover | undefined; goal: GoalMark | undefined } {
  const task = engine.tasks.get(id);
  const clean = task ? plainTitle(task.title) : "";
  const title = clean.trim() !== "" ? clean : "Untitled task";
  const repeats = task !== undefined && task.rrule !== "" && seriesOf(task) !== undefined;
  const list = task ? engine.lists.get(task.listId) : undefined;
  return { title, hue: hueOf(list?.color ?? ""), repeats, cover: task ? shownCover(task, list) : undefined, goal: task ? goalMarkOf(engine, task.goalId) : undefined };
}

/** What a card's goal mark draws (goals spec §6.7): the live goal's id, title, hue, the target's compact value and how far it is. */
export interface GoalMark {
  id: string;
  title: string;
  hue: Hue;
  target: string;
  progress: number;
}

const locale = typeof navigator === "undefined" ? "en" : navigator.language;

/** The mark of a task's goal; none for no link, a trashed or a missing goal (a dangling link is never an error). Read per card, on a store change. */
function goalMarkOf(engine: SyncEngine, goalId: string): GoalMark | undefined {
  const g = liveGoal(engine, goalId);
  return g === undefined ? undefined : { id: g.id, title: g.title, hue: hueOf(g.color), target: formatCompact(g.targetValue, g.prefix, locale), progress: goalProgress(engine, g).progress };
}

type DayLists = { grid: readonly GridItem[]; header: readonly HeaderItem[] };

/**
 * One rendered day: its cards (`grid`), its bars (`header`) and its cards' columns, each a derived
 * of its own. `grid` and `header` keep their array, and each item its object, while what they hold
 * is unchanged (`keepUnchanged`): `dayItems` reads the tasks of the days beside it too, so a task
 * change re-derives three days, and a list it leaves as it was must not re-render its readers (a
 * drop re-ran ~215 cards' templates and the window's header for one moved card; Task 10b). M5b:
 * the day's own tasks (`dayItems`) and its virtual occurrences (`occurrences`, re-derived on every
 * series change) are kept apart first, then merged (own first), so a series change that leaves a
 * day's occurrences as they were stops there. Items are keyed (`GridItem.id`, `itemKey`). External
 * events (ADR 0045, `eventItems`: `event: true`, keyed by the event id) are a third source, kept apart
 * the same way and merged last; they take columns and lanes like tasks, and every reader that acts on
 * tasks (the reading order, day select, the day ring) skips them.
 */
export class CalendarDay {
  readonly grid: readonly GridItem[];
  /** `grid` by start minute, longer first: `DayColumn`'s order and the reading order's (M4c §7.2). */
  readonly cards: readonly GridItem[];
  readonly header: readonly HeaderItem[];
  readonly layout: Map<string, { column: number; columns: number }>;
  constructor(engine: SyncEngine, day: number, zone: () => string, occurrences: (day: number) => DayLists) {
    const items = $derived(dayItems(engine, day, zone()));
    const occ = $derived(occurrences(day));
    const ev = $derived(eventItems(engine, day, zone()));
    // The last lists handed out (plain: each derived below is their only writer and reader).
    const own: DayLists = { grid: [], header: [] };
    const virtual: DayLists = { grid: [], header: [] };
    const events: DayLists = { grid: [], header: [] };
    let grid: readonly GridItem[] = [];
    let header: readonly HeaderItem[] = [];
    const ownGrid = $derived.by(() => (own.grid = keepUnchanged(own.grid, items.grid)));
    const ownHeader = $derived.by(() => (own.header = keepUnchanged(own.header, items.header)));
    const occGrid = $derived.by(() => (virtual.grid = keepUnchanged(virtual.grid, occ.grid)));
    const occHeader = $derived.by(() => (virtual.header = keepUnchanged(virtual.header, occ.header)));
    const evGrid = $derived.by(() => (events.grid = keepUnchanged(events.grid, ev.grid)));
    const evHeader = $derived.by(() => (events.header = keepUnchanged(events.header, ev.header)));
    const merged = <T>(a: readonly T[], b: readonly T[], c: readonly T[]): readonly T[] => (b.length + c.length === 0 ? a : [...a, ...b, ...c]);
    this.grid = $derived.by(() => (grid = keepUnchanged(grid, merged(ownGrid, occGrid, evGrid))));
    this.header = $derived.by(() => (header = keepUnchanged(header, merged(ownHeader, occHeader, evHeader))));
    this.cards = $derived([...this.grid].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin));
    this.layout = $derived(layoutDay(this.grid));
  }
}

/**
 * The header of the rendered window: every bar in its lane, the lanes they use (more than the
 * header shows: it scrolls), and the items by id.
 */
export interface CalendarHeader {
  range: DayRange;
  lanes: Lane[];
  laneCount: number;
  items: Map<string, HeaderItem>;
}

/**
 * The lowest header lane free over days `from`–`to`: where a new bar lands (`layoutHeader` keeps the other bars' lanes
 * and gives a new bar the lowest free one), so the create ghost and the draft open there and naming moves nothing.
 */
export function freeLane(header: CalendarHeader, from: number, to: number): number {
  const taken: boolean[] = [];
  for (const l of header.lanes) {
    const it = header.items.get(l.id);
    if (it && it.from <= to && it.to >= from) taken[l.lane] = true;
  }
  let n = 0;
  while (taken[n]) n++;
  return n;
}

/** What the document gives the clock: `visibilitychange` (tests pass a stand-in). */
export type VisibilitySource = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

export interface CalendarState {
  /** The device's IANA zone, re-read on `visibilitychange`. */
  readonly zone: string;
  /** Today's epoch day and the current minute, on the device zone's wall clock. */
  readonly today: number;
  readonly nowMin: number;
  /** One day's derived items and layout (created on first use, dropped when the window leaves it). */
  day(d: number): CalendarDay;
  /** The header of the rendered window; while the window moves bars keep their lanes, until the next rest or a change of the bars. */
  readonly header: CalendarHeader;
  /** The ribbon's rendered window changed. */
  setWindow(r: DayRange): void;
  /** The scroll came to rest: the header repacks, far days are dropped. */
  rest(): void;
  /** Starts the minute clock and the `visibilitychange` listener; the returned function stops them and drops every day. */
  start(doc?: VisibilitySource): () => void;
}

const EMPTY: CalendarHeader = { range: { from: 0, to: -1 }, lanes: [], laneCount: 0, items: new Map() };

export function createCalendarState(engine: SyncEngine, now: () => number = Date.now): CalendarState {
  let zone = $state(deviceZone());
  let nowMs = $state(now());
  const clock = $derived(wallClock(nowMs, zone));

  let win = $state.raw<DayRange | undefined>();
  /** The window at the last rest (the first window until then). */
  let restWin = $state.raw<DayRange | undefined>();
  /** Bumped at each rest: the next header layout is a full repack instead of keeping lanes. */
  let repack = $state(0);

  // Plain: the memo itself is not reactive, each entry's deriveds are. Every entry lives in an
  // effect root of its own (its deriveds belong to no component effect, so they survive the
  // reactions that first read them) and is destroyed when the window leaves its day.
  const days = new Map<number, { day: CalendarDay; destroy: () => void }>(); // eslint-disable-line svelte/prefer-svelte-reactivity
  const getZone = () => zone;

  // The repeating series, once per change for every day (C6: `seriesOf` reads each store row).
  const series = $derived(calendarSeries(engine.repeatingTasks()));
  // Each zone's today (C1): the device zone's and every timed series' zone's. The same map while no
  // day changes, so the minute tick re-derives no day's occurrences.
  let todays: ReadonlyMap<string, number> = new Map(); // eslint-disable-line svelte/prefer-svelte-reactivity
  const todayMap = $derived.by(() => {
    const next = new Map([[zone, clock.day]]); // eslint-disable-line svelte/prefer-svelte-reactivity
    for (const { series: s } of series) if (s.timed !== undefined && !next.has(s.timed.tz)) next.set(s.timed.tz, wallClock(nowMs, s.timed.tz).day);
    const same = next.size === todays.size && [...next].every(([k, v]) => todays.get(k) === v);
    return same ? todays : (todays = next);
  });
  const todayIn = (tz: string) => todayMap.get(tz) ?? todayMap.get(zone)!;
  const occurrencesOf = (d: number) => occurrenceItems(series, d, zone, todayIn);

  function day(d: number): CalendarDay {
    let entry = days.get(d);
    if (entry === undefined) {
      let made!: CalendarDay;
      const destroy = $effect.root(() => {
        made = new CalendarDay(engine, d, getZone, occurrencesOf);
      });
      entry = { day: made, destroy };
      days.set(d, entry);
    }
    return entry.day;
  }

  function headerItemsOf(r: DayRange): HeaderItem[] {
    const lists: (readonly HeaderItem[])[] = [];
    for (let d = r.from; d <= r.to; d++) lists.push(day(d).header);
    return mergeHeader(lists);
  }

  // The last assignment (id to lane), the rest it was packed after and its window. Only a layout for a
  // moved window keeps the lanes (spec §6.4: bars entering or leaving at its edges never move the
  // others while the user scrolls); a rest, and a change of the bars themselves (a drop, a delete, a
  // new bar: owner 2026-11-18, no gaps between a day's bars), pack afresh.
  let prev: Map<string, number> | undefined;
  let packedAt = -1;
  let packedWin: DayRange | undefined;
  const header = $derived.by((): CalendarHeader => {
    const r = win;
    if (r === undefined) return EMPTY;
    const items = headerItemsOf(r);
    const fresh = packedAt !== repack || r === packedWin;
    packedAt = repack;
    packedWin = r;
    const out = layoutHeader(r, items, fresh ? undefined : prev);
    // Snapshots, never mutated: each layout makes new ones (the derived is the reactivity).
    prev = new Map(out.lanes.map((l) => [l.id, l.lane])); // eslint-disable-line svelte/prefer-svelte-reactivity
    const byId = new Map(items.map((i) => [i.id, i])); // eslint-disable-line svelte/prefer-svelte-reactivity
    return { range: r, lanes: out.lanes, laneCount: out.laneCount, items: byId };
  });

  /** Drops the days outside the window, once the DOM has followed it (no column reads them then). */
  function evict() {
    void tick().then(() => {
      const r = win;
      for (const [d, entry] of days) {
        if (r !== undefined && d >= r.from && d <= r.to) continue;
        entry.destroy();
        days.delete(d);
      }
    });
  }

  return {
    get zone() {
      return zone;
    },
    get today() {
      return clock.day;
    },
    get nowMin() {
      return clock.minute;
    },
    day,
    get header() {
      return header;
    },
    setWindow(r) {
      win = r;
      restWin ??= r;
    },
    rest() {
      restWin = win;
      repack++;
      evict();
    },
    start(doc = document) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      // The next minute boundary (zones are whole minutes off UTC), plus a little slack.
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(
          () => {
            nowMs = now();
            arm();
          },
          MINUTE_MS - (now() % MINUTE_MS) + 20,
        );
      };
      // Back from the background: the clock may have stopped (a sleeping laptop) and the device may
      // have changed its zone (travel); a new zone re-derives every day.
      const onVisibility = () => {
        if (doc.visibilityState !== "visible") return;
        zone = deviceZone();
        nowMs = now();
        arm();
      };
      arm();
      doc.addEventListener("visibilitychange", onVisibility);
      return () => {
        clearTimeout(timer);
        doc.removeEventListener("visibilitychange", onVisibility);
        for (const entry of days.values()) entry.destroy();
        days.clear();
      };
    },
  };
}
