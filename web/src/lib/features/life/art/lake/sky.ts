import { clamp } from '../../../../life/domain/misc';
import { mix } from '../colour';
import { betterInk } from '../weather';

export const FIRST_LIGHT = 5;
export const MIDNIGHT = 24;

interface Colours {
  /** Sky from top to horizon. */
  s1: string;
  s2: string;
  s3: string;
  /** Mountains, far and near. */
  m1: string;
  m2: string;
  /** Hills from the far shore to the grass in front. */
  h1: string;
  h2: string;
  h3: string;
  h4: string;
  /** Water, far and near. */
  w1: string;
  w2: string;
  /** Clouds. */
  cl: string;
  /** Words written on the sky. */
  ink: string;
}
interface Moment {
  hour: number;
  /** 0 = day, 1 = deep night. */
  night: number;
  colours: Colours;
}

/** What the words of a dark hour are written in. */
export const LIGHT_INK = '#fff6ea';

/** How the valley looks at a few moments of the day; everything between is mixed from the two nearest. */
const MOMENTS: Moment[] = [
  {
    hour: 5,
    night: 0.28,
    colours: { s1: '#8388cf', s2: '#f0a9ae', s3: '#ffdcae', m1: '#b7a4cc', m2: '#9489bb', h1: '#93a996', h2: '#74967f', h3: '#557c68', h4: '#3f6354', w1: '#ffd2b4', w2: '#c795b8', cl: '#ffd8cf', ink: '#33305c' }
  },
  {
    hour: 7.5,
    night: 0,
    colours: { s1: '#83bce8', s2: '#cfe6ee', s3: '#fff0cf', m1: '#a9bfdd', m2: '#8aa6cc', h1: '#aed0a0', h2: '#8cbd87', h3: '#66a270', h4: '#4a8259', w1: '#f0f7ee', w2: '#8fc6e6', cl: '#ffffff', ink: '#26385c' }
  },
  {
    hour: 12,
    night: 0,
    colours: { s1: '#69b1e6', s2: '#b5dcf1', s3: '#eff7ea', m1: '#a3bfe0', m2: '#7f9fc9', h1: '#b3d69a', h2: '#8fc382', h3: '#67a96c', h4: '#488656', w1: '#e8f6f4', w2: '#79bce4', cl: '#ffffff', ink: '#22365c' }
  },
  {
    hour: 16.5,
    night: 0,
    colours: { s1: '#79a8d8', s2: '#f4d6a8', s3: '#ffe7b0', m1: '#c1b0c8', m2: '#9b94bd', h1: '#c6cc8b', h2: '#a2b877', h3: '#789c66', h4: '#567a52', w1: '#ffeec4', w2: '#a8b9cf', cl: '#fff0d9', ink: '#33365a' }
  },
  {
    hour: 18.6,
    night: 0.4,
    colours: { s1: '#6c5c9f', s2: '#e8857a', s3: '#ffc584', m1: '#a5708f', m2: '#7d5b88', h1: '#99806f', h2: '#7a7468', h3: '#58645c', h4: '#3f5150', w1: '#ffcf9a', w2: '#b56f8b', cl: '#ffbca6', ink: LIGHT_INK }
  },
  {
    hour: 20.5,
    night: 0.85,
    colours: { s1: '#272e68', s2: '#5b4a88', s3: '#b36c88', m1: '#51498a', m2: '#3c3a72', h1: '#3f5570', h2: '#344b64', h3: '#294057', h4: '#1f3347', w1: '#a4779f', w2: '#454983', cl: '#6d6198', ink: LIGHT_INK }
  },
  {
    hour: 24,
    night: 1,
    colours: { s1: '#0f1843', s2: '#213069', s3: '#44538f', m1: '#36437c', m2: '#293467', h1: '#2f4c62', h2: '#264256', h3: '#1d3649', h4: '#162a3a', w1: '#6f82bd', w2: '#2c3c78', cl: '#43507f', ink: LIGHT_INK }
  }
];

/** The sky behind the words. */
export const behindWords = ({ s1, s2 }: Pick<Colours, 's1' | 's2'>): string => mix(s1, s2, 0.35);

/** Daylight is softened with a little cream; the night keeps its colours. */
const CREAM = '#fdf6f2';
const SUNSET = 19.6;

export interface Sky {
  /** 0 = day, 1 = deep night. */
  night: number;
  isDay: boolean;
  /** Where the sun or the moon stands, in the picture's own units. */
  x: number;
  y: number;
  colours: Colours;
}

export function skyAt(time: number): Sky {
  const hour = clamp(time, FIRST_LIGHT, MIDNIGHT);
  const next = Math.max(1, MOMENTS.findIndex((moment) => moment.hour >= hour));
  const before = MOMENTS[next - 1]!;
  const after = MOMENTS[next]!;
  const share = (hour - before.hour) / (after.hour - before.hour);
  const night = before.night + (after.night - before.night) * share;
  const softness = 0.2 * (1 - night);

  const mixed = Object.entries(before.colours).map(([part, colour]) => [part, mix(mix(colour, after.colours[part as keyof Colours], share), CREAM, softness)]);
  const colours = Object.fromEntries(mixed) as unknown as Colours;
  const [ink, later] = [before.colours.ink, after.colours.ink];
  // Dark words turn light at once, in the minute in which light ones read better.
  colours.ink = ink !== LIGHT_INK && later === LIGHT_INK ? betterInk(behindWords(colours), ink, later) : mix(ink, later, share);

  const isDay = hour < SUNSET;
  const way = isDay ? (hour - 4.6) / 15 : (hour - SUNSET) / 5.2;
  return {
    night,
    isDay,
    x: isDay ? 600 + way * 640 : 760 + way * 190,
    y: 322 - (isDay ? Math.sin(Math.PI * way) * 236 : Math.sin((Math.PI / 2) * way) * 226),
    colours
  };
}

/** The sky as custom properties, `--s1` … `--ink`, plus `--n` (night), `--sx` and `--sy` (sun or moon). */
export function skyStyle({ night, x, y, colours }: Sky): string {
  const parts = Object.entries(colours).map(([part, colour]) => `--${part}:${colour}`);
  return [`--n:${night.toFixed(3)}`, `--sx:${x.toFixed(1)}px`, `--sy:${y.toFixed(1)}px`, ...parts].join(';');
}

/** Which greeting fits; the planner asks `today/greeting.ts`. */
export function partOfDay(time: number): 'morning' | 'afternoon' | 'evening' | 'night' {
  if (time < FIRST_LIGHT) return 'night';
  if (time < 12) return 'morning';
  if (time < 17) return 'afternoon';
  return time < 21 ? 'evening' : 'night';
}

/** In English. */
export const greeting = (time: number): string => ({ morning: 'Hello', afternoon: 'Good afternoon', evening: 'Easy evening', night: 'Sleep well' })[partOfDay(time)];
