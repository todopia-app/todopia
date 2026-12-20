import { describe, expect, it } from "vitest";
import { attention, REACH, TOUCH } from "./attention";

describe("attention", () => {
  it("looks toward the pointer, on each axis within -1 and 1", () => {
    const a = attention(120, -60);
    expect(a.x).toBeGreaterThan(0);
    expect(a.y).toBeLessThan(0);
    for (const [dx, dy] of [[200, 200], [-250, 0], [0, 250]] as const) {
      const b = attention(dx, dy);
      expect(Math.max(Math.abs(b.x), Math.abs(b.y))).toBeLessThanOrEqual(1);
    }
  });

  it("only the nearest mind it: beyond the reach a mascot looks straight ahead", () => {
    expect(attention(REACH, 0)).toMatchObject({ x: 0, hovered: false });
    expect(attention(0, REACH * 2).y).toBeCloseTo(0);
    expect(Math.abs(attention(REACH * 0.9, 0).x)).toBeLessThan(Math.abs(attention(REACH * 0.5, 0).x));
  });

  it("the one under the pointer is hovered, its neighbours are not", () => {
    expect(attention(0, 0).hovered).toBe(true);
    expect(attention(TOUCH + 1, 0).hovered).toBe(false);
  });
});
