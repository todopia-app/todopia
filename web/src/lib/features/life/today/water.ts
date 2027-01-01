import type { Habit } from '../../../life/domain/types';

export const USUAL_GLASSES = 8;
export const MOST_GLASSES = 20;

/** The habit the glass shows; `Planner.pour` looks for the same one. */
export const waterHabit = (habits: Habit[]): Habit | undefined => habits.find(({ id }) => id === 'water') ?? habits.find(({ unit }) => unit === 'glasses');

/** What was typed as a daily goal, or the old goal when it makes no sense. */
export function readGlasses(text: string, before: number): number {
  const typed = Math.round(Number(text)) || before;
  return Math.min(MOST_GLASSES, Math.max(1, typed));
}
