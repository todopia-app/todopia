// The calendar's view state that persists per device (M3a spec §6.7, ADR 0011): Day / Week / N
// days, N, the time axis zoom (px per minute), whether the all-day lane is expanded and its collapsed height in lanes. Pure parse
// / serialize; the owner (app, layer 7) reads `localStorage` once and writes on change, and treats
// blocked storage as defaults. It is UI state, not user data: never a mutation, never synced.

export type CalendarViewKind = "day" | "week" | "days";

export interface CalendarViewState {
  view: CalendarViewKind;
  /** The width of the "days" view, an integer in `MIN_DAYS`-`MAX_DAYS`. */
  days: number;
  /** Zoom of the time axis, in `MIN_PX_PER_MIN`-`MAX_PX_PER_MIN`. */
  pxPerMin: number;
  headerExpanded: boolean;
  /** The collapsed all-day lane's height in lanes, in `MIN_HEADER_LANES`-`MAX_HEADER_LANES`. */
  headerLanes: number;
  /** The date cells' day progress rings (UX polish 2026-11-19); on unless turned off. */
  dayProgress: boolean;
  /** A sideways scroll stays where it stops instead of coming to rest on a whole day (owner 2026-12-22); off unless turned on. */
  freeScroll: boolean;
}

export const CALENDAR_VIEW_KEY = "tp.calendar";

export const MIN_DAYS = 2;
export const MAX_DAYS = 14;
export const DEFAULT_DAYS = 3;

export const MIN_PX_PER_MIN = 0.25;
export const MAX_PX_PER_MIN = 4;
export const DEFAULT_PX_PER_MIN = 1;

export const MIN_HEADER_LANES = 1;
export const MAX_HEADER_LANES = 8;
export const DEFAULT_HEADER_LANES = 2;

const VIEWS = new Set<unknown>(["day", "week", "days"] satisfies CalendarViewKind[]);

export const isValidDays = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= MIN_DAYS && (n as number) <= MAX_DAYS;

const isValidHeaderLanes = (n: unknown): n is number =>
  Number.isInteger(n) && (n as number) >= MIN_HEADER_LANES && (n as number) <= MAX_HEADER_LANES;

/** `n` rounded and limited to the lane range. */
export const clampHeaderLanes = (n: number): number => Math.min(MAX_HEADER_LANES, Math.max(MIN_HEADER_LANES, Math.round(n)));

/** `px` limited to the zoom range. */
export const clampPxPerMin = (px: number): number => Math.min(MAX_PX_PER_MIN, Math.max(MIN_PX_PER_MIN, px));

/**
 * Garbage in, defaults out, field by field: Week (Day when `narrow`: the first-run choice, a
 * stored view wins), 3 days, 1 px/min, collapsed header, 2 lanes, day progress on, the scroll resting on whole days.
 */
export function parseCalendarView(raw: string | null, narrow: boolean): CalendarViewState {
  const state: CalendarViewState = {
    view: narrow ? "day" : "week",
    days: DEFAULT_DAYS,
    pxPerMin: DEFAULT_PX_PER_MIN,
    headerExpanded: false,
    headerLanes: DEFAULT_HEADER_LANES,
    dayProgress: true,
    freeScroll: false,
  };
  if (raw === null) return state;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return state;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return state;
  const o = v as Record<string, unknown>;
  if (VIEWS.has(o.view)) state.view = o.view as CalendarViewKind;
  if (isValidDays(o.days)) state.days = o.days;
  if (typeof o.pxPerMin === "number" && o.pxPerMin >= MIN_PX_PER_MIN && o.pxPerMin <= MAX_PX_PER_MIN) {
    state.pxPerMin = o.pxPerMin;
  }
  if (typeof o.headerExpanded === "boolean") state.headerExpanded = o.headerExpanded;
  if (isValidHeaderLanes(o.headerLanes)) state.headerLanes = o.headerLanes;
  if (typeof o.dayProgress === "boolean") state.dayProgress = o.dayProgress;
  if (typeof o.freeScroll === "boolean") state.freeScroll = o.freeScroll;
  return state;
}

export function serializeCalendarView(v: CalendarViewState): string {
  return JSON.stringify({
    view: v.view,
    days: v.days,
    pxPerMin: v.pxPerMin,
    headerExpanded: v.headerExpanded,
    headerLanes: v.headerLanes,
    dayProgress: v.dayProgress,
    freeScroll: v.freeScroll,
  });
}
