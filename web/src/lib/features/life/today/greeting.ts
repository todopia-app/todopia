import type { State } from '../../../life/domain/types';
import { partOfDay } from '../art/lake/sky';

/** Which greeting fits: `t.hero.greetings[greetingAt(time, state)]`. Whoever has just begun a planner late in the evening is welcomed, not sent to bed; every day that ends leaves its share in `heat`. */
export function greetingAt(time: number, { heat }: Pick<State, 'heat'>): ReturnType<typeof partOfDay> {
  const part = partOfDay(time);
  const isFirstDay = Object.keys(heat).length === 0;
  return part === 'night' && isFirstDay ? 'evening' : part;
}
