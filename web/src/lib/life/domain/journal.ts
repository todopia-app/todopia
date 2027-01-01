import { wroteSomething } from './roll';
import type { Day, JournalDay, State } from './types';

/** 0 awful … 4 lovely, the order `JournalDay.mood` counts in. */
export const FACES = ['😣', '😔', '😶', '😊', '🥰'] as const;

/** Every day with something written, today included. */
export function journalDays(state: Pick<State, 'moods' | 'today' | 'day'>): Record<Day, JournalDay> {
  return wroteSomething(state.today) ? { ...state.moods, [state.day]: state.today } : state.moods;
}

export interface MonthOfMoods {
  entries: number;
  /** Index into `FACES`; null when no day of the month has a mood. */
  average: number | null;
  lovely: number;
}

/** `month` is `2027-01`. */
export function monthOfMoods(days: Record<Day, JournalDay>, month: string): MonthOfMoods {
  const written = Object.entries(days).filter(([day]) => day.startsWith(month));
  const moods = written.map(([, day]) => day.mood).filter((mood) => mood !== null);
  return {
    entries: written.length,
    average: moods.length ? Math.round(moods.reduce((sum, mood) => sum + mood, 0) / moods.length) : null,
    lovely: moods.filter((mood) => mood === FACES.length - 1).length
  };
}
