import { describe, expect, it } from "vitest";
import { makeHull } from "./hull";
import { computeRipples, heightOf } from "./ripples";
import { swell } from "./swell";

const { heights } = computeRipples();
const HZ = 120;

/** Straight over the wind waves at the speed of a ride, no big wave: its height and the water's own, each step. */
function glide(seconds: number) {
  let [t, s] = [40, 0];
  const long = (x: number, at: number) => heightOf(heights, 0, x, at, t);
  const hull = makeHull(() => 0, long);
  hull.start(0, s);
  return Array.from({ length: seconds * HZ }, () => {
    t += 1 / HZ;
    s += 25 / HZ;
    hull.step(0, s, 1 / HZ);
    return { board: hull.height(0, s, 0), water: long(0, s) + heightOf(heights, 1, 0, s, t) };
  });
}
/** The root mean square of how fast its speed up and down changes. */
const jolt = (y: number[]) => {
  const a = y.slice(2).map((v, i) => (v - 2 * y[i + 1]! + y[i]!) * HZ * HZ);
  return Math.sqrt(a.reduce((sum, v) => sum + v * v, 0) / a.length);
};
const span = (y: number[]) => Math.max(...y) - Math.min(...y);

describe("the board on the water", () => {
  it("glides over the chop instead of copying it", () => {
    const run = glide(30);
    const [board, water] = [run.map((r) => r.board), run.map((r) => r.water)];
    // Under half of its own weight; the water's own ups and downs would throw it.
    expect(jolt(board)).toBeLessThan(5);
    expect(jolt(water)).toBeGreaterThan(50);
    // It still rides the sea, not a table.
    expect(span(board)).toBeGreaterThan(0.2);
    expect(span(board)).toBeLessThan(span(water) * 0.7);
  });

  it("follows a big wave without a delay, and is carried by its ends in a hollow", () => {
    const hull = makeHull((x, s) => swell(x, s, 50).h, () => 0);
    for (let s = 0; s < 250; s += 0.7) for (const head of [0, 1.2]) expect(hull.height(30, s, head)).toBeGreaterThanOrEqual(swell(30, s, 50).h);
    const hollow = makeHull((_, s) => s * s, () => 0);
    expect(hollow.height(0, 0, 0)).toBeGreaterThan(0.5);
    expect(hollow.height(0, 0, Math.PI / 2)).toBeCloseTo(0);
  });
});
