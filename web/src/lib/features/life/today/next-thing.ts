import { endOf } from '../../../life/domain/events';
import type { PlanEvent } from '../../../life/domain/types';

export type NextThing =
  /** Still ahead today, at `hour`. */
  | { kind: 'next'; title: string; hour: number }
  /** Going on until `hour`, and nothing follows it. */
  | { kind: 'now'; title: string; hour: number }
  /** All day, and no hour is left to wait for. */
  | { kind: 'today'; title: string }
  /** Today has nothing left; without an hour it is all day. */
  | { kind: 'tomorrow'; title: string; hour: number | undefined }
  /** The day had plans, and they are behind. */
  | { kind: 'over' };

const startOf = (event: PlanEvent): number => event.s ?? 0;
const isOpen = (event: PlanEvent): boolean => !event.done;

/**
 * What a person wants to know first: what comes next, today or else tomorrow. Null when nothing is planned. Habits do
 * not count: they have a part of the day and no hour, and their cards are right below.
 */
export function nextThing(today: readonly PlanEvent[], tomorrow: readonly PlanEvent[], hour: number): NextThing | null {
  const timed = today.filter((event) => !event.allDay);

  const next = timed.find((event) => isOpen(event) && startOf(event) > hour);
  if (next) return { kind: 'next', title: next.title, hour: startOf(next) };
  const current = timed.find((event) => isOpen(event) && startOf(event) <= hour && endOf(event) > hour);
  if (current) return { kind: 'now', title: current.title, hour: endOf(current) };
  const allDay = today.find((event) => event.allDay && isOpen(event));
  if (allDay) return { kind: 'today', title: allDay.title };

  const ahead = tomorrow.filter(isOpen);
  const first = ahead.find((event) => !event.allDay) ?? ahead[0];
  if (first) return { kind: 'tomorrow', title: first.title, hour: first.allDay ? undefined : startOf(first) };
  return timed.length ? { kind: 'over' } : null;
}
