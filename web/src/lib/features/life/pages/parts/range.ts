import { addDays } from '../../../../life/domain/dates';
import { ENGLISH } from '../../../../life/words/english';
import type { Formats } from '../../../../life/words/formats';

/** The days of the week as `Date` counts them. */
const MONDAY = 1;

/** `firstDay` is the one weeks begin with where the person lives, see `Formats.firstDay`. */
const startOfWeek = (date: Date, firstDay: number): Date => addDays(date, -((date.getDay() - firstDay + 7) % 7));

export const weekOf = (date: Date, firstDay = MONDAY): Date[] => {
  const first = startOfWeek(date, firstDay);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
};

/** `21 Dec – 27 Dec` */
export function weekTitle(date: Date, f: Formats = ENGLISH.f, firstDay = f.firstDay): string {
  const first = startOfWeek(date, firstDay);
  const [from, to] = [first, addDays(first, 6)].map((day) => f.date(day, { day: 'numeric', month: 'short' }));
  return `${from} – ${to}`;
}

/** Six weeks from the start of the week with the first of the month. */
export function monthGrid(date: Date, firstDay = MONDAY): { date: Date; inMonth: boolean }[] {
  const start = startOfWeek(new Date(date.getFullYear(), date.getMonth(), 1), firstDay);
  return Array.from({ length: 42 }, (_, i) => {
    const cell = addDays(start, i);
    return { date: cell, inMonth: cell.getMonth() === date.getMonth() };
  });
}
