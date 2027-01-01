import type { Habit } from '../../../life/domain/types';

/** How much “more” and “less” change a counted habit. */
export function stepOf(habit: Habit): number {
  if (habit.step && habit.step > 1) return habit.step;
  if (habit.goal >= 1000) return 1000;
  return habit.unit === 'min' ? 5 : 1;
}

/** How high the card is filled, in percent; a finished one runs over the edge. */
export function fillOf(habit: Habit): number {
  const share = Math.min(1, habit.val / habit.goal);
  if (share >= 1) return 125;
  return share > 0 ? 22 + share * 58 : 0;
}
