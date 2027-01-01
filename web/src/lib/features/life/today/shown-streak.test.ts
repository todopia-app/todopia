import { expect, it } from 'vitest';
import { newHabit } from '../../../life/domain/habits';
import { shownStreak } from './shown-streak';

it('today counts as soon as something is done', () => {
  const habits = [newHabit(0), newHabit(1)];
  expect(shownStreak({ streak: 0, habits })).toBe(0);
  expect(shownStreak({ streak: 0, habits: [habits[0]!, { ...habits[1]!, val: 1 }] })).toBe(1);
  expect(shownStreak({ streak: 23, habits: [] })).toBe(23);
});
