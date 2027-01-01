import { addDays, dayOf, longDate, mondayOf, parseDay } from '../../../life/domain/dates';
import { ENGLISH } from '../../../life/words/english';
import type { Day } from '../../../life/domain/types';

export const WEEKS = 38;

export interface CountedDay {
  day: Day;
  when: 'past' | 'today' | 'ahead';
  /** How strong its colour is, 0 to 100 %; anything done can be told from nothing. */
  strength: number;
  title: string;
}

const inEnglish = (date: Date, share: number): string => `${longDate(date)}: ${ENGLISH.f.percent(share)}`;

/** The last weeks, Monday to Sunday, with this week as the last column. */
export function countedDays(today: Day, shares: Record<Day, number>, todayShare: number, titleOf: (date: Date, share: number) => string = inEnglish): CountedDay[] {
  const first = addDays(mondayOf(parseDay(today)), -(WEEKS - 1) * 7);
  return Array.from({ length: WEEKS * 7 }, (_, i) => {
    const date = addDays(first, i);
    const day = dayOf(date);
    const when = day === today ? 'today' : day > today ? 'ahead' : 'past';
    const share = when === 'today' ? todayShare : (shares[day] ?? 0);
    return {
      day,
      when,
      strength: share ? Math.round(30 + share * 70) : 0,
      title: when === 'ahead' ? '' : titleOf(date, share)
    };
  });
}
