// The calendar's keyboard order and slots (M4c spec §7): pure, over the laid-out items, so the
// component only feeds them and the budget times them alone. Every `id` here is an item key
// (M5b, `model/calendar` `itemKey`): two occurrences of one series are two items.

import { IDENTITY, nextVisible, type TimeAxis } from "../../model/time-axis";

/** A header bar as the order needs it: its epoch days (inclusive) and its lane. */
export interface OrderHeaderItem {
  id: string;
  from: number;
  to: number;
  lane: number;
}

/** A card as the order needs it: its wall minutes on its day. */
export interface OrderGridItem {
  id: string;
  startMin: number;
  endMin: number;
}

/**
 * The reading order of the days `from` … `to` (A13, spec §7.2): for each day, the header bars whose
 * first day on screen (`max(item.from, from)`) it is, by lane; then its cards as `gridOf` gives them,
 * which is by start minute, longer first (`CalendarDay.cards`, `DayColumn`'s order). The one Tab
 * stop and `j` / `k` walk it.
 */
export function readingOrder(from: number, to: number, header: readonly OrderHeaderItem[], gridOf: (day: number) => readonly OrderGridItem[]): string[] {
  const bars = header.filter((b) => b.to >= from && b.from <= to).sort((a, b) => Math.max(a.from, from) - Math.max(b.from, from) || a.lane - b.lane);
  const out: string[] = [];
  let i = 0;
  for (let d = from; d <= to; d++) {
    for (; i < bars.length && Math.max(bars[i]!.from, from) === d; i++) out.push(bars[i]!.id);
    for (const c of gridOf(d)) out.push(c.id);
  }
  return out;
}

/**
 * The item keys a click on a date label picks (spec §6.3, D10): the header bars whose first day is `day`
 * (a bar that started earlier belongs to its first day), by lane, then the day's cards as `grid` gives
 * them (`CalendarDay.cards`). Done cards and faded future occurrences are not told apart: it is what the
 * column shows.
 */
export function dayPick(day: number, header: readonly OrderHeaderItem[], grid: readonly OrderGridItem[]): string[] {
  const bars = header.filter((b) => b.from === day).sort((a, b) => a.lane - b.lane);
  return [...bars.map((b) => b.id), ...grid.map((c) => c.id)];
}

/**
 * Where focus goes when the focused item left the order (spec §7.5): the next item of `prev` after
 * `gone` that is still in `next`, else the previous one, else nothing; nothing too when `gone` was
 * not in `prev` (a buffer day's card: no item of the order is its neighbour).
 */
export function survivor(prev: readonly string[], next: readonly string[], gone: string): string | undefined {
  const at = prev.indexOf(gone);
  if (at < 0) return undefined;
  const there = new Set(next);
  for (let i = at + 1; i < prev.length; i++) if (there.has(prev[i]!)) return prev[i];
  for (let i = at - 1; i >= 0; i--) if (there.has(prev[i]!)) return prev[i];
  return undefined;
}

const QUARTER = 15;
const DAY_MIN = 1440;
const MORNING = 9 * 60;

/**
 * The roving Tab stop's default (no selection in the order; hide the night, spec 2026-11-30 §6): the first
 * key of `order` that is not hidden (wholly inside a collapsed night), none when every one is.
 */
export function firstVisibleKey(order: readonly string[], isHidden: (key: string) => boolean): string | undefined {
  for (const key of order) if (!isHidden(key)) return key;
  return undefined;
}

/**
 * The keyboard draft's slot (A20, spec §7.6): today's next quarter hour after now, kept inside the
 * day (at most `1440 − durationMin`), when today is among the visible days `left` … `left + days −
 * 1`; else 09:00 on the left day. On a collapsed night (`axis`, spec 2026-11-30 §6, §8 case 23) a
 * slot inside it becomes the night's end, the wake-up time — unless no visible time that fits the
 * draft is left after it that day (a night running to midnight, or wrapping into tomorrow's
 * morning): then the slot stays, and the calendar opens the night for it (the reveal rule).
 */
export function draftSlot(
  o: { today: number; left: number; days: number; nowMin: number; durationMin: number },
  axis: TimeAxis = IDENTITY,
): { day: number; minute: number } {
  const away = o.today < o.left || o.today > o.left + o.days - 1;
  const minute = away ? MORNING : Math.max(0, Math.min((Math.floor(o.nowMin / QUARTER) + 1) * QUARTER, DAY_MIN - o.durationMin));
  const woke = nextVisible(axis, minute);
  return { day: away ? o.left : o.today, minute: woke >= minute && woke + o.durationMin <= DAY_MIN ? woke : minute };
}
