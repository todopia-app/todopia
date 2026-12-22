import { describe, expect, it } from "vitest";
import { breaking, crest, curtain, FRONT, GAP, PEEL, SPEED, swell } from "./swell";

// The waves in numbers, what the rider meets; the shader draws the same formulas (`SWELL`).

/** Places along wave `k` at time `t`, by the metres to its curl. */
const along = (k: number, t: number) => Array.from({ length: PEEL }, (_, x) => ({ x, ...breaking(x, k, t) }));
const at = (x: number, k: number, t: number, u: number) => swell(x, (k + 0.5) * GAP + crest(x, k) - SPEED * t + u, t);

describe("the waves", () => {
  it("every one has an open part, a thrown lip and white water", () => {
    for (const k of [0, 1, 2, 3]) {
      const all = along(k, 50);
      expect(all.some((p) => p.lip < 0.01 && p.broken < 0.01), `wave ${k} open`).toBe(true);
      expect(all.some((p) => p.lip > 0.9), `wave ${k} lip`).toBe(true);
      expect(all.some((p) => p.broken > 0.9), `wave ${k} broken`).toBe(true);
    }
  });

  it("is highest at its crest and flat before its foot", () => {
    const open = along(2, 50).find((p) => p.lip < 0.01 && p.broken < 0.01)!.x;
    const top = at(open, 2, 50, -1).h;
    expect(top).toBeGreaterThan(6);
    expect(at(open, 2, 50, -FRONT / 2).h).toBeLessThan(top / 2);
    expect(at(open, 2, 50, -FRONT - 5).h).toBeCloseTo(0, 1);
  });

  it("comes in at SPEED", () => {
    const [a, b] = [swell(10, 300, 20), swell(10, 300 - SPEED * 2, 22)];
    expect(b.u).toBeCloseTo(a.u);
    expect(b.k).toBe(a.k);
  });

  it("the lip hangs over the face only where it is thrown, lower the further out", () => {
    const all = along(1, 50);
    const thrown = all.find((p) => p.lip > 0.9 && p.broken < 0.3)!.x;
    const open = all.find((p) => p.lip < 0.01 && p.broken < 0.01)!.x;
    expect(curtain(open, 1, 50, 2)).toBeNull();
    expect(curtain(thrown, 1, 50, -1)).toBeNull();
    expect(curtain(thrown, 1, 50, 1)!).toBeGreaterThan(curtain(thrown, 1, 50, 8)!);
    expect(curtain(thrown, 1, 50, 30)).toBeNull();
  });
});
