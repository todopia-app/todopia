import { describe, expect, it } from "vitest";
import { AHEAD, G, leaves, makeHull, POP, soar } from "./hull";
import { computeRipples, heightOf } from "./ripples";
import { breaking, GAP, SPEED, swell } from "./swell";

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

describe("over a crest", () => {
  /** Straight out over the nearest crest: how fast it was taken down while still on the water, and the seconds it flew. */
  function cross(x: number, t0: number, speed: number, head: number) {
    let t = t0;
    const wave = (px: number, ps: number) => swell(px, ps, t).h;
    const hull = makeHull(wave, () => 0);
    const [vx, vs] = [Math.sin(head) * speed, Math.cos(head) * speed];
    let s = (Math.floor((SPEED * t) / GAP) + 0.5) * GAP - SPEED * t - 60;
    let [y, vy, flew, down] = [hull.height(x, s, head), 0, 0, 0];
    let [air, broke] = [false, false];
    const dt = 1 / 160;
    for (let i = 0; i < 160 * 12; i++) {
      x += vx * dt;
      s += vs * dt;
      t += dt;
      const { u, k } = swell(x, s, t);
      if (Math.abs(u) < 25 && (breaking(x, k, t).lip > 0.05 || breaking(x, k, t).broken > 0.05)) broke = true;
      const h = hull.height(x, s, head);
      if (air) {
        flew += dt;
        vy = soar(vy, dt);
        y += vy * dt;
        if (y <= h && !(vy > 0 && flew < 0.2)) break;
        y = Math.max(y, h);
        continue;
      }
      const rise = (h - y) / dt;
      const gap = y + Math.max(vy, POP) * AHEAD - 0.5 * G * AHEAD * AHEAD - swell(x + vx * AHEAD, s + vs * AHEAD, t + AHEAD).h;
      if (leaves(vy, rise, gap)) {
        air = true;
        vy = Math.max(vy, POP);
        continue;
      }
      down = Math.max(down, -rise);
      vy += (rise - vy) * (1 - Math.exp(-dt * 30));
      y = h;
    }
    return { flew, down, broke };
  }

  it("it always flies a little, slow or fast, straight or across, and is never pulled down over the top", () => {
    let open = 0;
    for (const x of [0, 40, 90, 130, 180, 230]) for (const speed of [6, 9, 14, 20, 26]) for (const head of [-1.1, -0.5, 0, 0.5, 1.1]) {
      const { flew, down, broke } = cross(x, 50 + x, speed, head);
      if (broke) continue;
      open++;
      const which = `x ${x}, ${speed} m/s, heading ${head}`;
      expect(flew, which).toBeGreaterThan(0.6);
      expect(flew, which).toBeLessThan(3.5);
      expect(down, which).toBeLessThan(2);
    }
    expect(open).toBeGreaterThan(15);
  });

  it("loses the speed of the climb softly: never a stop in the air", () => {
    let vy = 28;
    for (let t = 0; t < 1; t += 0.006) {
      const next = soar(vy, 0.006);
      expect(vy - next).toBeLessThan(0.8);
      vy = next;
    }
    expect(vy).toBeLessThan(0);
  });
});
