import { describe, expect, it } from 'vitest';
import type { Spend } from '../../../../life/domain/types';
import { changeSoFar } from './compare';

const spend = (date: string, amt: number): Spend => ({ id: date, date, cat: 'food', name: 'Bread', amt });
const now = new Date(2027, 0, 10, 12);

describe('changeSoFar', () => {
  it('compares the same days of both months', () => {
    const tx = [spend('2026-12-05', 40), spend('2026-12-28', 900), spend('2027-01-03', 30), spend('2027-01-20', 500)];
    expect(changeSoFar(tx, now)).toBe(-25);
  });

  it('says nothing in the first week: one rent more or less turns it around', () => {
    const tx = [spend('2026-12-01', 40), spend('2027-01-01', 30)];
    expect([changeSoFar(tx, new Date(2027, 0, 6, 12)), changeSoFar(tx, new Date(2027, 0, 7, 12))]).toEqual([null, -25]);
  });

  it('says nothing without a last month', () => {
    expect(changeSoFar([spend('2027-01-03', 30), spend('2026-12-28', 9)], now)).toBeNull();
  });
});
