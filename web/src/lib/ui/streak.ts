/** A run of completions: when the last one happened and how far up the pitch ladder it is. */
export interface Streak {
  at: number;
  step: number;
}

/** A completion within this many ms of the previous one continues the streak (exclusive). */
export const STREAK_WINDOW_MS = 3500;

/** The pitch ratios of a streak, a major pentatonic climb to the octave: step 0 is the sound as designed. */
export const STREAK_RATIOS: readonly number[] = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2];

/** The streak after a completion at `now` (a monotonic ms clock): one step up inside the window, capped at the last step, else step 0. */
export function nextStreak(prev: Streak | undefined, now: number): Streak {
  const last = STREAK_RATIOS.length - 1;
  const step = prev && now - prev.at < STREAK_WINDOW_MS ? Math.min(prev.step + 1, last) : 0;
  return { at: now, step };
}
