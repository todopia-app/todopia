import { CALENDAR_VIEW_KEY } from "../../lib/model/calendar-view";
import { weekStartDay } from "../../lib/model/ribbon";
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MIN_WIDTH, SIDEBAR_VIEW_KEY } from "../../lib/model/sidebar-view";

// How the demo's calendar opens (owner 2026-11-26): as many days as the frame holds with a card's title still
// readable, a whole week (Monday to Sunday) on a wide screen; fewer days start on the week's Monday while today stays
// in view. A phone (the shell's narrow layout, no sidebar beside the calendar) keeps three days, today on the left.

/** A day column narrower than this cuts a card's title to a word or two. */
export const DEMO_DAY_MIN_PX = 180;
/** The calendar's hour gutter (`Ribbon`'s `GUTTER_PX`). */
const GUTTER_PX = 64;
/** The shell's narrow layout (`Shell`'s `(max-width: 767px)`). */
const NARROW_PX = 767;

/** The demo's view for a frame `width` px wide: Week for seven days, else N days. */
export function demoView(width: number): { view: "week" } | { view: "days"; days: number } {
  if (width <= NARROW_PX) return { view: "days", days: 3 };
  const days = Math.min(7, Math.max(2, Math.floor((width - SIDEBAR_DEFAULT_WIDTH - GUTTER_PX) / DEMO_DAY_MIN_PX)));
  return days === 7 ? { view: "week" } : { view: "days", days };
}

/**
 * The left day the demo opens on, `days` wide: the week's Monday while today is among its first `days` days, else
 * the day that puts today at the right edge. A phone opens on today.
 */
export function demoOpenOn(today: number, days: number, width: number): number {
  if (width <= NARROW_PX) return today;
  const monday = weekStartDay(today, 1);
  return today - monday < days ? monday : today - days + 1;
}

/** The demo's per-device calendar view, as `createCalendarView` reads it. */
export const demoCalendarItem = (width: number): [string, string] => [CALENDAR_VIEW_KEY, JSON.stringify(demoView(width))];

/** The calendar `days` wide with the lists put away, or at their narrowest (`lists`): what a scene shows beside something else on the page. */
export const demoCalendarAlone = (width: number, days: number, lists = false): [string, string][] => [
  // A phone's is low: an afternoon and an evening in it.
  // With the lists, a working day from ten to past six in view.
  [CALENDAR_VIEW_KEY, JSON.stringify({ view: "days", days, headerLanes: 1, ...(width <= NARROW_PX ? { pxPerMin: 0.68 } : lists ? { pxPerMin: 0.78 } : {}) })],
  [SIDEBAR_VIEW_KEY, JSON.stringify(lists ? { width: SIDEBAR_MIN_WIDTH } : { hidden: true })],
];
