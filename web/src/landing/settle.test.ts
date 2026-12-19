import { describe, expect, it } from "vitest";
import { leftOf, wayTo } from "./settle";

// A demo 700 px high in a window 800 px high stands in its middle from 50 to 750.
describe("wayTo", () => {
  it("goes on in the direction of the scroll to the middle of the window", () => {
    expect(wayTo(1, 400, 1100, 800)).toBe(350);
    expect(wayTo(-1, -300, 400, 800)).toBe(-350);
  });

  it("never pulls back a visitor who is leaving", () => {
    expect(wayTo(-1, 400, 1100, 800)).toBe(0);
    expect(wayTo(1, -100, 600, 800)).toBe(0);
  });

  it("waits until a quarter of the demo is seen, and rests once it is in place", () => {
    expect(wayTo(1, 640, 1340, 800)).toBe(0);
    expect(wayTo(1, 620, 1320, 800)).toBe(570);
    expect(wayTo(1, 50, 750, 800)).toBe(0);
  });

  it("puts the top of a demo taller than the window at the window's top", () => {
    expect(wayTo(1, 300, 1300, 800)).toBe(300);
  });
});

describe("leftOf", () => {
  it("starts with all of the way and ends with none, never past it, at any speed", () => {
    for (const speed of [0, 300, 5000]) {
      expect(leftOf(350, speed, 0)).toBe(350);
      let last = 350;
      for (let t = 0.05; t < 2; t += 0.05) {
        const left = leftOf(350, speed, t);
        expect(left).toBeGreaterThanOrEqual(0);
        expect(left).toBeLessThanOrEqual(last);
        last = left;
      }
      expect(last).toBeLessThan(0.5);
    }
  });
});
