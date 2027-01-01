import { mix } from '../art/colour';

/** How far around a crossing the hours are stretched to make up for the jump, and how long the jump takes. */
const AROUND = 1;
const JUMP = 0.08;

/**
 * Between day and night there are minutes in which neither dark nor light words read on the sky. A scene hurries through
 * them: `lastDark` is the last hour whose sky carries dark words, `firstLight` the first that carries light ones. `dusk`
 * goes from 0 to 1 between the two: until then clouds may not darken the sky, or the dark words would drown in them.
 */
export function twilight(hour: number, lastDark: number, firstLight: number): { hour: number; isLight: boolean; dusk: number } {
  const middle = (lastDark + firstLight) / 2;
  const share = (value: number, from: number, to: number) => (value - from) / (to - from);
  const [start, before, after, end] = [lastDark - AROUND, middle - JUMP / 2, middle + JUMP / 2, firstLight + AROUND];
  const isLight = hour >= middle;
  if (hour <= start || hour >= end) return { hour, isLight, dusk: +isLight };
  if (hour < before) return { hour: start + share(hour, start, before) * (lastDark - start), isLight, dusk: 0 };
  if (hour > after) return { hour: firstLight + share(hour, after, end) * (end - firstLight), isLight, dusk: 1 };
  const dusk = share(hour, before, after);
  return { hour: lastDark + dusk * (firstLight - lastDark), isLight, dusk };
}

/** Clouds over the last dark words of an evening are paler than its clear sky: the words would be lost in the grey that rain makes of it. */
export const paler = (sky: string, { night, dusk, cover }: { night: number; dusk: number; cover: number }): string => mix(sky, '#d9d2e0', Math.min(0.34, night * 1.4) * (1 - dusk) * cover);
