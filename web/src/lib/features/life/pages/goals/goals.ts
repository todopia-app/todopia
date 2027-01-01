import type { GoalStep, PlanGoal } from '../../../../life/plan';

/** A card shows the next steps and what was done last; the rest waits on the goal's own page. */
const OPEN_SHOWN = 5;
const DONE_SHOWN = 2;

export interface ShownSteps {
  steps: readonly GoalStep[];
  /** How many are not shown. */
  rest: number;
}
export function shownSteps({ open, done }: NonNullable<PlanGoal['steps']>): ShownSteps {
  const steps = [...open.slice(0, OPEN_SHOWN), ...done.slice(0, DONE_SHOWN)];
  return { steps, rest: open.length + done.length - steps.length };
}

/** Two columns of about the same height, in reading order. */
export function twoColumns(goals: readonly PlanGoal[]): [PlanGoal[], PlanGoal[]] {
  const columns: [PlanGoal[], PlanGoal[]] = [[], []];
  const heights: [number, number] = [0, 0];
  for (const goal of goals) {
    const shorter = heights[0] <= heights[1] ? 0 : 1;
    columns[shorter].push(goal);
    heights[shorter] += goal.steps ? 130 + shownSteps(goal.steps).steps.length * 24 : 150;
  }
  return columns;
}
