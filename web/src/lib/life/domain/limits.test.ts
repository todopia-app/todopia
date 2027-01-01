import { describe, expect, it } from 'vitest';
import { budgetsOf, limitIn, withLimit } from './limits';
import type { Budget } from './types';

const food = (patch: Partial<Budget> = {}): Budget => ({ id: 'food', name: 'Food', icon: 'x', c: '#000', max: 0, ...patch });
const NOW = '2027-03';
/** What the limit was in each month. */
const read = (budget: Budget, ...months: string[]) => months.map((month) => limitIn(budget, month, NOW));

describe('a limit', () => {
  it('that changes leaves the months behind as they were', () => {
    const changed = withLimit(withLimit(food({ max: 200 }), 300, '2027-01'), 400, NOW);
    expect(changed).toMatchObject({ max: 400, since: { '2026-12': 200, '2027-01': 300, '2027-03': 400 } });
    expect(read(changed, '2026-06', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04')).toEqual([200, 200, 300, 300, 400, 400]);
  });

  it('counts before the first one that is known, too', () => {
    expect(read(withLimit(food(), 300, NOW), '2026-01', NOW)).toEqual([300, 300]);
    expect(read(food({ max: 300 }), '2026-01')).toEqual([300]);
  });

  it('mended in its month was never another one', () => {
    expect(withLimit(withLimit(food(), 3000, NOW), 300, NOW).since).toEqual({ [NOW]: 300 });
  });

  it('can be taken away: the months before had it', () => {
    const without = withLimit(food({ max: 300 }), 0, NOW);
    expect(read(without, '2027-02', NOW)).toEqual([300, 0]);
    expect(withLimit(withLimit(food(), 300, NOW), 0, NOW)).toMatchObject({ max: 0, since: {} });
  });

  it('is the one in force, also when a client that keeps no months changed it', () => {
    const older = food({ max: 250, since: { '2026-06': 200 } });
    expect(read(older, '2027-01', NOW)).toEqual([200, 250]);
    expect(withLimit(older, 400, NOW).since).toEqual({ '2026-06': 200, '2027-02': 250, '2027-03': 400 });
  });

  it('that stays the same writes nothing', () => {
    const same = food({ max: 300 });
    expect(withLimit(same, 300, NOW)).toBe(same);
  });
});

it('the budgets of a month have a category that was removed since', () => {
  const kids = { ...withLimit(food({ id: 'kids', max: 120 }), 0, NOW), gone: true };
  const budgets = [food({ max: 300 }), kids];
  expect(budgetsOf(budgets, '2027-02', NOW)).toEqual([budgets[0], { ...kids, max: 120, gone: false }]);
  expect(budgetsOf(budgets, NOW, NOW)).toEqual(budgets);
});
