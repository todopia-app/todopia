import { describe, expect, it } from 'vitest';
import type { HourWeather } from '../../../weather';
import { hoursFrom, lightAt, marksFrom, momentAt, softLine, sunTimes } from './hours';

const on = (hour: number, minute = 0) => new Date(2027, 0, 1, hour, minute);
const step = (hour: number, temp: number, sky: HourWeather['sky'] = 'clear'): HourWeather => ({ t: on(hour).getTime() / 1000, temp, sky, day: true });

describe('the weather at a moment', () => {
  const STEPS = [step(6, 2), step(12, 8, 'rain'), step(18, 5)];

  it('has the temperature on the way from one step to the next, and the sky of the one that began', () => {
    expect(momentAt(STEPS, on(9))).toMatchObject({ temp: 5, sky: 'clear' });
    expect(momentAt(STEPS, on(12))).toMatchObject({ temp: 8, sky: 'rain' });
    expect(momentAt(STEPS, on(17, 59))?.sky).toBe('rain');
  });

  it('is the first step before all of them, and ends a while after the last', () => {
    expect(momentAt(STEPS, on(1))?.temp).toBe(2);
    expect(momentAt(STEPS, on(23))?.temp).toBe(5);
    expect(momentAt(STEPS, new Date(2027, 0, 2, 1))).toBeUndefined();
    expect(momentAt([], on(9))).toBeUndefined();
  });
});

describe('a day of it', () => {
  it('is as long as the forecast reaches', () => {
    const steps = Array.from({ length: 30 }, (_, i) => step(i, i));
    expect(hoursFrom(steps, on(0))).toHaveLength(25);
    expect(hoursFrom(steps.slice(0, 10), on(0))).toHaveLength(16);
  });

  it('is marked at every third hour of the clock, whenever it starts', () => {
    expect(marksFrom(on(10, 40)).map(({ at }) => at.getHours())).toEqual([12, 15, 18, 21, 0, 3, 6, 9]);
    expect(marksFrom(on(0)).map(({ at }) => at.getHours())).toEqual([3, 6, 9, 12, 15, 18, 21]);
    expect(marksFrom(on(0))[3]?.share).toBe(0.5);
  });

  it('knows its sunrise and sunset, and that there is none in a polar night', () => {
    const { rise, set } = sunTimes(on(3), { lat: 47.01, lon: 28.86 })!;
    expect((set.getTime() - rise.getTime()) / 3_600_000).toBeCloseTo(8.6, 0);
    expect(sunTimes(new Date(2027, 11, 21), { lat: 78, lon: 15 })).toBeNull();
  });

  it('is drawn through every point', () => {
    const line = softLine([{ x: 0, y: 10 }, { x: 10, y: 0 }, { x: 20, y: 10 }]);
    expect(line.startsWith('M0.0 10.0C')).toBe(true);
    expect(line).toContain('10.0 0.0C');
    expect(line.endsWith('20.0 10.0')).toBe(true);
  });
});

describe('the colour of an hour', () => {
  it('is one of the named lights at its hour, a mix between two, and the last ones past the ends', () => {
    expect(lightAt(13)).toBe('#7fb4e6');
    expect(lightAt(24)).toBe('#6f78c4');
    expect(lightAt(4)).toBe('#a79ad6');
    expect(lightAt(30)).toBe('#6f78c4');
    expect([lightAt(13), lightAt(16.2)]).not.toContain(lightAt(14.5));
  });
});
