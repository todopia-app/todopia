<script lang="ts">
  import { flushSync, onMount, tick, untrack } from "svelte";
  import { t as tr, tx } from "../../core/i18n";
  import { inTextField, toggleKey, type CalendarScrollTarget, type CalendarView, type Commands, type SelectionGroup, type SelectionItem } from "../../commands";
  import { uuidv7 } from "../../core/id";
  import { dateOfEpochDay, formatDay, formatTime } from "../../core/time";
  import { headerOrder, itemKey, MIN_PACK_MIN, parseItemKey } from "../../model/calendar";
  import { MAX_HEADER_LANES } from "../../model/calendar-view";
  import type { DragItem } from "../../model/drop";
  import { currentOccurrence, isOccurrence } from "../../model/repeat";
  import { weekStartDay } from "../../model/ribbon";
  import { sameSchedule, scheduleOf, slotSchedule, type Schedule } from "../../model/schedule";
  import { hueOf } from "../../model/list";
  import { preferences } from "../../model/settings";
  import { inboxId } from "../../model/tasks";
  import { axisOf, hiddenWhole, isIdentity, nightPieces, sameAxis, yAt, type TimeAxis } from "../../model/time-axis";
  import type { SyncEngine } from "../../sync";
  import { DragGhost, TaskRow, type DropZones } from "../../widgets";
  import type { BandHit } from "./band";
  import { loadBand, loadedBand } from "./band-chunk";
  import { createCalendarState, HEADER_PAD, LANE_PX } from "./calendar-state.svelte";
  import AllDayCorner from "./AllDayCorner.svelte";
  import DateCell from "./DateCell.svelte";
  import DayColumn from "./DayColumn.svelte";
  import type { DraftState } from "./Draft.svelte";
  import { loadDraft, loadedDraft } from "./draft-chunk";
  import { loadNight, loadedNight } from "./night-chunk";
  import { loadTaskMenu, loadedTaskMenu } from "./task-menu-chunk";
  import { createForecast } from "./forecast.svelte";
  import { createGestures } from "./gestures.svelte";
  import Ghost, { shapeOf } from "./Ghost.svelte";
  import HeaderLanes from "./HeaderLanes.svelte";
  import HourLabels from "./HourLabels.svelte";
  import HourLines from "./HourLines.svelte";
  import { dayPick, draftSlot, firstVisibleKey, readingOrder, survivor, type OrderHeaderItem } from "./keyboard";
  import NowLine from "./NowLine.svelte";
  import { pressSink } from "./press";
  import Ribbon, { type DayRange } from "./Ribbon.svelte";
  import Toolbar, { type ToolbarSlots } from "./Toolbar.svelte";

  // The calendar (spec M3a §6.1–§6.4): the toolbar (`‹ ›`, Today, the month, the view switch with
  // the N menu) over the ribbon, which it fills with the date row, the header lanes, one
  // `DayColumn` per rendered day and the hour gutter. The per-device view state is `view` (app's
  // `CalendarView`); the calendar registers itself there on mount (`attach`), answering
  // `scrollTo` for `calendar.today` / `prev` / `next`. Every action is a command. M3b: the gesture
  // controller (`gestures.svelte.ts`) on the ribbon's scroller moves and resizes cards and bars and
  // draws new ones, its ghost drawn in the ribbon's overlays; `editorOpen` (ruling R1) tells it an
  // editor is open. A create leaves a draft (below), calendar UI state until it is named. `zones`
  // (M3b §6): the calendar registers its drop zone there, so the sidebar's drag can drop a task on
  // the grid or the header without the two features knowing each other. On touch (§5.3) a hold
  // lifts a card or bar (the controller's `lifted`), announced once in a polite live region.
  // M4c (§7): the ribbon box is the `calendar` selection surface; the calendar is one Tab stop
  // (roving `tabindex` over the reading order of the visible days), walked by `stepSelection`
  // (`j` / `k`); focus survives its card remounting; this tab's keyboard move of the selected task
  // reveals it; `openDraftAtSlot` is the keyboard draft, and a draft left by Tab resolves. M5b
  // (spec §6.1, ADR 0017): items are keyed (`itemKey`: a task, or `<id>/<date>` for a virtual
  // occurrence of a series): the reading order, the roving stop, focus survival, the reveal and the
  // gestures' source and lifted item all compare keys; `selected` (the app's selection: a task and
  // an occurrence) names one item, and `stepSelection` answers with its task and occurrence.
  let {
    engine,
    commands,
    view,
    userId,
    editorOpen,
    zones,
    selected,
    marked = false,
    group,
    onpick,
    openOn,
    ...toolbar
  }: {
    engine: SyncEngine;
    commands: Commands;
    view: CalendarView;
    userId: string | undefined;
    /** An editor (popover or dialog) is open: a click on empty space that began then only closes it. */
    editorOpen: () => boolean;
    /** The app's drop-zone registry for this engine (one per engine, shared with the sidebar). */
    zones: DropZones<DragItem>;
    /** The selected item (M4c §7.1; M5b: a task and, on a series' card, its occurrence): outlined, the Tab stop while in view, where `j` / `k` start. */
    selected?: { id: string; occurrence?: string };
    /** The selection was made by a selection gesture (⌘ / Shift click, a day select, the band; ADR 0023, owner bugs): a lone `selected` is outlined as a set's member, in every input mode. */
    marked?: boolean;
    /** The selection's multi-set (≥ 2 items; ADR 0023, from `app`, whichever surface picked its members): every item of its tasks is outlined. */
    group?: SelectionGroup;
    /** A click on a date label (spec §6.3): that day's items, or the days from the last clicked one, to `replace` the selection with, `add` to it, or `toggle` (all selected: removed, else added). */
    onpick?: (items: readonly SelectionItem[], how: "replace" | "add" | "toggle") => void;
    /** The left day to open on in Day and N days, from today and the number of days (the demo's week); absent: today. */
    openOn?: (today: number, days: number) => number;
  } & ToolbarSlots = $props();

  const NO_KEYS: ReadonlySet<string> = new Set();

  // The engine and the view state are fixed for this instance (`app` re-creates it per engine).
  const e = untrack(() => engine);
  const v = untrack(() => view);

  const cal = createCalendarState(e);
  onMount(() => cal.start());

  const prefs = $derived(preferences(e, userId));
  // The night is collapsed whenever the calendar mounts (spec 2026-11-30 §2: the open state is never kept), and closes
  // when the night stops being hidden (here or from another device), so hiding it again shows it collapsed.
  untrack(() => v.setNightOpen(false));
  $effect(() => {
    if (!prefs.night.hidden && v.nightOpen) untrack(() => v.setNightOpen(false));
  });
  /** The last axis `axis` answered (plain, not state: the derived's own memory). */
  let lastAxis: TimeAxis | undefined;
  const weekStart = $derived(prefs.weekStart);
  /**
   * Hide the night (spec 2026-11-30 §3): the axis asked of the ribbon, from the synced night and the
   * device's open state. What is placed in the body follows the axis the ribbon SHOWS (its snippets'
   * argument), which lags this one while a gesture holds the ribbon.
   */
  const axis = $derived.by(() => {
    const next = axisOf(prefs.night, v.nightOpen);
    // `preferences()` builds a new `night` on every settings change: an unrelated one (the motto, …)
    // keeps the axis object, so the ribbon, the cards' places and the hour lines are not re-derived.
    if (lastAxis !== undefined && sameAxis(lastAxis, next)) return lastAxis;
    return (lastAxis = next);
  });
  const days = $derived(v.visibleDays);
  // The night's strip, chips and gutter controls (spec 2026-11-30 §2): a lazy chunk, which `app` starts loading as soon
  // as the settings row says the night is hidden (eagerly, before this mounts); taken at once when it has landed, else
  // loaded here too (the fallback) and mounted when it lands; until then the grid is already placed on the axis (the
  // shell's), only these wait. A failed load is reported and retried by the next mount or the next settings change
  // while the night is hidden.
  let Night = $state.raw(loadedNight());
  $effect(() => {
    if (!prefs.night.hidden || Night) return;
    void loadNight().then(
      (m) => (Night = m),
      (error: unknown) => console.warn("calendar: the night strip's chunk did not load; the next mount retries", error),
    );
  });
  /** A handle's live range while it drags (spec §5 Handles): the wash and the handles follow it; none otherwise. */
  let nightPreview = $state.raw<{ start: number; end: number }>();
  const nightRange = $derived(nightPreview ?? prefs.night);
  /** The night's pieces as the range shows them (a handle's preview included): its hours are dimmed while it is open. */
  const nightDim = $derived(nightPieces(nightRange.start, nightRange.end));

  /** Where `t` goes: in Week, the week start containing today; else today on the left. */
  const homeDay = () => (v.view === "week" ? weekStartDay(cal.today, weekStart) : cal.today);

  // Opens at today on every start (spec §2), the current time at a third of the height. (The
  // window always contains today then, so spec §6.2's "08:00 when today is not visible" never
  // applies at the first show.)
  const initialDay = untrack(() => (openOn && v.view !== "week" ? openOn(cal.today, days) : homeDay()));
  const initialMinute = untrack(() => cal.nowMin);

  /** The room `keepAbove` leaves under the dropped card's point. */
  const KEEP_PX = 56;
  let ribbon = $state<Ribbon>();
  /** The left visible day, for the month label: read at each window change and rest. */
  let left = $state(initialDay);
  const readLeft = () => {
    if (ribbon) left = ribbon.leftDay();
  };

  // R8: quick period jumps accumulate. While a smooth jump is in flight, the next `by` moves its
  // target, not the left day it is passing; the rest ends the run.
  let pending: number | undefined;

  function scrollTo(t: CalendarScrollTarget) {
    if (!ribbon) return;
    // A period jump is a user scroll: it lowers a lifted card (§5.3).
    gestures.lower();
    // A day (Go to date, M4c A19): Week shows it from the start of its week.
    const target =
      "today" in t ? homeDay() : "day" in t ? (v.view === "week" ? weekStartDay(t.day, weekStart) : t.day) : (pending ?? ribbon.leftDay()) + t.by * days;
    pending = target;
    ribbon.scrollToDay(target, true);
  }

  onMount(() => v.attach({ scrollTo }));

  // Week shows whole weeks: switching to it, or a new week start (here, or from another device
  // through sync), aligns the left day to the start of its week. Day and N days keep the left day.
  // After the update (`tick`): the ribbon re-measures for the new number of days in its own effect
  // first, keeping the left day; the alignment then moves from there, before the frame is painted.
  $effect(() => {
    const kind = v.view;
    const first = weekStart;
    if (kind !== "week") return;
    void tick().then(() => {
      if (!ribbon || v.view !== "week") return;
      const at = ribbon.leftDay();
      const start = weekStartDay(at, first);
      if (start === at) return;
      pending = undefined;
      ribbon.scrollToDay(start, false);
      readLeft();
    });
  });

  /**
   * `app`'s focus port for `{kind: "calendar"}`: the ribbon's scroller takes focus, so the arrow keys act on it.
   * Without scrolling: a focus's reveal stops a smooth jump in flight (Chromium and WebKit), and Go to date
   * scrolls and then focuses in one run (UX polish 4: a day picked in the month dropdown stayed put).
   */
  export function focusScroller(): void {
    ribbon?.scroller()?.focus({ preventScroll: true });
  }

  /** What was dropped at `y` stays in view once the calendar ends at `top` (client px; `app`'s sheet of lists comes back under it). */
  export function keepAbove(y: number, top: number): void {
    const by = y - (top - KEEP_PX);
    if (by <= 0) return;
    // Once the calendar has its new height: until then it may have no room to scroll.
    requestAnimationFrame(() => ribbon?.scroller()?.scrollBy({ top: by, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }));
  }

  function onwindow(r: DayRange) {
    cal.setWindow(r);
    readLeft();
    if (awaited !== undefined) void tick().then(focusAwaited);
  }

  function onrest() {
    pending = undefined;
    cal.rest();
    readLeft();
    if (awaited !== undefined) void tick().then(focusAwaited);
  }

  const dropZones = untrack(() => zones);
  /** `DragGhost`'s view of the gesture's floating row copy. */
  const floatingGhost = {
    get ghost() {
      return gestures.floating;
    },
  };
  const gestures = createGestures({
    ribbon: () => ribbon,
    engine: e,
    commands: untrack(() => commands),
    zone: () => cal.zone,
    prefs: () => prefs,
    editorOpen: () => editorOpen(),
    header: () => cal.header,
    headerMaxLanes: () => MAX_HEADER_LANES,
    onband: addBand,
    // A drag of a member's body moves the whole set (spec §6.1): its items and the keys its outline uses.
    group: () => (group === undefined ? undefined : { items: group.items, keys: groupKeys }),
    zones: dropZones,
    draft: () => draft,
    // A gesture held on a collapsed night's strip opens it, and collapses it again when it ends (spec 2026-11-30 §5).
    setNightOpen: (open) => v.setNightOpen(open),
  });
  onMount(() => {
    const scroller = ribbon?.scroller();
    const detach = scroller ? gestures.attach(scroller) : undefined;
    const unregister = dropZones.register(gestures.zone);
    return () => {
      unregister();
      detach?.();
      gestures.dispose();
    };
  });

  // The lifted card (touch, §5.3) lowers on a view change (`d` / `w` / `m`, N) and when its task
  // leaves the calendar (trashed or unscheduled, here or on another device).
  $effect(() => {
    void v.view;
    void days;
    untrack(() => gestures.lower());
  });
  $effect(() => {
    const key = gestures.lifted;
    if (key === undefined) return;
    const { task: id, occ } = parseItemKey(key);
    const t = e.tasks.get(id);
    if (!t || t.deletedAt || scheduleOf(t).kind === "none" || (occ !== undefined && !isOccurrence(t, occ))) untrack(() => gestures.lower());
  });

  // The draft (M3b spec §5.4): a create gesture, or a click on an empty slot or header cell, leaves a
  // titled-in-place ghost. It is UI state, not data: nothing is in the store until it is created
  // (`task.create`, one undo step). `Enter` creates it; `Esc` discards it; a press outside creates
  // it when it has a title and discards it when it has none (a new gesture starts with that press).
  let draft = $state<DraftState>();
  // `Draft` is a lazy chunk (M5c R1), taken at once when `app`'s idle preload has landed, else loaded
  // by the first draft (it renders when the chunk lands, its field focused on mount). A failed load
  // leaves the draft unrendered; the next one retries.
  let DraftView = $state(loadedDraft()?.default);
  /** The lift listeners of touches that went down outside the draft and are still down. */
  const lifts: (() => void)[] = [];
  /** Opens a draft (a create gesture, or the keyboard's `openDraftAtSlot`); an open one is resolved first. */
  function openDraft(schedule: Schedule) {
    // Without access no draft opens (billing spec §5.4): the paywall does. (The press starts no gesture then, so this is
    // the guard of any other caller.)
    if (!commands.canEdit) return void commands.run("billing.open");
    // A touch hold opens its draft while that touch is still down: the draft it went down outside
    // of is resolved now, not by its lift (which would resolve the new one).
    for (const stop of lifts.slice()) stop();
    resolveDraft();
    draft = { schedule, title: "" };
    if (!DraftView) void loadDraft().then((m) => (DraftView = m.default), () => {});
  }
  gestures.ondraft = openDraft;
  // A drag of the draft drops it at a new schedule: the same draft there, its title kept (UI state, no undo step).
  gestures.ondraftmove = (schedule) => {
    if (draft) draft.schedule = schedule;
  };

  /**
   * Removes the draft. Its field loses the focus first: WebKit was seen (e2e, under load, one run
   * in about ten) scrolling the ribbon to 0, 0 a frame after the focused field was removed.
   */
  function clearDraft() {
    if (document.activeElement instanceof HTMLElement && document.activeElement.closest("[data-draft]")) document.activeElement.blur();
    draft = undefined;
  }

  /**
   * Creates the draft's task when it has a title (with a client-made id, M4c A20), and in any case
   * clears it. `focus` (`Enter`): the new card takes the focus, which selects it. `left` (a Tab out,
   * A21): the field has already lost the focus, so it is not blurred.
   */
  function resolveDraft(o: { focus?: boolean; left?: boolean } = {}) {
    const d = draft;
    if (!d) return;
    if (o.left) draft = undefined;
    else clearDraft();
    const title = d.title.trim();
    if (!title) return;
    const id = uuidv7();
    if (commands.run("task.create", { id, title, schedule: d.schedule }) === "ran" && o.focus) void tick().then(() => focusItem(id));
  }
  /** `Enter`: creates a titled draft; an empty one waits for its title. */
  function submitDraft() {
    if (draft?.title.trim()) resolveDraft({ focus: true });
  }
  /**
   * Focus left the draft's field for `to`. Into a dialog outside the calendar (the palette, the
   * cheat sheet: controller ruling C3) it stays, as on the window's blur; else it resolves (A21).
   */
  const leaveDraft = (to: Element) => {
    if (to.closest("[role=dialog]") && !box?.contains(to)) return;
    resolveDraft({ left: true });
  };

  /**
   * The keyboard draft (M4c A20, the focus port's `calendarDraft`): today's next quarter hour when
   * today is visible, else 09:00 on the left day, for the default duration; the grid scrolls the
   * slot into view (at once, or after the re-measure of a ribbon shown in this same turn), the
   * draft's field is focused at once.
   */
  export function openDraftAtSlot(): void {
    // Without access (billing spec §5.4) `calendar.newTask` is refused before its port; nothing scrolls or opens.
    if (!commands.canEdit) return;
    const dur = prefs.defaultDurationMin;
    const at = ribbon?.leftDay() ?? left;
    const slot = draftSlot({ today: cal.today, left: at, days, nowMin: cal.nowMin, durationMin: dur }, axis);
    // A slot left inside a collapsed night (no visible time fits after it that day) opens it first (the reveal rule).
    if (hiddenWhole(axis, slot.minute, slot.minute + dur) !== null) openNight();
    // The scroll waits for the ribbon's box (a narrow pane shown in this same turn re-measures a
    // frame later); the draft opens and takes focus now, inside the user's gesture.
    ribbon?.afterMeasure(() => {
      const r = rows();
      if (r) scrollRows(r, r.y(slot.minute), r.y(slot.minute + Math.max(dur, MIN_PACK_MIN)), "third");
    });
    openDraft(slotSchedule(dateOfEpochDay(slot.day), slot.minute, dur, cal.zone));
  }

  // A press outside the draft resolves it before anything else (this listener registers after the
  // gesture controller's, so the controller has read "an editor is open" by then). Scrolling never
  // clears it: a press on the scroller's own scrollbar (its target is the scroller itself, which
  // no content press has) is not a press outside, and a touch, which may be the start of a scroll,
  // counts when it is lifted.
  onMount(() => {
    const scroller = ribbon?.scroller();
    const outside = (e: PointerEvent) => {
      if (!draft || e.target === scroller || (e.target instanceof Element && e.target.closest("[data-draft]"))) return;
      if (e.pointerType !== "touch") return resolveDraft();
      const stop = () => {
        window.removeEventListener("pointerup", lift, true);
        window.removeEventListener("pointercancel", lift, true);
        lifts.splice(lifts.indexOf(stop), 1);
      };
      const lift = (up: PointerEvent) => {
        if (up.pointerId !== e.pointerId) return;
        stop();
        if (up.type === "pointerup") resolveDraft();
      };
      window.addEventListener("pointerup", lift, true);
      window.addEventListener("pointercancel", lift, true);
      lifts.push(stop);
    };
    window.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      for (const stop of lifts.slice()) stop();
    };
  });

  // M4c §7.2: the reading order of the days on screen at the last rest (the ribbon's
  // `visibleDays()`: not while scrolling, so an auto-scrolling gesture changes no other card,
  // invariant 12): each day's header bars by lane, then its cards by start. Exactly one card or bar
  // button is a Tab stop: the selected one while it is in the order, else the first.
  let box = $state<HTMLElement>();
  /** The task items of a day's list (an external event's are not, ADR 0045); the same array when it has none. */
  const tasksOnly = <T extends { event?: true }>(items: readonly T[]): readonly T[] => (items.some((i) => i.event) ? items.filter((i) => !i.event) : items);
  const order = $derived.by(() => {
    const on = ribbon?.visibleDays() ?? { from: initialDay, to: initialDay + days - 1 };
    const h = cal.header;
    const bars: OrderHeaderItem[] = [];
    for (const l of h.lanes) {
      const it = h.items.get(l.id);
      // External events (ADR 0045) are no tasks: never in the reading order (j / k, the Tab stop).
      if (it && !it.event) bars.push({ id: it.id, from: it.from, to: it.to, lane: l.lane });
    }
    return readingOrder(on.from, on.to, bars, (d) => tasksOnly(cal.day(d).cards));
  });
  /** A selected item's key: a virtual occurrence's own, else the task's (its current occurrence's card). */
  const keyOf = ({ id, occurrence }: { id: string; occurrence?: string }) => {
    const t = occurrence === undefined ? undefined : e.tasks.get(id);
    return itemKey(id, occurrence, t !== undefined && occurrence !== currentOccurrence(t));
  };
  const selectedKey = $derived(selected && keyOf(selected));
  /**
   * The item keys of the multi-set, one `Set` for the grid (ADR 0023): each card and bar derives its own
   * boolean from it, so a toggle restyles only the items whose state changed. An item without an
   * occurrence is the task's current card; none (a shared empty set, so no day re-renders) without a set —
   * except a lone `marked` item, a set of one (owner bugs, ADR 0023: a ⌘-click shows what it selected).
   */
  const groupKeys = $derived.by((): ReadonlySet<string> =>
    group !== undefined ? new Set(group.items.map(keyOf)) : marked && selectedKey !== undefined ? new Set([selectedKey]) : NO_KEYS,
  );
  // The rubber band's hits (spec §6.2) are outlined live with the set: one `Set` per change of the hits, not per frame.
  const bandKeys = $derived(gestures.band?.hits);
  const setKeys = $derived(bandKeys?.size ? new Set([...groupKeys, ...bandKeys]) : groupKeys);
  /** A laid-out item as a selection item (its `occ` names a series' current card too, as `data-occurrence` does: pre-flight F7). */
  const picked = (i: { task: string; occ?: string }): SelectionItem =>
    i.occ === undefined ? { id: i.task, surface: "calendar" } : { id: i.task, surface: "calendar", occurrence: i.occ };
  // Day select (spec §6.3, D10): a date label picks the items of its day, from the laid-out items
  // (`task`, `occ`: a series' current card names its occurrence, as `data-occurrence` does), never from
  // a key or the DOM. Shift picks the days from the last plain or ⌘-clicked label to this one (it stays
  // the anchor, as the sidebar's does).
  let pickedDay: number | undefined;
  function pickDay(day: number, ev: MouseEvent) {
    if (!onpick) return;
    const how = toggleKey(ev) ? "toggle" : "replace";
    const range = how === "replace" && ev.shiftKey && pickedDay !== undefined;
    if (!range) pickedDay = day;
    const lane = new Map(cal.header.lanes.map((l) => [l.id, l.lane]));
    const from = range ? Math.min(pickedDay!, day) : day;
    const to = range ? Math.max(pickedDay!, day) : day;
    const items: SelectionItem[] = [];
    for (let d = from; d <= to; d++) {
      const day = cal.day(d);
      const bars = tasksOnly(day.header);
      const cards = tasksOnly(day.cards);
      const byKey = new Map<string, { task: string; occ?: string }>(); // eslint-disable-line svelte/prefer-svelte-reactivity -- a scratch map, never rendered
      for (const i of [...bars, ...cards]) byKey.set(i.id, i);
      const order = [...bars].sort(headerOrder).map((b) => ({ id: b.id, from: b.from, to: b.to, lane: lane.get(b.id) ?? 0 }));
      for (const key of dayPick(d, order, cards)) items.push(picked(byKey.get(key)!));
    }
    onpick(items, how);
  }
  /** The rubber band's release (spec §6.2): the laid-out items it crossed are added to the selection. */
  function addBand(hits: readonly BandHit[]) {
    const items: SelectionItem[] = [];
    for (const { key, day } of hits) {
      const d = cal.day(day);
      const i = d.grid.find((g) => g.id === key) ?? d.header.find((b) => b.id === key);
      if (i) items.push(picked(i));
    }
    if (items.length > 0) onpick?.(items, "add");
  }
  // A group drag's ghosts (spec §6.1) are the band chunk's `GroupGhost`, drawn once it has loaded (the
  // gesture controller loads it when a group drag starts before `app`'s idle preload landed): asked again
  // with the group view, which changes every frame of the drag.
  const groupGhost = () => loadedBand()?.GroupGhost;
  // `Shift` or `⌥` held (window keys; a blur resets): the empty grid and header show the band's crosshair,
  // not during a drag (a ⌥-drag copies: its cursor is `copy`). The first press also asks for the band's
  // chunk, should `app`'s idle preload not have landed yet. A key typed in a text field counts as no
  // modifier (a capital letter restyles nothing; a modifier released there resets).
  let bandKey = $state(false);
  const bandReady = $derived(bandKey && gestures.ghost === undefined && gestures.group === undefined);
  onMount(() => {
    const keys = (k: KeyboardEvent) => {
      bandKey = (k.shiftKey || k.altKey) && !inTextField(k.target);
      if (bandKey) void loadBand().catch(() => {});
    };
    const blur = () => (bandKey = false);
    window.addEventListener("keydown", keys, true);
    window.addEventListener("keyup", keys, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", keys, true);
      window.removeEventListener("keyup", keys, true);
      window.removeEventListener("blur", blur);
    };
  });
  /**
   * Hide the night (spec 2026-11-30 §6): the keys of the order's cards wholly inside a collapsed piece (not drawn, counted
   * on the strip). They stay in the order (`j` / `k` land on them and reveal them), never the roving stop: with none
   * selected the stop is the first visible item; a hidden selected one lends the stop to it, and Tab onto it reveals the
   * selected card instead (`ontab`). None on the identity (nothing is asked).
   */
  const hiddenKeys = $derived.by((): ReadonlySet<string> => {
    const a = axis;
    if (isIdentity(a)) return NO_KEYS;
    const on = ribbon?.visibleDays() ?? { from: initialDay, to: initialDay + days - 1 };
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a derived's fresh value, never mutated after it is returned
    const out = new Set<string>();
    for (let d = on.from; d <= on.to; d++) for (const c of cal.day(d).cards) if (hiddenWhole(a, c.startMin, c.endMin) !== null) out.add(c.id);
    return out;
  });
  const isHidden = (key: string) => hiddenKeys.has(key);
  const roving = $derived(selectedKey !== undefined && order.includes(selectedKey) && !isHidden(selectedKey) ? selectedKey : firstVisibleKey(order, isHidden));
  /**
   * The reveal rule (spec 2026-11-30 §6): a reveal of an item wholly inside a collapsed night opens it first — not
   * auto-opened, so it stays open — and the ribbon shows the open axis at once (its anchoring keeps the strip's top in
   * place), so the item is rendered and measured right after (the ribbon's own axis change flushes so too). Not while
   * a gesture holds the ribbon (a key pressed mid-drag): its axis waits for the release, so nothing would be shown.
   */
  function openNight() {
    if (ribbon?.isHeld()) return;
    v.setNightOpen(true);
    // Also called inside an effect (`reveal`): allowed without `experimental.async`, as `Ribbon.setAxis` does.
    flushSync();
  }

  const itemOf = (key: string) => box?.querySelector<HTMLElement>(`[data-task-item][data-key="${CSS.escape(key)}"] [data-task-open]`) ?? undefined;

  type Rows = { sc: HTMLElement; top: number; bottom: number; y: (minute: number) => number };
  /** The grid's visible rows (client px, below the sticky date row and header) and a wall minute's y; none while hidden. */
  function rows(): Rows | undefined {
    const sc = ribbon?.scroller();
    const head = box?.querySelector("[data-header-box]");
    const col = box?.querySelector(".day[data-date]");
    if (!sc || !head || !col || sc.clientHeight === 0) return undefined;
    const c = col.getBoundingClientRect();
    // Through the axis shown (a collapsed night's strips are a fixed height, not minutes).
    const g = ribbon!.geometry();
    return {
      sc,
      top: head.getBoundingClientRect().bottom,
      bottom: sc.getBoundingClientRect().top + sc.clientHeight,
      y: (minute: number) => c.top + yAt(g.axis, minute, g.pxPerMin),
    };
  }
  /**
   * Shows `top` … `bottom` (client px) in the visible rows, scrolling only vertically: by the least
   * (`nearest`, a reveal) or with `top` at a third of them (`third`, the keyboard draft's slot).
   */
  function scrollRows(r: Rows, top: number, bottom: number, anchor: "nearest" | "third") {
    if (top >= r.top && bottom <= r.bottom) return;
    if (anchor === "third") r.sc.scrollTop += top - (r.top + (r.bottom - r.top) / 3);
    else if (top < r.top) r.sc.scrollTop -= r.top - top;
    else r.sc.scrollTop += Math.min(bottom - r.bottom, top - r.top);
  }

  /**
   * Scrolls the all-day lanes (when they scroll: more lanes than shown) by the least that shows the
   * lane of the bar holding `el`: the bar with its 2 px inset above, and below its inset plus the
   * header's padding (so the last lane reaches the end and the fade goes). Vertical only.
   */
  function revealInLanes(el: HTMLElement) {
    const lanes = el.closest<HTMLElement>("[data-header-box]");
    const bar = el.closest("[data-task-item]");
    if (!lanes || !bar) return;
    const box = lanes.getBoundingClientRect();
    const at = bar.getBoundingClientRect();
    const top = at.top - 2;
    const bottom = at.bottom + 2 + HEADER_PAD;
    if (top < box.top) lanes.scrollTop -= box.top - top;
    else if (bottom > box.bottom) lanes.scrollTop += bottom - box.bottom;
  }

  /**
   * Focuses a card's or bar's button without scrolling sideways (WebKit reveals a focused element
   * even with `preventScroll`: put back, the all-day lanes' own scroll too), and with `reveal`
   * scrolls a card's rows, or a bar's lanes, into view.
   */
  function focusItem(key: string, reveal = true): boolean {
    const el = itemOf(key);
    const sc = ribbon?.scroller();
    if (!el || !sc) return false;
    const lanes = el.closest<HTMLElement>("[data-header-box]");
    const x = sc.scrollLeft;
    const y = sc.scrollTop;
    const ly = lanes?.scrollTop ?? 0;
    el.focus({ preventScroll: true });
    if (sc.scrollLeft !== x || sc.scrollTop !== y) sc.scrollTo({ left: x, top: y, behavior: "instant" });
    if (lanes && lanes.scrollTop !== ly) lanes.scrollTop = ly;
    if (!reveal) return true;
    if (lanes) {
      revealInLanes(el);
      return true;
    }
    const r = rows();
    if (r) {
      const at = el.getBoundingClientRect();
      scrollRows(r, at.top, at.bottom, "nearest");
    }
    return true;
  }

  /**
   * `j` / `k` (M4c §7.3, A14): the next / previous item of the reading order from the selected one
   * (none in it: the first for `j`, the last for `k`), focused and revealed vertically; nothing at
   * either end. Never scrolls sideways. The item's task and its occurrence, if any, are the selection.
   */
  export function stepSelection(by: 1 | -1): SelectionItem | undefined {
    const at = selectedKey === undefined ? -1 : order.indexOf(selectedKey);
    const key = at < 0 ? (by === 1 ? order[0] : order.at(-1)) : order[at + by];
    if (key === undefined) return undefined;
    if (isHidden(key)) openNight();
    if (!focusItem(key)) return undefined;
    const button = itemOf(key)!;
    const occurrence = button.dataset.occurrence;
    const id = button.dataset.taskId!;
    return occurrence === undefined ? { id, surface: "calendar" } : { id, surface: "calendar", occurrence };
  }

  // Focus survival (§7.5): before an update that changes the order, note the item holding focus;
  // after it, when focus fell to the page, the same item if it is rendered (its card remounted on
  // another day), else — only when the item left the order (trashed, moved off the days on screen),
  // not when its column merely left the window (a scroll) — the next (or previous) item still
  // there. Never scrolls. (Items by key.) M5b A21: when the same update moved the selection to
  // another item (a key that consumed the selected occurrence: `x`, `shift+→`, `select({id: copy})`),
  // focus goes to that item — never the old key's card at its next date nor a neighbour, whose focus
  // would select it back — or, while it is not rendered, nowhere (the reveal below awaits it).
  let shown: readonly string[] = [];
  let held: string | undefined;
  const focusedItem = () => {
    const a = document.activeElement;
    if (!(a instanceof HTMLElement) || !box?.contains(a)) return undefined;
    return a.closest<HTMLElement>("[data-task-item]")?.dataset.key;
  };
  const focusLost = () => document.activeElement === null || document.activeElement === document.body;
  $effect.pre(() => {
    void order;
    held = untrack(focusedItem);
  });
  $effect(() => {
    const o = order;
    const prev = shown;
    shown = o;
    const id = held;
    held = undefined;
    if (id === undefined) return;
    untrack(() => {
      const moved = selectedKey;
      if (moved !== undefined && moved !== id) {
        if (focusLost() || box?.contains(document.activeElement)) focusItem(moved, false);
        return;
      }
      if (!focusLost()) return;
      if (focusItem(id, false) || o.includes(id)) return;
      const next = survivor(prev, o, id);
      if (next !== undefined) focusItem(next, false);
    });
  });

  // The one automatic scroll M4c adds (A17, §7.4): after this tab's command started by a key (a
  // window `keydown`, capture: a pointer gesture's drop never scrolls) changed the selected task's
  // schedule while focus was in the calendar, its item is revealed: its rows into view (by its wall
  // minutes against a rendered column, first: a programmatic `scrollTop` would cancel a smooth
  // `scrollLeft`), and when its days are off screen the ribbon goes there (the nearest edge; Week:
  // its week). Both conditions are read when the command starts, before the DOM update can unmount
  // the focused card. A card whose item is not rendered yet (moves faster than the scroll) is
  // `awaited`: focused once it mounts (a window change or rest), unless focus went elsewhere. A
  // remote change or the editor's own moves never scroll.
  let keyed = false;
  /** The key being handled is Tab (until the next macrotask). */
  let tabbed = false;
  let reveals = false;
  /** The selected item's key that takes the focus once rendered (its card went off the window). */
  let awaited: string | undefined;
  onMount(() => {
    const onkey = (k: KeyboardEvent) => {
      keyed = true;
      tabbed = k.key === "Tab";
      setTimeout(() => (keyed = tabbed = false));
    };
    window.addEventListener("keydown", onkey, true);
    // Tab onto the calendar's stop while the selected item is hidden (spec 2026-11-30 §6, §8.14): the reveal rule — the
    // night opens and the selected card takes the focus; the stop's own `focusin` never reaches the selection.
    const ontab = (ev: FocusEvent) => {
      const key = selectedKey;
      if (!tabbed || key === undefined || !isHidden(key) || !(ev.target instanceof Element) || !ev.target.closest("[data-task-item]")) return;
      ev.stopPropagation();
      openNight();
      focusItem(key);
    };
    box?.addEventListener("focusin", ontab, true);
    const off = commands.onHistoryChange(() => {
      reveals = keyed && (awaited !== undefined || !!box?.contains(document.activeElement));
      setTimeout(() => (reveals = false));
    });
    return () => {
      window.removeEventListener("keydown", onkey, true);
      box?.removeEventListener("focusin", ontab, true);
      off();
    };
  });
  function focusAwaited() {
    const key = awaited;
    if (key === undefined) return;
    if (key !== selectedKey || !focusLost()) awaited = undefined;
    else if (focusItem(key, false)) awaited = undefined;
  }
  // The selected task's schedule, while the selected item is the task's own card (a virtual
  // occurrence does not move with its series); and the selection's move to another task by this
  // tab's keyed command (A21: an occurrence consumed by a key, the selection on its copy), so a copy
  // off screen is revealed and awaited.
  let seen: { id: string; s: Schedule } | undefined;
  $effect(() => {
    const id = selected?.id;
    const t = id === undefined ? undefined : e.tasks.get(id);
    const s = t && !t.deletedAt ? scheduleOf(t) : undefined;
    const prev = seen;
    seen = id !== undefined && s ? { id, s } : undefined;
    const key = selectedKey;
    if (!reveals || !s || !prev || key === undefined || key !== id || (prev.id === id && sameSchedule(prev.s, s))) return;
    untrack(() => reveal(key, s));
  });
  function reveal(key: string, s: Schedule) {
    const shape = shapeOf(s, cal.zone);
    if (!shape || !ribbon) return;
    if (shape.kind === "grid") {
      // Moved wholly into a collapsed night (spec 2026-11-30 §6): the night opens first (and stays open), so the card
      // is rendered, measured and focused below on the open axis.
      if (hiddenWhole(axis, shape.start, shape.end) !== null) openNight(); // flushSync in this effect, as Ribbon.setAxis
      const r = rows();
      if (r) scrollRows(r, r.y(shape.start), r.y(Math.max(shape.end, shape.start + MIN_PACK_MIN)), "nearest");
    }
    const [from, to] = shape.kind === "grid" ? [shape.day, shape.day] : [shape.from, shape.to];
    const l = ribbon.leftDay();
    const onScreen = to >= l && from <= l + days - 1;
    if (focusLost()) {
      awaited = key;
      focusAwaited();
      // Its days are on screen, so no window change or rest follows to mount it: an item still not
      // rendered is not waited for, or later keyed commands would count as made in the calendar.
      if (onScreen) awaited = undefined;
    }
    if (onScreen) {
      // A bar may have moved into a lane below the visible ones (the lanes scroll): shown there.
      const el = shape.kind === "header" ? itemOf(key) : undefined;
      if (el) revealInLanes(el);
      return;
    }
    const after = from > l + days - 1;
    const target = v.view === "week" ? weekStartDay(after ? from : to, weekStart) : after ? from - days + 1 : to;
    pending = target;
    ribbon.scrollToDay(target, true);
  }

  /**
   * The header's height (quiet UI): collapsed, fixed at `v.headerLanes` (default 2, resizable 1–8 via the border) so
   * horizontal scrolling across weeks never jumps the time grid below. Expanded (`all day ⌄`), grows dynamically to
   * fit the visible days' bars plus one free lane (from `v.headerLanes` up to `MAX_HEADER_LANES`). Bars beyond it scroll.
   */
  const onScreen = $derived(ribbon?.visibleDays() ?? { from: initialDay, to: initialDay + days - 1 });
  /** Header bars on the days on screen, with their lanes. */
  const screenBars = $derived.by(() => {
    const h = cal.header;
    const out: { id: string; lane: number }[] = [];
    for (const l of h.lanes) {
      const it = h.items.get(l.id);
      if (it && it.from <= onScreen.to && it.to >= onScreen.from) out.push({ id: l.id, lane: l.lane });
    }
    return out;
  });
  /** The lanes in use on the days on screen. */
  const usedLanes = $derived(screenBars.reduce((n, b) => Math.max(n, b.lane + 1), 0));
  /** Every lane in use and one free lane for clicking/dropping, capped at `MAX_HEADER_LANES`. */
  const fitLanes = $derived(Math.min(MAX_HEADER_LANES, usedLanes + 1));
  const shownLanes = $derived(v.headerExpanded ? Math.max(v.headerLanes, fitLanes) : v.headerLanes);
  /** Bars on the days on screen that the collapsed header does not show (the corner's disclosure). */
  const hiddenBars = $derived(screenBars.filter((b) => b.lane >= v.headerLanes).length);
  const headerPx = $derived(shownLanes * LANE_PX + HEADER_PAD);
  /** The header bars that slide aside while a drop on the header shows its place (ADR 0021): item key → px down. */
  const headerShifts = $derived.by(() => {
    const g = gestures.ghost;
    const place = g?.allowed && g.proposal.kind === "change" ? g.proposal.place : undefined;
    return place === undefined ? undefined : new Map(place.shifts.map((s) => [s.key, s.dy]));
  });
  const weather = createForecast(
    () => (prefs.weather === "off" ? null : prefs.weatherPlace),
    () => cal.zone,
  );
  /** Today is off screen (UX polish 2): the toolbar's "Today" takes the highlight, the way back. */
  const todayAway = $derived(cal.today < left || cal.today > left + days - 1);
  /**
   * First run (UX polish 2026-11-19): no live task has a date yet, so the grid says how to plan one. It
   * goes with the first scheduled task (checks visible days first, then the per-list `scheduled` index
   * instead of subscribing to the full `tasks` map). Not before the data is here: every workspace has its Inbox, so
   * no list means nothing has loaded yet.
   */
  const firstRun = $derived.by(() => {
    if (e.lists.size === 0) return false;
    if (cal.header.items.size > 0) return false;
    for (let d = onScreen.from; d <= onScreen.to; d++) if (cal.day(d).cards.length > 0) return false;
    for (const id of e.lists.keys()) {
      for (const t of e.scheduledIn(id)) if (!t.deletedAt) return false;
    }
    return true;
  });

  // The task menu (owner 2026-11-22; the multi-selection spec's follow-up, §8): a right-click, `Shift+F10` or the menu
  // key on a card or a bar opens it (`TaskMenu`, a lazy chunk preloaded at idle: shown once loaded), at the pointer or
  // under the item. The selection collapsed a non-member to it first (`selection.menu`, capture phase). A gesture
  // that took the event (a drag, a held touch: prevented in the capture phase) wins; empty space keeps the browser's menu.
  let taskMenu = $state.raw<{ item: Element; at: { x: number; y: number } }>();
  let TaskMenuView = $state(loadedTaskMenu()?.default);
  function openTaskMenu(ev: Event, at?: { x: number; y: number }) {
    const item = ev.defaultPrevented || !(ev.target instanceof Element) ? null : ev.target.closest("[data-task-item]");
    if (!item) return;
    ev.preventDefault();
    const r = item.getBoundingClientRect();
    taskMenu = { item, at: at ?? { x: r.left, y: r.bottom + 4 } };
    if (!TaskMenuView) void loadTaskMenu().then((m) => (TaskMenuView = m.default), () => (taskMenu = undefined));
  }

  /** The hue of the list a drawn task lands in (`task.create` without a list: the Inbox), for the create ghost and the draft. */
  const createHue = $derived(hueOf(engine.lists.get(inboxId(engine) ?? "")?.color ?? ""));
</script>

<section class="calendar" aria-label={tr("Calendar")}>
  <Toolbar
    engine={e}
    {commands}
    view={v}
    today={cal.today}
    {left}
    {weekStart}
    {todayAway}
    {...toolbar}
  />

  <div class="ribbon-box" role="presentation" class:copying={gestures.copying} class:draft-moving={gestures.draftMoving} data-surface="calendar" data-band-ready={bandReady || undefined} bind:this={box} {@attach pressSink} oncontextmenu={(ev) => openTaskMenu(ev, { x: ev.clientX, y: ev.clientY })} onkeydown={(ev) => !ev.isComposing && (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) && openTaskMenu(ev)}>
    <Ribbon
      bind:this={ribbon}
      {days}
      pxPerMin={v.pxPerMin}
      {headerPx}
      {initialDay}
      {initialMinute}
      {onwindow}
      {onrest}
      onzoom={(px) => v.setPxPerMin(px)}
      {axis}
      strongGrid={prefs.strongerGrid}
      snap={!v.freeScroll}
    >
      {#snippet dateCell(day)}
        <DateCell
          {day}
          today={day === cal.today}
          highlightWeekends={prefs.highlightWeekends}
          forecast={weather.current}
          temperatureUnit={prefs.temperatureUnit}
          progress={v.dayProgress ? cal.day(day) : undefined}
          progressShown={!prefs.dayProgressTodayOnly || day === cal.today}
          onpick={(ev) => pickDay(day, ev)}
        />
      {/snippet}
      {#snippet header(range)}
        <HeaderLanes
          engine={e}
          {commands}
          header={cal.header}
          {range}
          {roving}
          {selectedKey}
          {setKeys}
          hour12={prefs.hour12}
          sourceId={gestures.sourceId}
          sources={gestures.groupSources}
          liftedId={gestures.lifted}
          {shownLanes}
          {usedLanes}
          shifts={headerShifts}
          gliding={gestures.ghost !== undefined}
        />
      {/snippet}
      {#snippet headerOverlay(range)}
        {#if gestures.ghost}<Ghost ghost={gestures.ghost} zone={cal.zone} hour12={prefs.hour12} {range} {createHue} header={cal.header} />{/if}
        {#if gestures.group && groupGhost()}{@const G = groupGhost()!}<G view={gestures.group} zone={cal.zone} hour12={prefs.hour12} {range} />{/if}
        {#if draft && DraftView}
          <DraftView schedule={draft.schedule} bind:title={draft.title} zone={cal.zone} hour12={prefs.hour12} {range} header={cal.header} moving={gestures.draftMoving} hue={createHue} onsubmit={submitDraft} oncancel={clearDraft} onleave={leaveDraft} />
        {/if}
      {/snippet}
      {#snippet underlay(a)}
        {#if a.pieces.length > 0}<HourLines axis={a} dim={a.collapsed ? undefined : nightDim} />{/if}
        {#if Night && prefs.night.hidden}<Night.NightStrip axis={a} start={nightRange.start} end={nightRange.end} hold={gestures.nightHold} {days} />{/if}
        <NowLine minute={cal.nowMin} kind="week" away={todayAway} axis={a} />
      {/snippet}
      {#snippet bodyOverlay(a)}
        {#if gestures.ghost}<Ghost ghost={gestures.ghost} zone={cal.zone} hour12={prefs.hour12} {createHue} />{/if}
        {#if gestures.group && groupGhost()}{@const G = groupGhost()!}<G view={gestures.group} zone={cal.zone} hour12={prefs.hour12} />{/if}
        {#if draft && DraftView}
          <DraftView schedule={draft.schedule} bind:title={draft.title} zone={cal.zone} hour12={prefs.hour12} moving={gestures.draftMoving} hue={createHue} axis={a} onsubmit={submitDraft} oncancel={clearDraft} onleave={leaveDraft} />
        {/if}
      {/snippet}
      {#snippet column(day, a)}
        {@const date = dateOfEpochDay(day)}
        <!-- Before the day, so its cards (one crossing into the strip) lie above the chips. -->
        {#if Night && !isIdentity(a)}<Night.NightChips axis={a} items={cal.day(day).cards} />{/if}
        <DayColumn
          engine={e}
          {commands}
          day={cal.day(day)}
          date={date.toString()}
          dayLabel={formatDay(date, "chip")}
          {roving}
          {selectedKey}
          {setKeys}
          today={day === cal.today}
          weekend={prefs.highlightWeekends && date.dayOfWeek >= 6}
          nowMin={cal.nowMin}
          hour12={prefs.hour12}
          sourceId={gestures.sourceId}
          sources={gestures.groupSources}
          liftedId={gestures.lifted}
          rings={prefs.celebrations}
          axis={a}
        >
          {#snippet marks()}{#if weather.current && prefs.weather === "hours"}<weather.current.Hours hours={weather.current.store.hours(date.toString())} zone={cal.zone} unit={prefs.temperatureUnit} pxPerMin={v.pxPerMin} axis={a} />{/if}{/snippet}
        </DayColumn>
      {/snippet}
      {#snippet gutter(a)}
        {@const showNow = !todayAway && !gestures.ghost && !draft}
        <HourLabels axis={a} hour12={prefs.hour12} pxPerMin={v.pxPerMin} nowMin={showNow ? cal.nowMin : undefined} night={nightDim} />
        {#if Night && prefs.night.hidden}
          <Night.NightGutter
            axis={a}
            start={nightRange.start}
            end={nightRange.end}
            hour12={prefs.hour12}
            {commands}
            items={(d) => cal.day(d).cards}
            from={onScreen.from}
            to={onScreen.to}
            onpreview={(r) => (nightPreview = r)}
          />
        {/if}
        <!-- Kept while today is off screen, so the time and the hours it hid cross-fade (owner 2026-12-22) and the dot shrinks. -->
        {#if todayAway || (!gestures.ghost && !draft)}
          <NowLine minute={cal.nowMin} kind="label" label={formatTime(cal.nowMin, prefs.hour12)} away={todayAway} axis={a} />
          <NowLine minute={cal.nowMin} kind={todayAway ? "dot" : "edge"} away={!todayAway && cal.today !== left} axis={a} />
        {/if}
        {#if gestures.ghost || draft}
          {@const Marks = loadedDraft()?.GutterMarks}
          {#if Marks}<Marks schedule={gestures.ghost?.proposal.schedule ?? draft?.schedule} zone={cal.zone} hour12={prefs.hour12} axis={a} />{/if}
        {/if}
      {/snippet}
      {#snippet corner()}
        <AllDayCorner {commands} expanded={v.headerExpanded} {hiddenBars} />
      {/snippet}
    </Ribbon>
    {#if firstRun}
      <!-- Over the grid, taking no pointer: a drag there still draws the task it describes. -->
      <p class="first-run" aria-hidden="true">
        <!-- By the pointer (CSS): a finger holds, a tap makes nothing (`gestures`, Touch), and a phone has no C key. -->
        <span class="first-run-touch">{tr("Hold a time to add a task")}</span>
        <span class="first-run-mouse">{tr("Drag across the calendar to plan a task")}</span>
        <span class="first-run-mouse first-run-keys">{#each tx("or press {key} to jot one down") as p, i (i)}{#if typeof p === "string"}{p}{:else}<kbd>C</kbd>{/if}{/each}</span>
      </p>
    {/if}
    {#if gestures.band}
      {@const b = gestures.band}
      <div class="band-layer"><div class="band" style:width="{b.width}px" style:height="{b.height}px" style:transform="translate({b.left}px, {b.top}px)"></div></div>
    {/if}
  </div>

  <div class="sr-only" aria-live="polite">{gestures.lifted === undefined ? "" : tr("Lifted. Drag to move, use the handles to change the time")}</div>
  <!-- Over another feature's zone that wants the source's ghost (the sidebar), the task's row follows the pointer (calendar-to-sidebar spec); "+" for a ⌥ copy. -->
  <DragGhost drag={floatingGhost}>
    {@const t = gestures.floating && e.tasks.get(gestures.floating.id)}
    <div inert>{#if t}<TaskRow task={t} {commands} onopen={() => {}} />{/if}</div>
  </DragGhost>

  {#if taskMenu && TaskMenuView}
    <TaskMenuView engine={e} {commands} {group} item={taskMenu.item} at={taskMenu.at} onclose={() => (taskMenu = undefined)} />
  {/if}
</section>

<style>
  .calendar {
    /* Saturday and Sunday's columns and date cells while the synced `highlightWeekends` is on (off by
       default; ⌘K "Highlight weekends"): a step darker than the ground, quiet days (UX polish 2). Today's
       column has no wash (owner, UX polish 2: as in TickTick, only its date's highlight pill marks it, with the
       now line). */
    --weekend-wash: light-dark(color-mix(in oklch, var(--foreground) 4%, transparent), color-mix(in oklch, var(--foreground) 1.6%, transparent));
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .ribbon-box {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  .first-run {
    position: absolute;
    top: 45%;
    left: 50%;
    z-index: 3;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
    margin: 0;
    /* A backing of the grid's ground: the hourly weather marks under the hint are hidden, not drawn through its text. */
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-control);
    background: var(--background);
    color: var(--muted-foreground);
    font-size: var(--text-13);
    text-align: center;
    pointer-events: none;
    transform: translate(-50%, -50%);
  }
  .first-run-keys {
    font-size: var(--text-12);
  }
  .first-run-touch {
    display: none;
  }
  @media (pointer: coarse) {
    .first-run-touch {
      display: inline;
    }
    .first-run-mouse {
      display: none;
    }
  }
  .first-run kbd {
    padding: 0 var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--secondary);
    color: var(--secondary-foreground);
    font: inherit;
  }
  /* The rubber band (spec §6.2): over the ribbon, clipped to its box, taking no presses. */
  .band-layer {
    position: absolute;
    inset: 0;
    /* Above the ribbon's sticky rows (z-index 2) and gutter (1). */
    z-index: 3;
    overflow: hidden;
    pointer-events: none;
  }
  /* The quiet selection look of the calendar's set (`Card` `.in-set`): a 1.25 px line at 58% and a 5% wash (owner 2026-12-21). */
  .band {
    position: absolute;
    top: 0;
    left: 0;
    box-sizing: border-box;
    border: 1.25px solid color-mix(in oklch, var(--selection-ring) 58%, transparent);
    background: color-mix(in oklch, var(--selection-ring) 5%, transparent);
  }
  /* A ⌥-drag copies (duplicate tasks spec §6.1): the capturing scroller shows the theme's arrow with a plus, a copy's only sign besides the undimmed source (owner 2026-12-22). */
  .copying :global(.ribbon) {
    cursor: var(--cursor-copy);
  }
  /* The draft dragged: the pointer is captured on the scroller, whose cursor it shows. */
  .draft-moving :global(.ribbon),
  .draft-moving :global(.ribbon *) {
    cursor: grabbing;
  }
  /* Shift or ⌥ held: empty grid and header space draw the band; cards and bars keep their cursor. The grid's crosshair is
     on each day's `.band-target` (`DayColumn`), the empty surface under its cards, and the reset names the header's bars
     by class: a rule that reached the cards (on a day column, an ancestor, or on `[data-task-item]`) restyled all of
     them on every Shift press and release, ≈ 5 ms in a 500-task week (work.spec.ts counts them). */
  .ribbon-box[data-band-ready] :global(.band-target),
  .ribbon-box[data-band-ready] :global([data-header-box]) {
    cursor: crosshair;
  }
  .ribbon-box[data-band-ready] :global(.bar[data-task-item]) {
    cursor: auto;
  }
</style>
