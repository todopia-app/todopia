import { describe, expect, it } from 'vitest';
import type { DayWeather, HourWeather } from '../../../weather';
import { daysAfter, stepAt } from './forecast';

const step = (hour: number): HourWeather => ({ t: new Date(2027, 0, 1, hour).getTime() / 1000, sky: 'clear', temp: hour, day: true });
const day = (date: string): DayWeather => ({ date, sky: 'rain', max: 4, min: -1, precip: 2 });

describe('the weather on Today', () => {
  it('is the step that began last, also between two that stand far apart', () => {
    const steps = [step(6), step(12), step(18)];
    expect(stepAt(steps, new Date(2027, 0, 1, 12))?.temp).toBe(12);
    expect(stepAt(steps, new Date(2027, 0, 1, 17, 59))?.temp).toBe(12);
    expect(stepAt(steps, new Date(2027, 0, 1, 23))?.temp).toBe(18);
  });

  it('is the first step of the day before any began, and nothing without steps', () => {
    expect(stepAt([step(6), step(12)], new Date(2027, 0, 1, 1))?.temp).toBe(6);
    expect(stepAt([], new Date(2027, 0, 1, 1))).toBeUndefined();
  });

  it('goes on with the days after today, over the end of a month, without those nobody knows', () => {
    const known = new Map(['2027-01-31', '2027-02-01', '2027-02-03'].map((date) => [date, day(date)]));
    expect(daysAfter(new Date(2027, 0, 31, 23, 30), 3, (date) => known.get(date)).map(({ date }) => date)).toEqual(['2027-02-01', '2027-02-03']);
  });
});
