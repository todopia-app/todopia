import { Tween } from 'svelte/motion';
import { seeded } from '../../../life/domain/misc';
import { usePace } from './pace';
import type { SceneWeather } from './weather';

/** What every scene asks of the weather. */
export interface Air {
  /** It gathers and clears, at once only for somebody in a hurry (`pace.ts`). */
  readonly now: SceneWeather;
  /** How much of the sun, the moon and the stars is seen: all of it under a few clouds, nothing under a whole cover. */
  readonly open: number;
  /** How far the lid of clouds has come over the sky; a fair sky's own small clouds go as it comes. */
  readonly closed: number;
  /** Rain or snow falls: butterflies and fireflies stay at home. */
  readonly isWet: boolean;
}

/** Call it while the scene is being set up. */
export function useAir(weather: () => SceneWeather): Air {
  const isHurried = usePace();
  const moving = Tween.of(weather, { duration: () => (isHurried() ? 0 : 1400) });
  const open = $derived(Math.min(1, Math.max(0, 1 - (moving.current.cover - 0.3) * 1.8)));
  const closed = $derived(Math.min(1, Math.max(0, moving.current.cover - 0.35) * 2.9));
  const isWet = $derived(weather().rain + weather().snow > 0);
  return {
    get now() {
      return moving.current;
    },
    get open() {
      return open;
    },
    get closed() {
      return closed;
    },
    get isWet() {
      return isWet;
    }
  };
}

/**
 * A layer of clouds that hangs from the top of a 1440 wide picture, its lower edge at about `y` in bows of every width up
 * to `widest`. It is wider than the picture, because it drifts.
 */
export function lidPath({ seed, y, widest }: { seed: number; y: number; widest: number }): string {
  const random = seeded(seed);
  let path = `M-160 -80V${y}`;
  for (let x = -160; x < 1600; ) {
    const wide = Math.round(widest * (0.3 + random() * 0.7));
    const rise = Math.round((random() - 0.5) * 26);
    // It stays about as low as it began.
    path += `a${Math.round(wide * 0.52)} ${Math.round(14 + wide * 0.14)} 0 0 0 ${wide} ${rise}v${-rise}`;
    x += wide;
  }
  return `${path}V-80Z`;
}
