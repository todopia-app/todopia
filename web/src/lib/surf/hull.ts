// How the board lies on the water. It planes: it follows the big waves exactly, the long wind waves softly, and presses the
// chop flat under itself (`uBoard` in `sea.ts` draws the water there at `lift`), so it neither rattles nor goes under.
import { Spring } from "./parts";

/** From its middle to where the nose and the tail touch, metres. */
const HALF = 1.1;
/** How fast it gives in to a wind wave, 1/s. */
const GIVE = 4;

/** Its weight, m/s². */
export const G = 12.5;
/** What it keeps of its speed up after a crest, m/s, and how fast the rest goes, 1/s: at once would stop it in the air. */
const [KEEP, EASE] = [6, 5];
/** The least it is thrown up by a crest. */
export const POP = 4;
/** Seconds ahead at which it must be clear of the water to leave it. */
export const AHEAD = 0.12;

/**
 * Whether a crest throws it: the water falls away faster than it can follow. Held to the water it would be bent down over
 * the crest with thirty times its weight. `vy` its speed up, `rise` the water's under it, `gap` metres over the water after
 * `AHEAD` seconds if it goes on as it is.
 */
export const leaves = (vy: number, rise: number, gap: number) => vy > 1 && vy - rise > 1 && gap > 0;
/** Its speed up after `dt` in the air. `more`: thrown harder. */
export const soar = (vy: number, dt: number, more = 0) => vy - (G + Math.max(0, vy - KEEP - more) * EASE) * dt;

/** `wave`: the height of the big waves at (x, s); `ripple`: of the long wind waves on them. */
export function makeHull(wave: (x: number, s: number) => number, ripple: (x: number, s: number) => number) {
  const lift = new Spring(0, GIVE * GIVE, GIVE * 2);
  return {
    /** The height of the wind waves as it takes them, and how fast it changes (`v`). */
    lift,
    start(x: number, s: number) {
      lift.x = ripple(x, s);
      lift.v = 0;
    },
    step(x: number, s: number, dt: number) {
      lift.to(ripple(x, s), dt);
    },
    /** Comes down at `hard` m/s: it sinks in a little with the water under it, and comes up. */
    land(hard: number) {
      lift.v -= Math.min(hard, 22) * 0.17;
    },
    /** Of its middle. In a hollow the nose and the tail carry it. */
    height(x: number, s: number, head: number) {
      const [dx, ds] = [Math.sin(head) * HALF, Math.cos(head) * HALF];
      return lift.x + Math.max(wave(x, s), (wave(x + dx, s + ds) + wave(x - dx, s - ds)) / 2);
    },
  };
}
