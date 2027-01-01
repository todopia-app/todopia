import { addDays, dayOf } from './dates';
import { writtenDown } from './spending';
import type { PlanGoal } from '../plan';
import type { AreaId, State } from './types';

export const AREAS: Record<AreaId, { c: string }> = {
  body: { c: '#cc6f55' },
  mind: { c: '#8a76bd' },
  work: { c: '#5b7fb4' },
  money: { c: '#5f9c86' },
  home: { c: '#c79843' },
  social: { c: '#c96a8d' },
  growth: { c: '#4a97a8' }
};
export const AREA_IDS = Object.keys(AREAS) as AreaId[];

/**
 * How much of the last seven days a life area got, 0 to 1; null when nothing in the planner belongs to it.
 * Habits set the base (today can only add), then spending written down and goals that moved.
 */
export function areaWeek(state: State, area: AreaId, now: Date, allGoals: readonly PlanGoal[]): number | null {
  const today = dayOf(now);
  const from = dayOf(addDays(now, -6));
  const habits = state.habits.filter((h) => h.area === area);
  const goals = allGoals.filter((g) => g.area === area);
  // Writing down spending is looking after money.
  const spends = area === 'money' ? writtenDown(state.tx).filter((t) => t.date >= from && t.date <= today).length : 0;
  if (!habits.length && !goals.length && !spends) return null;

  const kept = habits.map((h) => {
    const past = h.week.reduce((sum, done) => sum + done, 0);
    return Math.max(past / 6, (past + Math.min(1, h.val / h.goal)) / 7);
  });
  const base = kept.length ? kept.reduce((sum, share) => sum + share, 0) / kept.length : 0;
  const moved = goals.some((g) => g.moved !== undefined && g.moved >= from);
  return Math.min(1, base + Math.min(0.45, spends * 0.15) + (moved ? 0.2 : 0));
}
