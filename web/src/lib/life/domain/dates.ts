export { halfDayClock as clock } from '../words/clock';
import type { Day } from './types';

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

export const dayOf = (date: Date): Day => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function parseDay(day: Day): Date {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Whole days from `from` to `to`; daylight saving does not shift the count. */
export const daysBetween = (from: Day, to: Day): number => Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / DAY_MS);

export const mondayOf = (date: Date): Date => addDays(date, -((date.getDay() + 6) % 7));

/** In English, for the landing. The planner writes dates with its own `f`. */
export const format = (date: Date, options: Intl.DateTimeFormatOptions): string => date.toLocaleDateString('en-GB', options);

/** `Sunday 27 December`, in English. */
export const longDate = (date: Date): string => `${format(date, { weekday: 'long' })} ${date.getDate()} ${format(date, { month: 'long' })}`;

/** The time of day as hours, 13.5 = half past one. */
export const hourOf = (date: Date): number => date.getHours() + date.getMinutes() / 60;
