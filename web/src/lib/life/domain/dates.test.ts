import { describe, expect, it } from 'vitest';
import { addDays, clock, dayOf, daysBetween, hourOf, longDate, mondayOf, parseDay } from './dates';

describe('dates', () => {
  it('are the person’s own calendar days', () => {
    expect(dayOf(new Date(2027, 0, 4, 23, 59))).toBe('2027-01-04');
    expect(dayOf(parseDay('2027-12-31'))).toBe('2027-12-31');
    expect(dayOf(addDays(parseDay('2027-02-28'), 1))).toBe('2027-03-01');
  });
  it('count days across a clock change', () => {
    expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2);
    expect(daysBetween('2027-11-08', '2027-10-30')).toBe(-9);
  });
  it('begin the week on Monday', () => {
    expect(dayOf(mondayOf(parseDay('2027-01-10')))).toBe('2027-01-04');
    expect(dayOf(mondayOf(parseDay('2027-01-04')))).toBe('2027-01-04');
  });
  it('read well', () => {
    expect(longDate(parseDay('2026-12-27'))).toBe('Sunday 27 December');
    expect([7, 13.5, 0, 12, 24, 9.999].map(clock)).toEqual(['7 am', '1:30 pm', '12 am', '12 pm', '12 am', '10 am']);
    expect(hourOf(new Date(2027, 0, 4, 13, 30))).toBe(13.5);
  });
});
