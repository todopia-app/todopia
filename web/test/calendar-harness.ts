import { expect } from "vitest";
import { page } from "vitest/browser";
import type { Snippet } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { render } from "vitest-browser-svelte";
import { compareOrder } from "../src/lib/core/order";
import { ScheduleKind, TaskStatus, type CalendarAccount, type ExternalCalendar, type ExternalEvent } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, dateOfEpochDay, deviceZone, timestampOf, wallClock } from "../src/lib/core/time";
import { createCalendarView } from "../src/app/calendar-view.svelte";
import { sameSubject } from "../src/app/selection.svelte";
import { commandDefs, createCommands, createRegistry, type CalendarView, type CommandContext, type SelectionGroup, type SelectionItem } from "../src/lib/commands";
import Calendar from "../src/lib/features/calendar/Calendar.svelte";
import type { DragItem } from "../src/lib/model/drop";
import { createDropZones } from "../src/lib/widgets";
import type { CalendarViewState } from "../src/lib/model/calendar-view";
import type { Task } from "../src/lib/sync";
import { dayBuckets, LONG_BUCKET } from "../src/lib/sync/day-index";
import { fakeContext, fakeEngine, type FakeEngine } from "./commands-fixtures";
import { Cell } from "./reactive.svelte";
import { nextFrame } from "./ribbon-harness";
import { wireSelection } from "./selection-harness";
import { list, task } from "./sync-fixtures";

// The real calendar (`features/calendar/Calendar.svelte`) mounted at 1400 × 900 with real commands
// over a fake engine whose `tasksInDays` is a day-bucket index (the fake's own query scans every
// task, which would time the fake, not the calendar), and the app's own per-device view state
// (without storage). For the calendar's browser tests.

export const WIDTH = 1400;
export const HEIGHT = 900;
export const ZONE = deviceZone();
/** Today's epoch day on this machine's wall clock. */
export const today = () => wallClock(Date.now(), ZONE).day;

/** The app's own per-device view state (`app/calendar-view.svelte.ts`), without storage, set to `init`. */
export function reactiveView(init: Partial<CalendarViewState> = {}): CalendarView {
  const view = createCalendarView(false, null);
  if (init.view !== undefined) view.setView(init.view);
  if (init.days !== undefined) view.setDays(init.days);
  if (init.pxPerMin !== undefined) view.setPxPerMin(init.pxPerMin);
  if (init.headerLanes !== undefined) view.setHeaderLanes(init.headerLanes);
  if (init.headerExpanded) view.toggleHeader();
  return view;
}

/**
 * A fake engine (reactive maps) whose `tasksInDays` reads a day-bucket index, kept up to date when
 * a task is set or deleted (a command's mutation, or a test's remote change). The buckets are a
 * `SvelteMap` replaced per key, so a day that gains a task re-derives.
 */
export function indexedEngine(tasks: Task[], o: { accounts?: CalendarAccount[]; calendars?: ExternalCalendar[]; events?: ExternalEvent[] } = {}): FakeEngine {
  const engine = fakeEngine({
    reactive: true,
    tasks,
    lists: [list("inbox", { color: "" }), list("work", { color: "green" })],
    calendarAccounts: o.accounts,
    externalCalendars: o.calendars,
    externalEvents: o.events,
  });
  const buckets = new SvelteMap<string, Task[]>();
  const keysOf = new Map<string, readonly string[]>();
  const unindex = (id: string) => {
    for (const k of keysOf.get(id) ?? []) buckets.set(k, (buckets.get(k) ?? []).filter((t) => t.id !== id));
    keysOf.delete(id);
  };
  const index = (t: Task) => {
    const keys = dayBuckets(t);
    keysOf.set(t.id, keys);
    for (const k of keys) buckets.set(k, [...(buckets.get(k) ?? []), t]);
  };
  const initial = new Map<string, Task[]>();
  for (const t of tasks) {
    const keys = dayBuckets(t);
    keysOf.set(t.id, keys);
    for (const k of keys) (initial.get(k) ?? initial.set(k, []).get(k)!).push(t);
  }
  for (const [k, ts] of initial) buckets.set(k, ts);
  const map = engine.tasks;
  const set = map.set.bind(map);
  const del = map.delete.bind(map);
  map.set = (id, t) => {
    unindex(id);
    index(t);
    return set(id, t);
  };
  map.delete = (id) => {
    unindex(id);
    return del(id);
  };
  // The store's parent index (`childrenOf`), not the fake's scan of every task: a card asks for its
  // subtasks (UX polish 2, the subtask ring), and 500 cards scanning 10 000 tasks is no real cost.
  const kids = new SvelteMap<string, Task[]>();
  const byParent = (t: Task) => t.parentTaskId ?? "";
  for (const t of tasks) if (byParent(t)) kids.set(byParent(t), [...(kids.get(byParent(t)) ?? []), t]);
  const setTask = map.set;
  const delTask = map.delete;
  const unparent = (id: string) => {
    const old = map.get(id);
    if (old && byParent(old)) kids.set(byParent(old), (kids.get(byParent(old)) ?? []).filter((x) => x.id !== id));
  };
  map.set = (id, t) => {
    unparent(id);
    if (byParent(t)) kids.set(byParent(t), [...(kids.get(byParent(t)) ?? []), t]);
    return setTask(id, t);
  };
  map.delete = (id) => {
    unparent(id);
    return delTask(id);
  };
  engine.childrenOf = (id) => [...(kids.get(id) ?? [])].sort(compareOrder);
  // External events (ADR 0045) by day, as the store's `day` index serves them (a set or delete re-indexes one).
  const eventBuckets = new SvelteMap<string, ExternalEvent[]>();
  const eventKeys = new Map<string, readonly string[]>();
  const indexEvent = (e: ExternalEvent) => {
    const keys = dayBuckets(e);
    eventKeys.set(e.id, keys);
    for (const k of keys) eventBuckets.set(k, [...(eventBuckets.get(k) ?? []), e]);
  };
  const unindexEvent = (id: string) => {
    for (const k of eventKeys.get(id) ?? []) eventBuckets.set(k, (eventBuckets.get(k) ?? []).filter((e) => e.id !== id));
    eventKeys.delete(id);
  };
  const initialEvents = new Map<string, ExternalEvent[]>();
  for (const e of o.events ?? []) {
    const keys = dayBuckets(e);
    eventKeys.set(e.id, keys);
    for (const k of keys) (initialEvents.get(k) ?? initialEvents.set(k, []).get(k)!).push(e);
  }
  for (const [k, es] of initialEvents) eventBuckets.set(k, es);
  const events = engine.externalEventRows;
  const setEvent = events.set.bind(events);
  const delEvent = events.delete.bind(events);
  events.set = (id, e) => {
    unindexEvent(id);
    indexEvent(e);
    return setEvent(id, e);
  };
  events.delete = (id) => {
    unindexEvent(id);
    return delEvent(id);
  };
  engine.eventsInDays = (from, to) => {
    const out = new Map<string, ExternalEvent>();
    for (const k of [LONG_BUCKET, ...Array.from({ length: to - from + 1 }, (_, i) => String(from + i))]) for (const e of eventBuckets.get(k) ?? []) out.set(e.id, events.get(e.id) ?? e);
    return [...out.values()];
  };
  engine.tasksInDays = (from, to) => {
    // Each task once, like the store's query (one may sit in two buckets).
    const out = new Map<string, Task>();
    for (let d = from; d <= to; d++) for (const t of buckets.get(String(d)) ?? []) out.set(t.id, engine.tasks.get(t.id) ?? t);
    return [...out.values()];
  };
  return engine;
}

/** A timed task on epoch day `day` from `minute` for `dur` minutes, on this machine's wall clock. */
export function timed(id: string, day: number, minute: number, dur: number, over: Partial<Task> = {}): Task {
  const d = dateOfEpochDay(day);
  return task(id, {
    title: `Task ${id}`,
    listId: Number(id.slice(1)) % 2 === 0 ? "work" : "inbox",
    status: TaskStatus.TODO,
    scheduleKind: ScheduleKind.TIMED,
    startAt: timestampOf(atWallTime(d, minute, ZONE)),
    endAt: timestampOf(atWallTime(d, minute + dur, ZONE)),
    tz: ZONE,
    ...over,
  });
}

/** `perDay` timed cards (15 to 60 minutes, overlapping) on every day of `from` … `to`. */
export function seedDays(from: number, to: number, perDay: number): Task[] {
  const tasks: Task[] = [];
  let n = 0;
  for (let day = from; day <= to; day++) {
    for (let i = 0; i < perDay; i++) {
      const start = (i * 97 + day * 13) % (24 * 60 - 60);
      tasks.push(timed(`t${n++}`, day, start, 15 + ((i * 7) % 4) * 15));
    }
  }
  return tasks;
}

/**
 * Mounts the calendar in a fixed 1400 × 900 box, with its scroller, commands, the recording UI
 * ports (`ui`; `editorOpen` is the app's `ui.editor() !== null`), `sidebar`, the drop-zone registry
 * `zones` (the app's, where the calendar registers its zone), `leftDate()` and `untilQuiet()`.
 * The selection (M4c) is the app's in miniature: `select(id, occurrence?)` sets `ui.selection()` and
 * the calendar's `selected`, `step(by)` is the app's `stepSelection` port over the calendar's export
 * (`ui.stepSelection` answers through it, so `nav.next` / `nav.prev` work), the `select` port (M5b
 * A21: a command moving the selection to an occurrence's copy) and the `follow` port (ADR 0023: the
 * move naming the selected item) move it too, `clearSelection` clears it, and with `keys` a focus
 * on a card or bar selects it (with its `data-occurrence`) and the window's keydown goes to
 * `commands.handleKey` as in `Shell`. With `selection` the app's real selection (`selection-harness`,
 * wired as `Shell` wires it) replaces all of that: its window listeners select by press and focus,
 * `selected`, `marked` and `group` are derived from it as `Shell` derives them, `onpick` is `Shell`'s day
 * select, `stepSelection` runs through its `step` (`shift+j` extends), and `selection`
 * (the returned `WiredSelection`) reads it; `select` / `setGroup` are then not used. `userId` is the
 * signed-in user whose `user_settings` row (`engine.settings`) the calendar's preferences and the
 * settings commands (`ctx.account`) read.
 */
export async function mountCalendar(
  engine: FakeEngine,
  view: CalendarView,
  o: { keys?: boolean; selection?: boolean; userId?: string; toolbarTarget?: HTMLElement; center?: Snippet; access?: CommandContext["access"] } = {},
) {
  await page.viewport(WIDTH, HEIGHT);
  const target = document.createElement("div");
  target.style.cssText = `width:${WIDTH}px;height:${HEIGHT}px;position:fixed;left:0;top:0;display:flex`;
  document.body.append(target);
  // The signed-in user: the commands' settings row (`ctx.account`) is the one the calendar's preferences read.
  const account = o.userId === undefined ? {} : { account: { account: { userId: o.userId } } as unknown as CommandContext["account"] };
  // The commands' clock is the calendar's (`today()` reads the real one): a completion moves a task to that today.
  const ctx = fakeContext(engine, { inboxId: () => "inbox", now: () => new Date(), ...account, ...(o.access ? { access: o.access } : {}) });
  const commands = createCommands({ ...ctx, calendar: view }, createRegistry(commandDefs));
  const editorOpen = () => ctx.ui.editor() !== null;
  const zones = createDropZones<DragItem>();
  const selected = new Cell<{ id: string; occurrence?: string } | undefined>(undefined);
  const group = new Cell<SelectionGroup | undefined>(undefined);
  // The app's overlay `calendars` (the Calendars window): `calendars.open` opens it, the window's close shuts it.
  const calendarsOpen = new Cell(false);
  ctx.ui.showOverlay.mockImplementation((ov) => void (calendarsOpen.value = ov === "calendars"));
  const wired = o.selection ? wireSelection({ ui: ctx.ui }) : undefined;
  // `Shell`'s `pick`: the day select over the real selection.
  const pick = (items: readonly SelectionItem[], how: "replace" | "add" | "toggle") => {
    if (how === "toggle") wired!.selection.toggleMany(items);
    else wired!.selection.selectMany(items, { add: how === "add" });
  };
  const props = {
    engine,
    commands,
    view,
    userId: o.userId,
    editorOpen,
    zones,
    get selected() {
      if (!wired) return selected.value;
      const c = wired.selection.current;
      return c && c.surface !== "sidebar" ? c : undefined;
    },
    get marked() {
      return wired?.selection.marked ?? false;
    },
    get group() {
      return wired ? wired.props.group : group.value;
    },
    get calendarsOpen() {
      return calendarsOpen.value;
    },
    oncloseCalendars: () => void (calendarsOpen.value = false),
    ...(wired ? { onpick: pick } : {}),
    ...(o.toolbarTarget ? { toolbarTarget: o.toolbarTarget } : {}),
    ...(o.center ? { center: o.center } : {}),
  };
  const screen = await render(Calendar, { target, props });
  /** Selects the item (as the app does on a focus or a press; the DOM follows at the next flush), or clears the selection with `undefined`. */
  const select = (id: string | undefined, occurrence?: string) => {
    const s = id === undefined ? undefined : occurrence === undefined ? { id } : { id, occurrence };
    if (wired) return wired.selection.set(s === undefined ? null : { ...s, surface: "calendar" });
    ctx.ui.setSelection(s === undefined ? null : { ...s, surface: "calendar" });
    selected.value = s;
  };
  /** The shared multi-set the app passes to both surfaces (`Shell`'s `group`): these items (≥ 2), or none with an empty call. */
  const setGroup = (...items: { id: string; occurrence?: string }[]) => {
    group.value =
      items.length < 2 ? undefined : { items: items.map((i) => ({ ...i, surface: "calendar" as const })), ids: new Set(items.map((i) => i.id)) };
  };
  /** The app's `stepSelection` port: the calendar moves focus, the returned item becomes the selection. */
  const step = (by: 1 | -1, extend = false) => {
    if (wired) return wired.selection.step(() => screen.component.stepSelection(by), extend && wired.selection.current !== null);
    const s = screen.component.stepSelection(by);
    if (s) select(s.id, s.occurrence);
    return s;
  };
  ctx.ui.stepSelection.mockImplementation((by, extend) => step(by, extend)?.id);
  if (!wired) {
    ctx.ui.select.mockImplementation((s) => select(s.id, s.occurrence));
    // ADR 0023's ports over the single selection: the move naming the selected item moves it; clear clears.
    ctx.ui.follow.mockImplementation((moves) => {
      const to = selected.value && moves.find((m) => sameSubject(m.from, selected.value!))?.to;
      if (to) select(to.id, to.occurrence);
    });
    ctx.ui.clearSelection.mockImplementation(() => select(undefined));
  }
  const onfocusin = (e: FocusEvent) => {
    const button = e.target instanceof Element ? e.target.closest("[data-task-item]")?.querySelector<HTMLElement>("[data-task-id]") : undefined;
    if (button?.dataset.taskId) select(button.dataset.taskId, button.dataset.occurrence);
  };
  const onkeydown = (e: KeyboardEvent) => {
    if (!e.defaultPrevented) commands.handleKey(e);
  };
  if (o.keys) {
    if (!wired) window.addEventListener("focusin", onfocusin);
    window.addEventListener("keydown", onkeydown);
  }
  await expect.poll(() => target.querySelector(".ribbon .card, .ribbon .date-cell")).toBeTruthy();
  const el = target.querySelector<HTMLElement>(".ribbon")!;
  let last = performance.now();
  el.addEventListener("scroll", () => (last = performance.now()));
  // The smooth scroll the calendar asked for last, until it gets there: on a loaded machine it can start more than
  // 300 ms after the call, and a quiet spell before its first event is no rest (make check, 2026-12-01).
  let jumpTo: number | undefined;
  const scrollTo = el.scrollTo.bind(el);
  el.scrollTo = ((o: ScrollToOptions) => {
    jumpTo = o.behavior === "smooth" ? o.left : undefined;
    scrollTo(o);
  }) as typeof el.scrollTo;
  const arrived = () => {
    if (jumpTo !== undefined && Math.abs(el.scrollLeft - jumpTo) < 1) jumpTo = undefined;
    return jumpTo === undefined;
  };
  /** The ISO date whose date cell starts at the grid's left edge, `undefined` between two edges. */
  const leftDate = () => {
    const gutter = parseFloat(el.style.getPropertyValue("--gutter-w"));
    const edge = el.getBoundingClientRect().left + gutter;
    return [...el.querySelectorAll<HTMLElement>(".date-cell[data-date]")].find((c) => Math.abs(c.getBoundingClientRect().left - edge) < 1)
      ?.dataset.date;
  };
  /**
   * Waits until a smooth scroll the calendar asked for has arrived and nothing scrolled for 300 ms and 12 frames in a
   * row since the call or the last scroll (the ribbon rests 150 ms after a scroll). By the time alone, a loaded machine
   * that drew no frame for 300 ms looked still: its scroll's event comes with the next frame.
   */
  const untilQuiet = async () => {
    const end = performance.now() + 10_000;
    last = Math.max(last, performance.now());
    for (let seen = last, still = 0; !(arrived() && still >= 12 && performance.now() - last >= 300); still++) {
      if (performance.now() > end) throw new Error("the calendar never came to rest");
      await nextFrame();
      if (seen !== last) [seen, still] = [last, 0];
    }
  };
  return {
    el,
    /** The box the calendar is mounted in (`WIDTH` × `HEIGHT`): a test sets its width as the shell's sidebar resize does. */
    host: target,
    engine,
    commands,
    ui: ctx.ui,
    /** The sidebar's view state: a test sets `targetListId` for where `task.create` puts a task (the Inbox otherwise). */
    sidebar: ctx.view,
    zones,
    leftDate,
    untilQuiet,
    /** The calendar's exports (`stepSelection`, `openDraftAtSlot`, `focusScroller`). */
    calendar: screen.component,
    /** The real selection, wired as `Shell` wires it (with `selection: true`). */
    selection: wired,
    select,
    /** Sets (or, with fewer than two items, clears) the calendar's `group`. */
    setGroup,
    step,
    unmount: () => {
      wired?.dispose();
      window.removeEventListener("focusin", onfocusin);
      window.removeEventListener("keydown", onkeydown);
      screen.unmount();
      target.remove();
    },
  };
}

export const isoOf = (day: number) => dateOfEpochDay(day).toString();

/**
 * The ribbon's column width, px: its days area's width over its `--canvas-days` columns (a fraction of a px, ADR 0075;
 * a day box's rect is rounded to the layout's 1/64 px, which a far offset multiplies).
 */
export function colWOf(ribbon: HTMLElement): number {
  const canvas = ribbon.querySelector<HTMLElement>(".canvas")!;
  return parseFloat(canvas.querySelector<HTMLElement>(".days")!.style.width) / parseFloat(canvas.style.getPropertyValue("--canvas-days"));
}
