// How the board lies on the water. It planes: it follows the big waves exactly, the long wind waves softly, and presses the
// chop flat under itself (`uBoard` in `sea.ts` draws the water there at `lift`), so it neither rattles nor goes under.
import { Spring } from "./parts";

/** From its middle to where the nose and the tail touch, metres. */
const HALF = 1.1;
/** How fast it gives in to a wind wave, 1/s. */
const GIVE = 4;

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
    /** Of its middle. In a hollow the nose and the tail carry it. */
    height(x: number, s: number, head: number) {
      const [dx, ds] = [Math.sin(head) * HALF, Math.cos(head) * HALF];
      return lift.x + Math.max(wave(x, s), (wave(x + dx, s + ds) + wave(x - dx, s - ds)) / 2);
    },
  };
}
