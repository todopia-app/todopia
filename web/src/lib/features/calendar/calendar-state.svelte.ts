import { tick } from "svelte";
import { t } from "../../core/i18n";
import type { TaskCover } from "../../core/pb/todopia/sync/v1/entities_pb";
import { deviceZone, wallClock } from "../../core/time";
import { plainTitle } from "../../core/title-links";
import {
  calendarSeries,
  dayItems,
  headerPackStart,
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
import { goalFigures, goalProgress, isBySteps, liveGoal } from "../../model/goal";
import { hueOf, type Hue } from "../../model/list";
import { seriesOf } from "../../model/repeat";
import type { SyncEngine } from "../../sync";
import type { DayRange } from "./Ribbon.svelte";

// The calendar's reactive state below the components (spec M3a §6.2–§6.4): the per-day items and
// layouts, the header of the rendered window (each bar's lane independent of the window, ADR 0075), the device zone and the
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
 * (task cover spec §6.3: a series' occurrences show the series'; `shownCover`: the task's own photo, else its list's, list covers spec §4.3), and its
 * priority's tone (the checkbox's border, as in the sidebar: High red, Medium amber, Low blue; None none, the box's quiet grey). Read per card, so a
 * rename, a recolour, a new cover or a new priority re-renders that card alone.
 */
export function lookOf(engine: SyncEngine, id: string): { title: string; hue: Hue; repeats: boolean; cover: TaskCover | undefined; tone: PriorityTone | undefined } {
  const task = engine.tasks.get(id);
  const clean = task ? plainTitle(task.title) : "";
  const title = clean.trim() !== "" ? clean : t("Untitled task");
  const repeats = task !== undefined && task.rrule !== "" && seriesOf(task) !== undefined;
  const list = task ? engine.lists.get(task.listId) : undefined;
  return { title, hue: hueOf(list?.color ?? ""), repeats, cover: task ? shownCover(task, list) : undefined, tone: task ? PRIORITY_TONE[task.priority] : undefined };
}

/** A priority's tone (`ui/Checkbox`'s `tone`): High red, Medium amber, Low blue; None has none. */
export type PriorityTone = "red" | "amber" | "blue";
const PRIORITY_TONE: Partial<Record<number, PriorityTone>> = { 3: "red", 2: "amber", 1: "blue" };

/** What a card's goal mark draws (goals spec §6.7): the live goal's id, title, hue, the target's compact value (by steps "2 / 5") and how far it is. */
export interface GoalMark {
  id: string;
  title: string;
  hue: Hue;
  target: string;
  progress: number;
}

const locale = typeof navigator === "undefined" ? "en" : navigator.language;

/** The mark of a task's goal; none for no link, a trashed or a missing goal (a dangling link is never an error). Read by `Card` only (not by `lookOf`: bars and ghosts never draw it), per card, on a store change. */
export function goalMarkOf(engine: SyncEngine, taskId: string): GoalMark | undefined {
  const g = liveGoal(engine, engine.tasks.get(taskId)?.goalId);
  if (g === undefined) return undefined;
  const now = goalProgress(engine, g);
  const { at, of } = goalFigures(g, now, locale);
  return { id: g.id, title: g.title, hue: hueOf(g.color), target: isBySteps(g) ? `${at} / ${of}` : of, progress: now.progress };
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
  /** The header of the rendered window: every bar's lane is the same wherever the window is (ADR 0075); a change of the bars packs them at once. */
  readonly header: CalendarHeader;
  /** The ribbon's rendered window changed. */
  setWindow(r: DayRange): void;
  /** The scroll came to rest: the days neither the window nor its header reads are dropped. */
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

  // The header is packed from where the chain of bars reaching into the window begins (`headerPackStart`, ADR 0075),
  // so each bar's lane depends on the bars alone: a scroll, a rest or a resize moves none (spec §6.4), and a change of
  // the bars themselves (a drop, a delete, a new bar) packs them at once, leaving no gap (owner 2026-11-18). The days
  // before the window it reads are kept with the window's (`packFrom`, for `evict`).
  let packFrom: number | undefined;
  const header = $derived.by((): CalendarHeader => {
    const r = win;
    if (r === undefined) return EMPTY;
    const from = headerPackStart(r.from, (d) => day(d).header);
    packFrom = from;
    const items = headerItemsOf({ from, to: r.to });
    const out = layoutHeader(r, items);
    const byId = new Map<string, HeaderItem>(); // eslint-disable-line svelte/prefer-svelte-reactivity
    for (const i of items) if (i.to >= r.from) byId.set(i.id, i);
    return { range: r, lanes: out.lanes, laneCount: out.laneCount, items: byId };
  });

  /** Drops the days outside the window and the days its header is packed from, once the DOM has followed it (no column reads them then). */
  function evict() {
    void tick().then(() => {
      const r = win;
      const from = Math.min(packFrom ?? Infinity, r?.from ?? Infinity);
      for (const [d, entry] of days) {
        if (r !== undefined && d >= from && d <= r.to) continue;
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
    },
    rest() {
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
