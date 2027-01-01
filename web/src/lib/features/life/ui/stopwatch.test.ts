import { describe, expect, it } from 'vitest';
import { countdown, elapsed, pause, start } from './stopwatch';

const stopped = { startedAt: null, before: 0 };

describe('stopwatch', () => {
  it('adds up what ran between pauses', () => {
    let watch = start(stopped, 1000);
    watch = pause(watch, 4000);
    expect(elapsed(watch, 90_000)).toBe(3000);
    watch = start(watch, 100_000);
    expect(elapsed(watch, 102_000)).toBe(5000);
  });

  it('is not started twice', () => {
    const watch = start(stopped, 1000);
    expect(start(watch, 5000)).toBe(watch);
  });

  it('counts the minutes of a phone that slept, but not a clock set back', () => {
    const watch = start(stopped, 1000);
    expect(elapsed(watch, 1000 + 600_000)).toBe(600_000);
    expect(elapsed(watch, 0)).toBe(0);
  });
});

it('writes what is left as minutes and seconds', () => {
  expect([0, 999, 65_000, 600_000, -5].map(countdown)).toEqual(['0:00', '0:01', '1:05', '10:00', '0:00']);
});
