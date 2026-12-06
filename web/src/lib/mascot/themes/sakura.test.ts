import { describe, expect, it } from "vitest";
import { resolveMascotTheme } from "./index";
import {
  advanceComboState,
  clampSurfaceBloomPoint,
  computeCursorWindForce,
  evaluateBloomPopScale,
  evaluateBranchBudOpen,
  isInsideFaceSafeZone,
  SAKURA_BLOOM_PALETTE,
  SAKURA_BRANCH_BUD_COUNT,
  SAKURA_COMBO_WINDOW_MS,
  SAKURA_MANKAI_CLICKS,
  SAKURA_PETAL_PALETTE,
  selectPresetBloomSpot,
} from "./sakura-model";

describe("sakura-model", () => {
  it("clamps center and punch-hole clicks cleanly outside the face safe zone", () => {
    const samples: Array<[number, number]> = [
      [0, 0],
      [0.12, -0.1],
      [-0.2, 0.15],
      [0, 0.72],
      [1.2, 0.2],
      [-1.1, -0.95],
      [0.62, -0.58],
    ];
    for (const [x, y] of samples) {
      const pt = clampSurfaceBloomPoint(x, y);
      expect(isInsideFaceSafeZone(pt.x, pt.yLocal)).toBe(false);
      expect(pt.z).toBeGreaterThan(0.06);
    }
  });

  it("places preset keyboard bloom spots around the frame outside the face zone", () => {
    for (let i = 0; i < 16; i++) {
      const pt = selectPresetBloomSpot(i);
      expect(isInsideFaceSafeZone(pt.x, pt.yLocal)).toBe(false);
      expect(pt.z).toBeGreaterThan(0.06);
    }
  });

  it("unfurls branch buds progressively from bud 1 to full bloom and opens all during Fubuki", () => {
    expect(SAKURA_BRANCH_BUD_COUNT).toBe(5);
    expect(evaluateBranchBudOpen(0, 0, false)).toBe(1);
    expect(evaluateBranchBudOpen(1, 0, false)).toBeLessThan(0.2);
    expect(evaluateBranchBudOpen(1, 1, false)).toBe(1);
    expect(evaluateBranchBudOpen(3, 2, false)).toBeLessThan(0.2);
    expect(evaluateBranchBudOpen(3, 3, false)).toBe(1);
    expect(evaluateBranchBudOpen(4, 0, true)).toBe(1);
  });

  it("produces an elastic pop-open overshoot curve for newly bloomed sakura flowers", () => {
    expect(evaluateBloomPopScale(0)).toBe(0);
    const peak = Math.max(
      evaluateBloomPopScale(0.14),
      evaluateBloomPopScale(0.2),
      evaluateBloomPopScale(0.25),
      evaluateBloomPopScale(0.3),
    );
    expect(peak).toBeGreaterThan(1.04);
    expect(evaluateBloomPopScale(0.6)).toBe(1);
  });

  it("advances Mankai combo within window, triggers Fubuki on 5th click, and resets after timeout", () => {
    let level = 0;
    const t = 1000;
    for (let i = 1; i < SAKURA_MANKAI_CLICKS; i++) {
      const res = advanceComboState(level, t + i * 400, i === 1 ? 0 : t + (i - 1) * 400);
      expect(res.level).toBe(i);
      expect(res.triggeredFubuki).toBe(false);
      level = res.level;
    }
    const mankai = advanceComboState(level, t + 2000, t + 1600);
    expect(mankai.level).toBe(SAKURA_MANKAI_CLICKS);
    expect(mankai.triggeredFubuki).toBe(true);

    const expired = advanceComboState(3, t + 2000 + SAKURA_COMBO_WINDOW_MS + 100, t + 2000);
    expect(expired.level).toBe(1);
    expect(expired.triggeredFubuki).toBe(false);
  });

  it("computes bounded aerodynamic wind forces that decay smoothly with distance", () => {
    const near = computeCursorWindForce(0.1, 0.05, 0, 0, 4.0, 0.5, 0.75);
    const far = computeCursorWindForce(2.2, 2.0, 0, 0, 4.0, 0.5, 0.75);
    const still = computeCursorWindForce(0.05, 0.05, 0, 0, 0.01, 0.01, 0.75);

    expect(near.fx).toBeGreaterThan(2.0);
    expect(Math.abs(far.fx)).toBeLessThan(0.01);
    expect(still).toEqual({ fx: 0, fy: 0, fz: 0, torque: 0 });
  });

  it("exposes rich sakura palettes and resolves blossom theme in registry", async () => {
    expect(SAKURA_PETAL_PALETTE.length).toBeGreaterThanOrEqual(4);
    expect(SAKURA_BLOOM_PALETTE.length).toBeGreaterThanOrEqual(4);
    const light = await resolveMascotTheme("blossom", false);
    const dark = await resolveMascotTheme("blossom", true);
    expect(light.spec.id).toBe("blossom");
    expect(dark.spec.id).toBe("blossom");
    expect(light.spec.useSereneHappy).toBe(true);
    expect(typeof light.createPlugin).toBe("function");
  });
});
