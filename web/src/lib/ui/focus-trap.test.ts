import { describe, expect, it } from "vitest";
import { trapTarget } from "./focus-trap";

describe("trapTarget", () => {
  it("Tab on the last element wraps to the first", () => {
    expect(trapTarget(3, 2, false)).toBe(0);
  });

  it("Shift+Tab on the first element wraps to the last", () => {
    expect(trapTarget(3, 0, true)).toBe(2);
  });

  it("moves one step inside the range", () => {
    expect(trapTarget(3, 0, false)).toBe(1);
    expect(trapTarget(3, 2, true)).toBe(1);
  });

  it("pulls focus that is outside the dialog in (active -1)", () => {
    expect(trapTarget(3, -1, false)).toBe(0);
    expect(trapTarget(3, -1, true)).toBe(2);
  });

  it("returns -1 when nothing is focusable (the caller focuses the dialog itself)", () => {
    expect(trapTarget(0, -1, false)).toBe(-1);
    expect(trapTarget(0, -1, true)).toBe(-1);
  });
});
