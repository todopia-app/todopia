import { describe, expect, it } from 'vitest';
import { monthOfSpending } from '../../../../life/domain/spending';
import type { Spend } from '../../../../life/domain/types';
import { quietDays } from './quiet';

const now = new Date(2027, 0, 10, 12);
const spend = (date: string): Spend => ({ id: date, date, cat: 'food', name: 'Bread', amt: 4 });
const quiet = (month: string, ...dates: string[]) => {
  const tx = dates.map(spend);
  return quietDays(monthOfSpending(tx, [], month, now), tx);
};

describe('quiet days', () => {
  it('are not counted before the first expense ever written down', () => {
    expect(quiet('2027-01')).toMatchObject({ count: 0, inARow: 0 });
    expect(quiet('2027-01', '2027-01-06', '2027-01-08')).toMatchObject({ count: 3, inARow: 2 });
    expect(quiet('2027-01', '2027-01-08').days.slice(6, 11)).toEqual(['unknown', 'spent', 'quiet', 'quiet', 'unknown']);
  });

  it('cover the whole month once expenses are known from before it', () => {
    expect(quiet('2027-01', '2026-12-30')).toMatchObject({ count: 10, inARow: 10 });
    expect(quiet('2026-12', '2026-11-02', '2026-12-31')).toMatchObject({ count: 30, inARow: 0 });
  });
});
