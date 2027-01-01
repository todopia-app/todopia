import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assignOrder } from '../records/order';
import { assemble, blankRecords } from '../records/records';
import { accountsNow, isOpen, myMoney, unwrittenSpending, type Pile } from './accounts';
import { parseDay } from './dates';
import { withProgress } from './habits';
import { budgetsOf } from './limits';
import type { Market } from './rates';
import { monthOf, monthOfSpending } from './spending';
import type { Budget, State } from './types';

// The cases of proto/testdata/life: what the records mean. The server reads them too, for the assistants' tools
// (server/internal/planner/life, ADR 0101), and runs the same files: a rule that changes here changes there and in them.

type Records = Record<string, Record<string, Record<string, unknown>>>;
interface Case {
  name: string;
  today: string;
  records: Records;
}
const corpus = <T>(name: string): T[] => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../../../../proto/testdata/life/${name}.json`), 'utf8')) as T[];

const noon = (day: string): Date => {
  const date = parseDay(day);
  date.setHours(12);
  return date;
};

function stateOf({ records, today }: Case): State {
  const entries = new Map(blankRecords(noon(today)).map((rec) => [`${rec.k}/${rec.id}`, { rec }]));
  for (const [k, items] of Object.entries(records)) for (const [id, d] of Object.entries(items)) entries.set(`${k}/${id}`, { rec: { k, id, u: 1, d } });
  return assemble(entries, noon(today));
}

describe('money', () => {
  const pile = ({ sum, uncounted }: Pile) => ({ sum, uncounted: uncounted.map(({ account }) => account.id) });
  it.each(corpus<Case & { market: Market['rates']; want: unknown }>('money'))('$name', (one) => {
    const state = stateOf(one);
    const rates = { own: state.rates, market: { base: 'USD' as const, date: one.today, rates: one.market } };
    const now = accountsNow(state, state.day);
    const { all, onHand, aside } = myMoney(now.filter(({ account }) => isOpen(account)), state.currency, rates);
    expect({
      accounts: now.map(({ account, balance, checked, entries }) => ({
        id: account.id,
        balance,
        checked,
        lines: entries.map(({ id, kind, date, amount }) => ({ id, kind: kind === 'spend' ? 'expense' : kind, date, amount }))
      })),
      all: pile(all),
      on_hand: pile(onHand),
      aside: pile(aside),
      unwritten: unwrittenSpending(now, state.currency, rates).map(({ date, amt }) => ({ date, amt }))
    }).toEqual(one.want);
  });
});

describe('months', () => {
  /** `features/life/pages/money/budget.ts` budgetsInForce, out of reach from here. */
  const inForce = (budgets: Budget[]): Budget[] => {
    const month = budgets.filter(({ id, max }) => id === 'month' && max > 0);
    return month.length ? month : budgets.filter(({ id, gone }) => id !== 'month' && !gone);
  };
  it.each(corpus<Case & { month: string; want: unknown }>('months'))('$name', (one) => {
    const state = stateOf(one);
    const month = monthOfSpending(state.tx, inForce(budgetsOf(state.budgets, one.month, monthOf(parseDay(one.today)))), one.month, noon(one.today));
    const spent = Object.fromEntries(Object.entries(month.byCategory).filter(([, sum]) => sum !== 0));
    expect({ total: month.total, limit: month.budget, left: month.left, per_day: month.perDay, by_category: spent }).toEqual(one.want);
  });
});

describe('days', () => {
  it.each(corpus<Case & { then?: { id: string; val?: number; goal?: number }; want: unknown }>('days'))('$name', (one) => {
    const state = stateOf(one);
    const habits = state.habits.map((habit) => (habit.id === one.then?.id ? withProgress(habit, one.then) : habit));
    expect({
      day: state.day,
      habits: habits.map(({ id, val, goal, streak, week }) => ({ id, val, goal, streak, week })),
      streak: state.streak,
      days_off: state.freezes,
      nights: state.sleep
    }).toEqual(one.want);
  });
});

it.each(corpus<{ name: string; known: (number | null)[]; want: number[] }>('order'))('order: $name', ({ known, want }) => {
  expect(assignOrder(known.map((_, index) => String(index)), (id) => known[Number(id)] ?? undefined)).toEqual(want);
});
