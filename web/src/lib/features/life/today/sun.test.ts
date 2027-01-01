import { describe, expect, it } from 'vitest';
import { sceneHour, sunDay } from './sun';

const CHISINAU = { lat: 47.01, lon: 28.86 };
const HOUR = 3_600_000;
const utc = (text: string): Date => new Date(`${text}:00Z`);
const minutesFrom = (date: number, text: string): number => Math.abs(date - utc(text).getTime()) / 60_000;

describe('the sun of a place', () => {
  // Published times.
  it.each([
    ['Chișinău in winter', '2027-01-01T10:00', CHISINAU, '2027-01-01T05:48', '2027-01-01T14:28'],
    ['London in summer', '2027-06-21T10:00', { lat: 51.51, lon: -0.13 }, '2027-06-21T03:43', '2027-06-21T20:22'],
    ['Sydney in summer', '2027-01-01T02:00', { lat: -33.87, lon: 151.21 }, '2026-12-31T18:48', '2027-01-01T09:09']
  ])('%s rises and sets when it does', (_, now, place, rise, set) => {
    const { noon, half } = sunDay(utc(now), place);
    expect(minutesFrom(noon.getTime() - half * HOUR, rise)).toBeLessThan(5);
    expect(minutesFrom(noon.getTime() + half * HOUR, set)).toBeLessThan(5);
  });

  it('is up all day or never beyond the polar circle', () => {
    const TROMSO = { lat: 69.65, lon: 18.96 };
    expect(sunDay(utc('2027-06-21T10:00'), TROMSO).half).toBe(12);
    expect(sunDay(utc('2027-12-21T10:00'), TROMSO).half).toBe(0);
  });
});

describe('the hour a scene shows', () => {
  it('is evening when the sun goes down outside, whatever the clock says', () => {
    expect(sceneHour(utc('2027-01-01T14:28'), CHISINAU)).toBeCloseTo(19.2, 0);
    expect(sceneHour(utc('2027-06-21T14:28'), CHISINAU)).toBeLessThan(17);
  });

  it('goes up through the whole day and is night until dawn', () => {
    const hours = Array.from({ length: 48 }, (_, i) => sceneHour(new Date(utc('2027-01-01T05:10').getTime() + i * 0.25 * HOUR), CHISINAU));
    expect(hours).toEqual([...hours].sort((a, b) => a - b));
    expect(sceneHour(utc('2027-01-01T02:00'), CHISINAU)).toBe(24);
    expect(sceneHour(utc('2027-01-01T22:30'), CHISINAU)).toBe(24);
  });

  it('is the clock without a place', () => {
    expect(sceneHour(new Date(2027, 0, 1, 16, 30), null)).toBe(16.5);
    expect(sceneHour(new Date(2027, 0, 1, 3), null)).toBe(24);
  });
});
