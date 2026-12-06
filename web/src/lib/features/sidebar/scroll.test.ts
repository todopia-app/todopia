import { describe, expect, it } from "vitest";
import { firstNewId, revealTop } from "./scroll";

describe("firstNewId", () => {
  it("is the first row id the previous render did not have", () => {
    expect(firstNewId(["l:i", "t:a", "t:b", "l:w", "t:c"], new Set(["l:i", "t:a", "l:w"]))).toBe("t:b");
  });

  it("is undefined when nothing is new (also after removals)", () => {
    expect(firstNewId(["l:i", "t:a"], new Set(["l:i", "t:a", "t:b"]))).toBeUndefined();
    expect(firstNewId([], new Set())).toBeUndefined();
  });

  it("stays linear on a large list: one set lookup per row, no scan per row", () => {
    // Counted, not timed: a wall-clock bound failed on a loaded machine (232 ms of 200 under make check).
    const ids = Array.from({ length: 100_000 }, (_, i) => `t:${i}`);
    let lookups = 0;
    class Counting extends Set<string> {
      override has(v: string): boolean {
        lookups++;
        return super.has(v);
      }
    }
    expect(firstNewId([...ids, "t:new"], new Counting(ids))).toBe("t:new");
    expect(lookups).toBe(ids.length + 1);
  });
});

describe("revealTop", () => {
  // 32 px rows in a 320 px viewport.
  it("keeps the offset when the row is fully in view", () => {
    expect(revealTop(0, 320, 32, 0)).toBe(0);
    expect(revealTop(100, 320, 32, 5)).toBe(100);
  });

  it("scrolls up just enough to show a row above the view", () => {
    expect(revealTop(1000, 320, 32, 10)).toBe(320);
  });

  it("scrolls down just enough to show a row below the view", () => {
    expect(revealTop(0, 320, 32, 50)).toBe(51 * 32 - 320);
  });

  it("shows a partly hidden row whole", () => {
    expect(revealTop(16, 320, 32, 0)).toBe(0);
    expect(revealTop(0, 320, 32, 9)).toBe(0); // row 9 ends exactly at the bottom
    expect(revealTop(0, 320, 32, 10)).toBe(32);
  });

  it("puts a row taller than the viewport at the top", () => {
    expect(revealTop(0, 20, 32, 3)).toBe(96);
  });
});
