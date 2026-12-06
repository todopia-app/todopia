import { describe, expect, it } from "vitest";
import { STREAK_RATIOS, STREAK_WINDOW_MS, nextStreak, type Streak } from "./streak";

describe("nextStreak", () => {
  it("starts at step 0 without a previous completion", () => {
    expect(nextStreak(undefined, 1000)).toEqual({ at: 1000, step: 0 });
  });

  it("steps up inside the window", () => {
    expect(nextStreak({ at: 0, step: 0 }, STREAK_WINDOW_MS - 1).step).toBe(1);
  });

  it("restarts when the window has passed (exclusive at 3500 ms)", () => {
    expect(nextStreak({ at: 0, step: 2 }, STREAK_WINDOW_MS).step).toBe(0);
  });

  it("caps at the last step", () => {
    expect(nextStreak({ at: 0, step: STREAK_RATIOS.length - 1 }, 100).step).toBe(5);
  });

  it("climbs one step per second over six completions", () => {
    let streak: Streak | undefined;
    const steps: number[] = [];
    for (let i = 0; i < 6; i++) {
      streak = nextStreak(streak, i * 1000);
      steps.push(streak.step);
    }
    expect(steps).toEqual([0, 1, 2, 3, 4, 5]);
  });
});
