import type { CalendarScrollTarget, CalendarView } from "../lib/commands";
import {
  CALENDAR_VIEW_KEY,
  clampHeaderLanes,
  clampPxPerMin,
  MAX_DAYS,
  MIN_DAYS,
  parseCalendarView,
  serializeCalendarView,
  type CalendarViewKind,
} from "../lib/model/calendar-view";

// The calendar's per-device view state (M3a spec §6.7), owned by `app` and handed to commands as
// `ctx.calendar` and to the calendar as a prop. It persists in `localStorage` (read once at start,
// written on change; blocked storage means defaults and nothing persisted). It is UI state: no
// mutation, no sync, no undo (ADR 0011).

/** `localStorage` if this context allows touching it (the accessor itself can throw). */
function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * `narrow` picks Day over Week when nothing is stored yet; `storage` undefined = this device's
 * `localStorage`, `null` = none (nothing persists).
 */
/** Where the `e` key remembers the calendars its hide-all hid (ADR 0045), beside `tp.calendar`. */
const HIDE_ALL_KEY = "tp.calendars.beforeHideAll";

export function createCalendarView(narrow: boolean, storage?: Storage | null): CalendarView {
  const store = storage === undefined ? defaultStorage() : storage;
  let raw: string | null = null;
  try {
    raw = store?.getItem(CALENDAR_VIEW_KEY) ?? null;
  } catch {
    // Blocked storage: defaults.
  }
  const initial = parseCalendarView(raw, narrow);

  let view = $state<CalendarViewKind>(initial.view);
  let days = $state(initial.days);
  let pxPerMin = $state(initial.pxPerMin);
  let headerExpanded = $state(initial.headerExpanded);
  let headerLanes = $state(initial.headerLanes);
  let dayProgress = $state(initial.dayProgress);
  let freeScroll = $state(initial.freeScroll);
  // The expanded night: never saved, closed on every start (night spec 2026-11-30).
  let nightOpen = $state(false);
  // The mounted calendar; it accumulates quick period jumps itself (R8).
  let target: { scrollTo(t: CalendarScrollTarget): void } | undefined;

  function save() {
    try {
      store?.setItem(CALENDAR_VIEW_KEY, serializeCalendarView({ view, days, pxPerMin, headerExpanded, headerLanes, dayProgress, freeScroll }));
    } catch {
      // Quota or blocked: the view still works for this page load.
    }
  }

  return {
    calendarsBeforeHideAll() {
      try {
        const v: unknown = JSON.parse(store?.getItem(HIDE_ALL_KEY) ?? "null");
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null;
      } catch {
        return null; // blocked storage or a broken value: nothing remembered
      }
    },
    setCalendarsBeforeHideAll(ids) {
      try {
        if (ids === null) store?.removeItem(HIDE_ALL_KEY);
        else store?.setItem(HIDE_ALL_KEY, JSON.stringify(ids));
      } catch {
        // The toggle still works; it only forgets which calendars to bring back.
      }
    },
    get view() {
      return view;
    },
    get days() {
      return days;
    },
    get pxPerMin() {
      return pxPerMin;
    },
    get headerExpanded() {
      return headerExpanded;
    },
    get headerLanes() {
      return headerLanes;
    },
    get visibleDays() {
      return view === "day" ? 1 : view === "week" ? 7 : days;
    },
    setView(v) {
      if (v === view) return;
      view = v;
      save();
    },
    setDays(n) {
      if (!Number.isFinite(n)) return;
      const next = Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.round(n)));
      if (next === days) return;
      days = next;
      save();
    },
    setPxPerMin(px) {
      if (!Number.isFinite(px)) return;
      const next = clampPxPerMin(px);
      if (next === pxPerMin) return;
      pxPerMin = next;
      save();
    },
    toggleHeader() {
      headerExpanded = !headerExpanded;
      save();
    },
    get dayProgress() {
      return dayProgress;
    },
    toggleDayProgress() {
      dayProgress = !dayProgress;
      save();
    },
    get freeScroll() {
      return freeScroll;
    },
    toggleFreeScroll() {
      freeScroll = !freeScroll;
      save();
    },
    setHeaderLanes(n) {
      if (!Number.isFinite(n)) return;
      const next = clampHeaderLanes(n);
      // A chosen height replaces the expanded state: the lane is as high as asked.
      if (next === headerLanes && !headerExpanded) return;
      headerLanes = next;
      headerExpanded = false;
      save();
    },
    get nightOpen() {
      return nightOpen;
    },
    setNightOpen(open) {
      nightOpen = open;
    },
    scrollTo: (t) => target?.scrollTo(t),
    attach(t) {
      target = t;
      return () => {
        if (target === t) target = undefined;
      };
    },
  };
}
