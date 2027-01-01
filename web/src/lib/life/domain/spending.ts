import { dayOf, daysBetween } from './dates';
import type { Budget, Day, Spend } from './types';

/** A calendar month, `2027-01`. */
export type Month = string;

export const monthOf = (date: Date): Month => dayOf(date).slice(0, 7);
const sum = (spends: Spend[]): number => round(spends.reduce((total, spend) => total + spend.amt, 0));
/** Cents, not floating-point dust. */
const round = (amount: number): number => Math.round(amount * 100) / 100;

export const spentIn = (tx: Spend[], month: Month): number => sum(tx.filter((spend) => spend.date.startsWith(month)));

export interface MonthOfSpending {
  month: Month;
  total: number;
  /** All budgets together; 0 = none set. */
  budget: number;
  /** Negative when over budget. */
  left: number;
  /** Days left in the month, today included; 0 for another month. */
  daysLeft: number;
  /** What can be spent on each of them. */
  perDay: number;
  /** What was spent on each day of the month. */
  byDay: number[];
  /** How many days of the month have begun. */
  daysSoFar: number;
  /** Days that have begun and cost nothing. */
  quietDays: number;
  /** Quiet days in a row up to today, or to the month's last day. */
  quietStreak: number;
  byCategory: Record<string, number>;
}

export function monthOfSpending(tx: Spend[], budgets: Budget[], month: Month, now: Date): MonthOfSpending {
  const [year = 1970, number = 1] = month.split('-').map(Number);
  const daysInMonth = new Date(year, number, 0).getDate();
  const current = monthOf(now);
  const daysSoFar = month === current ? now.getDate() : month < current ? daysInMonth : 0;

  const spends = tx.filter((spend) => spend.date.startsWith(month));
  const byDay = Array.from({ length: daysInMonth }, () => 0);
  const byCategory: Record<string, number> = Object.fromEntries(budgets.map((budget) => [budget.id, 0]));
  for (const spend of spends) {
    const index = Number(spend.date.slice(8)) - 1;
    byDay[index] = round((byDay[index] ?? 0) + spend.amt);
    byCategory[spend.cat] = round((byCategory[spend.cat] ?? 0) + spend.amt);
  }

  const begun = byDay.slice(0, daysSoFar);
  const lastSpend = begun.findLastIndex((amount) => amount > 0);
  const total = sum(spends);
  const budget = round(budgets.reduce((all, one) => all + one.max, 0));
  const left = round(budget - total);
  const daysLeft = month === current ? daysInMonth - now.getDate() + 1 : 0;
  return {
    month,
    total,
    budget,
    left,
    daysLeft,
    perDay: daysLeft && left > 0 ? round(left / daysLeft) : 0,
    byDay,
    daysSoFar,
    quietDays: begun.filter((amount) => !amount).length,
    quietStreak: daysSoFar - 1 - lastSpend,
    byCategory
  };
}

/** What the last `count` months cost, this one last. */
export function lastMonths(tx: Spend[], now: Date, count = 6): { month: Month; total: number }[] {
  return Array.from({ length: count }, (_, index) => {
    const month = monthOf(new Date(now.getFullYear(), now.getMonth() - count + 1 + index, 1));
    return { month, total: spentIn(tx, month) };
  });
}

/** Whole percent against the month before; null when that one was empty. */
export function monthChange(months: { total: number }[]): number | null {
  const [before, current] = months.slice(-2);
  return before?.total && current ? Math.round((current.total / before.total - 1) * 100) : null;
}

/** The category of money that was spent and not written down (`accounts.ts`). It is none of the person's. */
export const UNWRITTEN = 'unwritten';
/** What the person wrote down: only that makes a day quiet or not. */
export const writtenDown = (tx: Spend[]): Spend[] => tx.filter(({ cat }) => cat !== UNWRITTEN);

/** Days without spending before today, counted from the first expense ever written down. */
export function quietDaysInARow(tx: Spend[], today: Day): number {
  const past = writtenDown(tx).map((spend) => spend.date).filter((date) => date <= today);
  if (!past.length) return 0;
  const last = past.reduce((a, b) => (a > b ? a : b));
  return Math.max(0, daysBetween(last, today) - 1);
}

export const firstOfNextMonth = (now: Date): Day => dayOf(new Date(now.getFullYear(), now.getMonth() + 1, 1));
