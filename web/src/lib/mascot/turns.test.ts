import { describe, expect, it } from "vitest";
import { createPace, takeTurns, TURNS, type Waiting } from "./turns";

const w = (drawnAt: number, hovered = false): Waiting => ({ drawnAt, hovered });

describe("takeTurns", () => {
  const slow = TURNS.length - 1;

  it("at full pace every waiting mascot draws, every frame", () => {
    const all = Array.from({ length: 16 }, (_, i) => w(i, i === 4));
    expect(takeTurns(all, 0)).toHaveLength(all.length);
  });

  it("slowed down, the hovered one still draws every frame and takes a turn; the longest waiting go next", () => {
    const hovered = w(9, true);
    const taken = takeTurns([w(7), w(2), w(5), hovered], slow);
    expect(taken[0]).toBe(hovered);
    expect(taken.slice(1).map((x) => x.drawnAt)).toEqual([2, 5, 7].slice(0, TURNS[slow]! - 1));
  });

  it("slowed down, nobody starves", () => {
    const all = Array.from({ length: 7 }, () => w(0));
    for (let frame = 1; frame <= 7; frame++) for (const x of takeTurns(all, slow)) x.drawnAt = frame;
    expect(all.every((x) => x.drawnAt > 0)).toBe(true);
  });
});

describe("createPace", () => {
  const run = (pace: ReturnType<typeof createPace>, gap: number, frames: number) => {
    for (let i = 0; i < frames; i++) pace.frame(gap);
  };

  it("holds at 60 a second, slows as late frames pile up and stops at the slowest", () => {
    const pace = createPace();
    run(pace, 16.7, 500);
    expect(pace.level).toBe(0);
    run(pace, 40, 30);
    expect(pace.level).toBe(1);
    run(pace, 40, 500);
    expect(pace.level).toBe(TURNS.length - 1);
  });

  it("one late frame or a long pause (a hidden tab) changes nothing", () => {
    const pace = createPace();
    for (let i = 0; i < 100; i++) {
      pace.frame(40);
      run(pace, 16.7, 3);
      pace.frame(5000);
    }
    expect(pace.level).toBe(0);
  });

  it("tries the faster pace again after a good while, but not forever", () => {
    const pace = createPace();
    for (let i = 0; i < 2; i++) {
      run(pace, 40, 25);
      expect(pace.level).toBe(1);
      run(pace, 16.7, 400);
      expect(pace.level).toBe(0);
    }
    run(pace, 40, 25);
    run(pace, 16.7, 2000);
    expect(pace.level).toBe(1);
  });
});
