import type { Day, JournalDay } from '../../../../life/domain/types';

export type Entries = Record<Day, JournalDay>;

/** Newest first. */
export const daysWritten = (entries: Entries): Day[] => Object.keys(entries).sort().reverse();

/** The closest written day before or after; null when there is none. */
export function neighbour(entries: Entries, day: Day, direction: 'earlier' | 'later'): Day | null {
  const days = daysWritten(entries);
  if (direction === 'earlier') return days.find((other) => other < day) ?? null;
  return days.reverse().find((other) => other > day) ?? null;
}

/** One line for the list of recent entries. */
export const glimpse = (entry: JournalDay, onlyMood = 'Only a mood', comma = ', '): string => entry.text.trim() || entry.good.filter((line) => line.trim()).join(comma) || onlyMood;
