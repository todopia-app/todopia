import type { PlanGoal } from '../plan';
import { AREAS } from './areas';
import type { AreaId } from './types';

// The goals are todopia's (ADR 0100): the pages read them from the plan (`life/plan.ts`) and keep none of their own.

export const isReached = ({ share }: Pick<PlanGoal, 'share'>): boolean => share >= 1;

/** A goal's sign is its life area's; `features/goals/GoalIcon.svelte` draws the same. */
const AREA_ICONS: Record<AreaId, string> = {
  body: 'footprints',
  mind: 'leaf',
  work: 'rocket',
  money: 'piggy',
  home: 'home',
  social: 'heart',
  growth: 'music'
};
export const GOAL_ICONS = [...Object.values(AREA_ICONS), 'flag'];
export const goalIcon = ({ area }: Pick<PlanGoal, 'area'>): string => (area ? AREA_ICONS[area] : 'flag');

/** Its own colour, else its area's. */
export const goalColour = ({ area, c }: Pick<PlanGoal, 'area' | 'c'>): string => c ?? (area ? AREAS[area].c : 'var(--mut)');
