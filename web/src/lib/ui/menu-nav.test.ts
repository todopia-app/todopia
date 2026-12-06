import { describe, expect, it } from "vitest";
import { nextIndex } from "./menu-nav";

describe("nextIndex", () => {
  const none = [false, false, false];

  it("ArrowDown moves on and wraps to the first row", () => {
    expect(nextIndex(0, "ArrowDown", none)).toBe(1);
    expect(nextIndex(2, "ArrowDown", none)).toBe(0);
  });

  it("ArrowUp moves back and wraps to the last row", () => {
    expect(nextIndex(2, "ArrowUp", none)).toBe(1);
    expect(nextIndex(0, "ArrowUp", none)).toBe(2);
  });

  it("with nothing active, ArrowDown picks the first and ArrowUp the last enabled row", () => {
    expect(nextIndex(-1, "ArrowDown", [true, false, false, true])).toBe(1);
    expect(nextIndex(-1, "ArrowUp", [true, false, false, true])).toBe(2);
  });

  it("skips disabled and header rows (both are marked disabled by the caller)", () => {
    const d = [true, false, true, false, true];
    expect(nextIndex(1, "ArrowDown", d)).toBe(3);
    expect(nextIndex(3, "ArrowDown", d)).toBe(1);
    expect(nextIndex(3, "ArrowUp", d)).toBe(1);
    expect(nextIndex(1, "ArrowUp", d)).toBe(3);
  });

  it("Home and End go to the first and last enabled row", () => {
    const d = [true, false, false, false, true];
    expect(nextIndex(2, "Home", d)).toBe(1);
    expect(nextIndex(2, "End", d)).toBe(3);
  });

  it("stays put when no row is enabled", () => {
    expect(nextIndex(-1, "ArrowDown", [true, true])).toBe(-1);
    expect(nextIndex(1, "End", [true, true])).toBe(1);
    expect(nextIndex(-1, "Home", [])).toBe(-1);
  });
});
