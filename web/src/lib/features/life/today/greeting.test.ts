import { expect, it } from 'vitest';
import { blankState } from '../../../life/domain/blank';
import { rollOver } from '../../../life/domain/roll';
import { greetingAt } from './greeting';

const begun = blankState(new Date(2026, 11, 30, 22));
const HOURS = [9, 14, 19, 21, 24];

it('welcomes on the first day, however late', () => {
  expect(HOURS.map((hour) => greetingAt(hour, begun))).toEqual(['morning', 'afternoon', 'evening', 'evening', 'evening']);
});

it('is night until first light: nobody is greeted with a morning at one', () => {
  const next = rollOver(begun, '2026-12-31');
  expect([0.1, 1, 4.9, 5].map((hour) => greetingAt(hour, next))).toEqual(['night', 'night', 'night', 'morning']);
});

it('says good night from the second day on, also when nothing was done on the first', () => {
  const next = rollOver(begun, '2026-12-31');
  expect(HOURS.map((hour) => greetingAt(hour, next))).toEqual(['morning', 'afternoon', 'evening', 'night', 'night']);
});
