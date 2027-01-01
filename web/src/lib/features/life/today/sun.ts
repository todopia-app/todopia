import { hourOf } from '../../../life/domain/dates';
import { FIRST_LIGHT, MIDNIGHT } from '../art/lake/sky';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RADIANS = Math.PI / 180;

/** Where the sun of a day stands highest and how long it is up before and after, in hours. */
export interface SunDay {
  noon: Date;
  /** Half of the day's length; nearly 0 in a polar night, nearly 12 where it does not set. */
  half: number;
}

/** The solar day `now` is in, for a place on Earth: NOAA's short formulas, right to a minute or two between the polar circles. */
export function sunDay(now: Date, { lat, lon }: { lat: number; lon: number }): SunDay {
  const noonOf = (day: number): { noon: number; declination: number } => {
    const start = Date.UTC(new Date(day).getUTCFullYear(), 0, 1);
    const year = ((2 * Math.PI) / 365) * ((day - start) / DAY);
    const minutes = 229.18 * (0.000075 + 0.001868 * Math.cos(year) - 0.032077 * Math.sin(year) - 0.014615 * Math.cos(2 * year) - 0.040849 * Math.sin(2 * year));
    const declination = 0.006918 - 0.399912 * Math.cos(year) + 0.070257 * Math.sin(year) - 0.006758 * Math.cos(2 * year) + 0.000907 * Math.sin(2 * year) - 0.002697 * Math.cos(3 * year) + 0.00148 * Math.sin(3 * year);
    return { noon: day + (720 - 4 * lon - minutes) * 60_000, declination };
  };
  const midnight = Math.floor(now.getTime() / DAY) * DAY;
  // The place's noon can belong to the day before or after in Greenwich.
  const { noon, declination } = [midnight - DAY, midnight, midnight + DAY].map(noonOf).reduce((a, b) => (Math.abs(a.noon - now.getTime()) <= Math.abs(b.noon - now.getTime()) ? a : b));
  // The edge of the sun on the horizon, with what the air bends.
  const cosine = Math.cos(90.833 * RADIANS) / (Math.cos(lat * RADIANS) * Math.cos(declination)) - Math.tan(lat * RADIANS) * Math.tan(declination);
  return { noon: new Date(noon), half: Math.acos(Math.min(1, Math.max(-1, cosine))) / RADIANS / 15 };
}

/** How long it dawns and how long after sunset the night is deep. */
const DAWN = 0.7;
const DEEP = 4;

/**
 * The hour a scene shows. Every scene is painted for one day, with the sun up at about six and down at about seven in the
 * evening; a real day is stretched onto it, so that it gets dark there when it does outside. Without a place it is the
 * clock's hour. Before dawn it is the night before.
 */
export function sceneHour(now: Date, place: { lat: number; lon: number } | null): number {
  if (!place) return hourOf(now) < FIRST_LIGHT ? MIDNIGHT : hourOf(now);
  const day = sunDay(now, place);
  const half = Math.min(11, Math.max(1, day.half));
  const from = (now.getTime() - day.noon.getTime()) / HOUR;
  const painted: [at: number, hour: number][] = [
    [-half - DAWN, FIRST_LIGHT],
    [-half, 6.2],
    [0, 12.5],
    [half, 19.2],
    [half + DAWN, 20.5],
    [half + DEEP, MIDNIGHT]
  ];
  if (from < painted[0]![0]) return MIDNIGHT;
  const next = painted.findIndex(([at]) => at > from);
  if (next < 0) return MIDNIGHT;
  const [before, after] = [painted[Math.max(0, next - 1)]!, painted[next]!];
  return before[1] + ((from - before[0]) / (after[0] - before[0])) * (after[1] - before[1]);
}
