import { untrack } from 'svelte';
import { clamp } from '../../../life/domain/misc';
import { mix } from './colour';
import { usePace } from './pace';
import { wantsLessMotion } from './pause';

/** What every scene of Today shares: how its day moves, and how its colours follow the hour. */

const BEFORE_SUNRISE = 5.2;

/** The hour a scene shows: it moves to a new time instead of jumping there, unless somebody is in a hurry (`pace.ts`). Call it while the scene is being set up. */
export function useDay(time: () => number, sunrise: boolean): { readonly shown: number } {
  const isHurried = usePace();
  let shown = $state(untrack(() => (sunrise ? BEFORE_SUNRISE : time())));
  $effect(() => {
    const to = time();
    const from = untrack(() => shown);
    const way = Math.abs(to - from);
    if (!way) return;
    // From the last hour of the night to the first of the morning, or back: the day between them is another one.
    const isOverNight = Math.max(from, to) > 23 && Math.min(from, to) < 7;
    if (isOverNight || wantsLessMotion() || untrack(isHurried)) {
      shown = to;
      return;
    }
    const lasts = way < 1.2 ? 220 : 900 + Math.min(1500, way * 190);
    const began = performance.now();
    let frame = requestAnimationFrame(function move(now) {
      const share = Math.min(1, Math.max(0, now - began) / lasts);
      shown = from + (to - from) * (1 - (1 - share) ** 3);
      if (share < 1) frame = requestAnimationFrame(move);
    });
    return () => cancelAnimationFrame(frame);
  });
  return {
    get shown() {
      return shown;
    }
  };
}

/** How a scene looks at one hour. `night`: 0 = day, 1 = deep night. Colours are `#rrggbb`; `ink` is what reads on its sky. */
export interface HourLook<Part extends string> {
  hour: number;
  night: number;
  colours: Record<Part | 'ink', string>;
}

export interface MixedLook<Part extends string> {
  night: number;
  colours: Record<Part | 'ink', string>;
}

/** The look between the two nearest hours of `looks`, which go up from 5 to 24. */
export function lookAt<Part extends string>(looks: readonly HourLook<Part>[], time: number): MixedLook<Part> {
  const hour = clamp(time, looks[0]!.hour, looks.at(-1)!.hour);
  const next = Math.max(1, looks.findIndex((look) => look.hour >= hour));
  const before = looks[next - 1]!;
  const after = looks[next]!;
  const share = (hour - before.hour) / (after.hour - before.hour);
  const colours = Object.fromEntries(Object.entries<string>(before.colours).map(([part, colour]) => [part, mix(colour, after.colours[part as Part], share)]));
  return { night: before.night + (after.night - before.night) * share, colours: colours as MixedLook<Part>['colours'] };
}

/** Its colours as custom properties, `--<part>` … `--ink`, and `--n`, the night from 0 to 1. */
export const lookStyle = <Part extends string>({ night, colours }: MixedLook<Part>): string =>
  [`--n:${night.toFixed(3)}`, ...Object.entries<string>(colours).map(([part, colour]) => `--${part}:${colour}`)].join(';');
