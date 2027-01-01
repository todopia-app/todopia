import { DEFAULT_BUDGETS } from '../../../../life/domain/blank';
import { withLimit } from '../../../../life/domain/limits';
import { UNWRITTEN } from '../../../../life/domain/spending';
import type { Budget } from '../../../../life/domain/types';

/** In the place of a category's picture. */
export const NO_CATEGORY = { icon: '🧾', c: '#7d7f92' };

/** What a category is mostly drawn as; the picker has every other emoji after these. */
export const PICTURES = [
  '🛒', '☕', '🍷', '🍜', '🏠', '💡', '🔧', '🛋️',
  '🚗', '⛽', '🚋', '✈️', '🛍️', '👟', '💄', '💇',
  '💊', '🦷', '🏋️', '🌿', '👶', '🐾', '🎓', '📚',
  '💼', '💻', '📱', '🎮', '🎵', '🎟️', '🎁', '❤️'
];

/** For a name no emoji is called by, `Rent`: what the dictionary of expenses files it under. */
export const KINDS: Readonly<Record<string, string>> = { home: '🏠', food: '🛒', travel: '🚗', style: '🛍️', care: '💊' };

/** One amount for the whole month lives beside the categories as an entry of its own; one id, so two devices agree. */
const MONTH: Budget = { id: 'month', name: 'This month', icon: '🌷', max: 0, c: '#5f9c86' };

/** Those a person files under now. */
export const categoriesOf = (budgets: Budget[]): Budget[] => budgets.filter(({ id, gone }) => id !== MONTH.id && !gone);

/** What a person said they can spend in a month; 0 when they have not. */
export const monthAmount = (budgets: Budget[]): number => budgets.find(({ id }) => id === MONTH.id)?.max ?? 0;

/** Another one from `month` on. */
export function withMonthAmount(budgets: Budget[], max: number, month: string): Budget[] {
  if (budgets.some(({ id }) => id === MONTH.id)) return budgets.map((budget) => (budget.id === MONTH.id ? withLimit(budget, max, month) : budget));
  return max ? [...budgets, withLimit(MONTH, max, month)] : budgets;
}

/** What was spent under no category that is still there. */
export const withoutCategory = (byCategory: Record<string, number>, budgets: Budget[]): number =>
  Math.round(Object.entries(byCategory).reduce((sum, [id, amount]) => (id === UNWRITTEN || budgets.some((budget) => budget.id === id) ? sum : sum + amount), 0) * 100) / 100;

/** Somebody made the categories their own. */
export const hasOwn = (budgets: Budget[]): boolean => categoriesOf(budgets).some(({ id }) => !DEFAULT_BUDGETS.some((one) => one.id === id));

export const hasLimits = (budgets: Budget[]): boolean => categoriesOf(budgets).some(({ max }) => max > 0);

/** What the month is measured against: its one amount, or without it the categories together. */
export const budgetsInForce = (budgets: Budget[]): Budget[] =>
  monthAmount(budgets) ? budgets.filter(({ id }) => id === MONTH.id) : categoriesOf(budgets);
