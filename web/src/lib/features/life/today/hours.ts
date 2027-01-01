import type { HourWeather, Sky } from '../../../weather';
import { mix } from '../art/colour';
import { sunDay } from './sun';

const HOUR = 3_600_000;
export const HOURS = 24;

/** The weather at one moment; the temperature between two steps of the forecast is on the line between them. */
export interface Moment {
  at: Date;
  temp: number;
  sky: Sky;
  isDay: boolean;
}

/** `steps` in order, an hour or six apart. Nothing without steps, or past the last of them. */
export function momentAt(steps: readonly HourWeather[], at: Date): Moment | undefined {
  const time = at.getTime() / 1000;
  const next = steps.findIndex(({ t }) => t > time);
  const before = next < 0 ? steps.at(-1) : (steps[next - 1] ?? steps[next]);
  if (!before || (next < 0 && time - before.t > 6 * 3600)) return undefined;
  const after = steps[next] ?? before;
  const share = after.t > before.t ? Math.max(0, time - before.t) / (after.t - before.t) : 0;
  return { at, temp: before.temp + (after.temp - before.temp) * share, sky: before.sky, isDay: before.day };
}

/** A moment for every hour of the 24 from `start`, both ends with it; as many as the forecast reaches. */
export const hoursFrom = (steps: readonly HourWeather[], start: Date): Moment[] =>
  Array.from({ length: HOURS + 1 }, (_, i) => momentAt(steps, new Date(start.getTime() + i * HOUR))).filter((moment) => moment !== undefined);

/** Where the full hours that are written under the line stand, as shares of it: every third of the clock, none at the very edge. */
export function marksFrom(start: Date): { share: number; at: Date }[] {
  const first = new Date(start);
  first.setMinutes(0, 0, 0);
  return Array.from({ length: HOURS + 1 }, (_, i) => new Date(first.getTime() + i * HOUR))
    .filter((at) => at.getHours() % 3 === 0)
    .map((at) => ({ at, share: (at.getTime() - start.getTime()) / (HOURS * HOUR) }))
    .filter(({ share }) => share > 0.035 && share < 0.965);
}

/** Null where the sun does not rise or does not set that day. */
export function sunTimes(day: Date, place: { lat: number; lon: number }): { rise: Date; set: Date } | null {
  const { noon, half } = sunDay(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12), place);
  return half > 0 && half < 12 ? { rise: new Date(noon.getTime() - half * HOUR), set: new Date(noon.getTime() + half * HOUR) } : null;
}

/** A soft line through points that stand evenly: it touches every one and never swings past them by much. */
export function softLine(points: readonly { x: number; y: number }[]): string {
  const at = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))]!;
  return points
    .map(({ x, y }, i) => {
      if (!i) return `M${x.toFixed(1)} ${y.toFixed(1)}`;
      const [a, b, c, d] = [at(i - 2), at(i - 1), at(i), at(i + 1)];
      const turn = (from: number, to: number) => (to - from) / 6;
      return `C${(b.x + turn(a.x, c.x)).toFixed(1)} ${(b.y + turn(a.y, c.y)).toFixed(1)} ${(c.x - turn(b.x, d.x)).toFixed(1)} ${(c.y - turn(b.y, d.y)).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join('');
}

export const isWet = (sky: Sky): boolean => sky === 'rain' || sky === 'drizzle' || sky === 'thunder';

/** The line's colour at an hour a scene shows: blue by day, gold in the late light, rose at sunset, lilac through the night. */
const LIGHTS: readonly [hour: number, colour: string][] = [
  [5, '#a79ad6'],
  [6.3, '#eda08a'],
  [8.5, '#8fc0ea'],
  [13, '#7fb4e6'],
  [16.2, '#f4b860'],
  [18.9, '#ee8f74'],
  [20.6, '#8d86d0'],
  [24, '#6f78c4']
];
export function lightAt(hour: number): string {
  const next = LIGHTS.findIndex(([at]) => at >= hour);
  if (next < 1) return LIGHTS.at(next)![1];
  const [before, after] = [LIGHTS[next - 1]!, LIGHTS[next]!];
  return mix(before[1], after[1], (hour - before[0]) / (after[0] - before[0]));
}
