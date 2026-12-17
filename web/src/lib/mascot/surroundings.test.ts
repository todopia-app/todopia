import { describe, expect, it } from "vitest";
import { isSurroundingsSettled, stepSurroundings, SURROUNDINGS_EPS } from "./surroundings";

describe("stepSurroundings", () => {
  it("reveals from 0 to >= 0.95 within 0.32s and snaps to exact 1", () => {
    let s = 0;
    const dt = 1 / 60;
    for (let i = 0; i < 19; i++) {
      s = stepSurroundings(s, false, dt, false);
    }
    expect(s).toBeGreaterThanOrEqual(0.95);

    for (let i = 0; i < 120; i++) {
      s = stepSurroundings(s, false, dt, false);
    }
    expect(s).toBe(1);
  });

  it("hides from 1 to <= 0.05 within 0.22s and snaps to exact 0", () => {
    let s = 1;
    const dt = 1 / 60;
    for (let i = 0; i < 13; i++) {
      s = stepSurroundings(s, true, dt, false);
    }
    expect(s).toBeLessThanOrEqual(0.05);

    for (let i = 0; i < 120; i++) {
      s = stepSurroundings(s, true, dt, false);
    }
    expect(s).toBe(0);
  });

  it("reverses smoothly mid-reveal when switched back to compact", () => {
    const dt = 1 / 60;
    let s = 0;
    for (let i = 0; i < 6; i++) {
      s = stepSurroundings(s, false, dt, false);
    }
    expect(s).toBeGreaterThan(0.2);
    expect(s).toBeLessThan(0.9);

    const reversed = stepSurroundings(s, true, dt, false);
    expect(reversed).toBeLessThan(s);

    s = reversed;
    for (let i = 0; i < 120; i++) {
      s = stepSurroundings(s, true, dt, false);
    }
    expect(s).toBe(0);
  });

  it("snaps immediately under reduced motion", () => {
    expect(stepSurroundings(0, false, 1 / 60, true)).toBe(1);
    expect(stepSurroundings(1, true, 1 / 60, true)).toBe(0);
    expect(stepSurroundings(0.4, false, 0.001, true)).toBe(1);
  });
});

describe("isSurroundingsSettled", () => {
  it("is true only at the exact target for the compact flag", () => {
    expect(isSurroundingsSettled(0, true)).toBe(true);
    expect(isSurroundingsSettled(1, false)).toBe(true);
    expect(isSurroundingsSettled(0.4, true)).toBe(false);
    expect(isSurroundingsSettled(1 - SURROUNDINGS_EPS, false)).toBe(false);
    expect(isSurroundingsSettled(0, false)).toBe(false);
    expect(isSurroundingsSettled(1, true)).toBe(false);
  });
});
