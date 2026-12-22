import { describe, expect, it } from "vitest";
import { judge, leans, levelled, noiseOf, verdict } from "./verdict.mjs";

describe("verdict", () => {
  it("names a change above both the noise and 10 %, by the medians", () => {
    expect(verdict([20, 21, 20, 20], [23, 24, 23, 23], 0.03)).toEqual({ word: "slower", percent: 15 });
    expect(verdict([20, 21, 20, 20], [10, 10, 90, 10], 0.03)).toEqual({ word: "faster", percent: -50 });
  });

  it("says same under the 10 % floor, and under the noise", () => {
    expect(verdict([20, 21, 20, 20], [21, 22, 21, 21], 0.03).word).toBe("same");
    expect(verdict([20, 21, 20, 20], [23, 24, 23, 23], 0.18).word).toBe("same");
  });

  it("gives no verdict on nothing", () => {
    expect(() => verdict([20], [], 0.03)).toThrow(/no samples/);
    expect(() => verdict([], [20], 0.03)).toThrow(/no samples/);
    expect(() => verdict([0, 0], [20], 0.03)).toThrow(/no time/);
  });
});

describe("noiseOf", () => {
  it("is at least how far the two bases lie apart, whichever is the slower", () => {
    expect(noiseOf({ base: [20, 20, 20], again: [22, 22, 22], change: [20, 20, 20] })).toBeCloseTo(0.1, 5);
    expect(noiseOf({ base: [22, 22, 22], again: [20, 20, 20], change: [20, 20, 20] })).toBeCloseTo(0.1, 5);
  });

  it("counts the spread when the two bases agree by luck", () => {
    const wild = [10, 16, 20, 24, 30];
    expect(noiseOf({ base: wild, again: wild, change: wild })).toBeGreaterThan(0.2);
  });

  it("does not take the change itself for noise", () => {
    expect(noiseOf({ base: [20, 20, 20], again: [20, 20, 20], change: [40, 40, 40] })).toBe(0);
  });
});

describe("levelled", () => {
  it("takes the machine's pace out of each round and leaves the difference between the builds", () => {
    // The second round runs at half the speed; the change costs a fifth more in both.
    const rounds = [
      { base: [10, 10], again: [10, 10], change: [12, 12] },
      { base: [20, 20], again: [20, 20], change: [24, 24] },
    ];
    const { base, again, change } = levelled(rounds);
    expect(new Set(base).size).toBe(1);
    expect(verdict([...base, ...again], change, noiseOf({ base, again, change }))).toEqual({ word: "slower", percent: 20 });
    expect(base).toHaveLength(4);
  });

  it("keeps one round as it is", () => {
    expect(levelled([{ base: [10], again: [11], change: [12] }])).toEqual({ base: [10], again: [11], change: [12] });
  });
});

describe("judge", () => {
  const round = (change: number) => ({ base: [20, 20], again: [20, 20], change: [change, change] });

  it("reports a difference of both sets of rounds together", () => {
    expect(judge([round(24), round(24)], [round(26), round(26)])).toEqual({ base: 20, change: 25, noise: 0, word: "slower", percent: 25 });
  });

  it("asks for a second set as soon as the first leans one way, and reports nothing before it", () => {
    expect(leans([round(21.4), round(21.4)])).toBe(true);
    expect(leans([round(18.6), round(18.6)])).toBe(true);
    expect(leans([round(20.8), round(20.8)])).toBe(false);
    expect(judge([round(24), round(24)]).word).toBe("same");
    expect(judge([round(20.8), round(20.8)])).toMatchObject({ word: "same", percent: 4 });
  });

  it("finds a change that the first set alone was too noisy to name", () => {
    const noisy = { base: [16, 24], again: [17, 23], change: [18, 28] };
    expect(judge([noisy], [round(24), round(24), round(24)]).word).toBe("slower");
  });

  it("takes one that does not come again for chance", () => {
    expect(judge([round(30), round(30)], [round(20), round(20)]).word).toBe("same");
    expect(judge([round(30), round(30)], [round(16), round(16)]).word).toBe("same");
  });
});
