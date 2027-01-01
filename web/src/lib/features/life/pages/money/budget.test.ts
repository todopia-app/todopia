import { describe, expect, it } from 'vitest';
import { DEFAULT_BUDGETS } from '../../../../life/domain/blank';
import { monthOfSpending } from '../../../../life/domain/spending';
import type { Budget } from '../../../../life/domain/types';
import { budgetsInForce, categoriesOf, hasLimits, monthAmount, withMonthAmount } from './budget';

const now = new Date(2026, 11, 27);
const food = (max: number): Budget[] => DEFAULT_BUDGETS.map((budget) => (budget.id === 'food' ? { ...budget, max } : budget));
const planned = (budgets: Budget[]) => monthOfSpending([], budgetsInForce(budgets), '2026-12', now).budget;

describe('one amount for the month', () => {
  it('is not there for a new person', () => {
    expect(monthAmount(DEFAULT_BUDGETS)).toBe(0);
    expect(hasLimits(DEFAULT_BUDGETS)).toBe(false);
    expect(planned(DEFAULT_BUDGETS)).toBe(0);
  });

  it('is kept beside the categories, once', () => {
    const once = withMonthAmount(DEFAULT_BUDGETS, 1500, '2026-12');
    const twice = withMonthAmount(once, 1800, '2026-12');
    expect(monthAmount(twice)).toBe(1800);
    expect(twice).toHaveLength(DEFAULT_BUDGETS.length + 1);
    expect(categoriesOf(twice)).toEqual(DEFAULT_BUDGETS);
  });

  it('is the budget, whatever its categories add up to', () => {
    expect(planned(withMonthAmount(food(300), 1500, '2026-12'))).toBe(1500);
  });

  it('gives way to the categories when it is taken away', () => {
    const without = withMonthAmount(withMonthAmount(food(300), 1500, '2026-12'), 0, '2026-12');
    expect(monthAmount(without)).toBe(0);
    expect(planned(without)).toBe(300);
  });
});

it('budgets set by category work as before', () => {
  expect(planned(food(300))).toBe(300);
  expect(hasLimits(food(300))).toBe(true);
  expect(withMonthAmount(food(300), 0, '2026-12')).toEqual(food(300));
});
