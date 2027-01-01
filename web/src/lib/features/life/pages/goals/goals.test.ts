import { expect, it } from 'vitest';
import type { GoalStep, PlanGoal } from '../../../../life/plan';
import { shownSteps, twoColumns } from './goals';

const steps = (count: number, done = false): GoalStep[] => Array.from({ length: count }, (_, index) => ({ id: `${done}-${index}`, t: `${index}`, c: '', done }));
const goal = (id: string, open?: number): PlanGoal => ({ id, title: id, why: '', share: 0, ...(open !== undefined && { steps: { open: steps(open), done: [] } }) });

it('a card shows the next five steps and the two done last; the rest waits on the goal’s page', () => {
  const shown = shownSteps({ open: steps(7), done: steps(4, true) });
  expect(shown.steps.map(({ id }) => id)).toEqual(['false-0', 'false-1', 'false-2', 'false-3', 'false-4', 'true-0', 'true-1']);
  expect(shown.rest).toBe(4);
  expect(shownSteps({ open: steps(2), done: [] })).toMatchObject({ rest: 0 });
});

it('the two columns are about as high, in reading order', () => {
  const ids = (goals: PlanGoal[]) => twoColumns(goals).map((column) => column.map(({ id }) => id));
  expect(ids([goal('a', 5), goal('b'), goal('c'), goal('d')])).toEqual([['a', 'd'], ['b', 'c']]);
  expect(ids([])).toEqual([[], []]);
});
