export const SURROUNDINGS_EPS = 0.002;

const REVEAL_RATE = 10;
const HIDE_RATE = 16;

/** Steps the exterior surroundings blend weight (`0` = compact, `1` = full) toward its target. */
export function stepSurroundings(current: number, compact: boolean, dt: number, reducedMotion: boolean): number {
  const target = compact ? 0 : 1;
  if (reducedMotion) return target;
  if (current === target) return target;
  const rate = compact ? HIDE_RATE : REVEAL_RATE;
  const next = current + (target - current) * (1 - Math.exp(-rate * dt));
  return Math.abs(target - next) < SURROUNDINGS_EPS ? target : next;
}

/** True once the exterior surroundings weight has settled at its target (`0` or `1`). */
export function isSurroundingsSettled(current: number, compact: boolean): boolean {
  return current === (compact ? 0 : 1);
}
