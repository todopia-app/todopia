import type { PlannerTexts } from '../words/en/planner';
import { DEFAULT_BUDGETS } from './blank';
import { STARTER_NAMES } from './suggestions';
import type { Budget, Habit, Spend } from './types';

/**
 * Things we named, not the person: starter habits, categories. They are
 * stored with their English original in every language, and that original is their id: as long as nobody has changed
 * it, it is shown in the language of the screen. So two devices in two languages write the same, and a switch works on
 * everything that is there already.
 *
 * These wordings must therefore never change, even when the English texts on the screen do.
 */
export const ORIGINALS = { expense: 'Expense', unwritten: 'Not written down' } as const;

const isKey = <K extends string>(names: Record<K, string>, key: string): key is K => Object.hasOwn(names, key);

export const habitName = ({ id, name }: Pick<Habit, 'id' | 'name'>, { starters }: Pick<PlannerTexts, 'starters'>): string =>
  isKey(STARTER_NAMES, id) && name === STARTER_NAMES[id] ? starters[id] : name;

const categoryOriginal = (id: string): string | undefined => DEFAULT_BUDGETS.find((budget) => budget.id === id)?.name;

export const categoryName = ({ id, name }: Pick<Budget, 'id' | 'name'>, { categories }: Pick<PlannerTexts, 'categories'>): string =>
  isKey(categories, id) && name === categoryOriginal(id) ? categories[id] : name;

/** An expense nobody named carries the name of its category. */
export function spendName({ cat, name }: Pick<Spend, 'cat' | 'name'>, { accounts, categories, expenseForm }: Pick<PlannerTexts, 'accounts' | 'categories' | 'expenseForm'>): string {
  if (name === ORIGINALS.expense) return expenseForm.nameless;
  if (name === ORIGINALS.unwritten) return accounts.unwritten;
  return categoryName({ id: cat, name }, { categories });
}
