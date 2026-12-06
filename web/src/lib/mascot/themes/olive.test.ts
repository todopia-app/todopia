import { describe, expect, it } from "vitest";
import { PAD_P, PAD_Q, PAD_RX, PAD_RY, PAD_RZ, superellipsoidZ } from "../math";
import { resolveMascotTheme } from "./index";
import {
  advanceHarvestCharge,
  clampInsideSuperellipsoidXZ,
  clampSegmentInsideSuperellipsoid,
  clampSurfaceBeadPoint,
  computeSlidingBeadStep,
  evaluateBellyOlivePose,
  evaluateCruetPour,
  evaluateHarvestClimax,
  evaluateLeafSway,
  evaluateOilFillLevel,
  evaluateOrbMagnetForce,
  evaluateOverflowRivulet,
  evaluateRegrow,
  evaluateSuperellipsoidField,
  isInsideFaceSafeZone,
  nextOilColor,
  OLIVE_BASE_FILL,
  OLIVE_FRUIT_SPECS,
  OLIVE_HARVEST_DURATION_S,
  OLIVE_HARVEST_THRESHOLD,
  OLIVE_OIL_PALETTE,
  OLIVE_ORB_SLOTS,
  OLIVE_OVERFLOW_RIVULET_COUNT,
  OLIVE_OVERFLOW_TRACKS,
  OLIVE_POUR_DURATION_S,
  selectPresetBeadSpot,
} from "./olive-model";

describe("olive-model", () => {
  it("clamps surface oil beads cleanly outside the face safe zone and punch-hole band", () => {
    const samples: Array<[number, number]> = [
      [0, 0],
      [0.14, -0.08],
      [-0.22, 0.16],
      [0, 0.72],
      [1.25, 0.18],
      [-1.15, -0.95],
      [0.64, -0.58],
    ];
    for (const [x, y] of samples) {
      const pt = clampSurfaceBeadPoint(x, y);
      expect(isInsideFaceSafeZone(pt.x, pt.yLocal)).toBe(false);
      expect(pt.z).toBeGreaterThan(0.06);
    }
  });

  it("places preset keyboard oil bead spots around the crystal frame outside the face zone", () => {
    for (let i = 0; i < 16; i++) {
      const pt = selectPresetBeadSpot(i);
      expect(isInsideFaceSafeZone(pt.x, pt.yLocal)).toBe(false);
      expect(pt.z).toBeGreaterThan(0.06);
    }
  });

  it("maps harvest charge monotonically from low base fill to 100% and triggers overflow at threshold", () => {
    expect(evaluateOilFillLevel(0)).toBeCloseTo(OLIVE_BASE_FILL, 4);
    expect(evaluateOilFillLevel(OLIVE_HARVEST_THRESHOLD)).toBeCloseTo(1, 4);
    expect(evaluateOilFillLevel(2)).toBeGreaterThan(evaluateOilFillLevel(1));

    let charge = 0;
    for (let i = 1; i < OLIVE_HARVEST_THRESHOLD; i++) {
      const step = advanceHarvestCharge(charge, 1);
      expect(step.triggeredHarvest).toBe(false);
      expect(step.nextCharge).toBe(i);
      charge = step.nextCharge;
    }
    const overflow = advanceHarvestCharge(charge, 1);
    expect(overflow.triggeredHarvest).toBe(true);
    expect(overflow.nextCharge).toBe(0);
    expect(overflow.normalized).toBe(1);
  });

  it("evaluates the Tuscan cruet mouth-pour curve cleanly across tilt, flow, mouthOpen, and detach", () => {
    expect(evaluateCruetPour(-0.1).active).toBe(false);
    expect(evaluateCruetPour(OLIVE_POUR_DURATION_S + 0.1).active).toBe(false);

    const early = evaluateCruetPour(OLIVE_POUR_DURATION_S * 0.1);
    const mid = evaluateCruetPour(OLIVE_POUR_DURATION_S * 0.45);
    const late = evaluateCruetPour(OLIVE_POUR_DURATION_S * 0.92);

    expect(early.active).toBe(true);
    expect(early.headT).toBeLessThan(1);
    expect(early.tailT).toBe(0);
    expect(early.mouthOpen).toBeGreaterThan(0.5);

    expect(mid.cruetTilt).toBe(1);
    expect(mid.headT).toBe(1);
    expect(mid.tailT).toBe(0);
    expect(mid.mouthOpen).toBe(1);
    expect(mid.splashWeight).toBeGreaterThan(0.5);

    expect(late.tailT).toBeGreaterThan(0.75);
    expect(late.cruetTilt).toBeLessThan(0.6);
    expect(late.mouthOpen).toBeLessThan(0.6);
  });

  it("runs the 3-phase Natural Golden Oil Overflow climax across brim, overflow, and drain", () => {
    const brim = evaluateHarvestClimax(OLIVE_HARVEST_DURATION_S * 0.08);
    const overflow = evaluateHarvestClimax(OLIVE_HARVEST_DURATION_S * 0.45);
    const drain = evaluateHarvestClimax(OLIVE_HARVEST_DURATION_S * 0.88);
    const ended = evaluateHarvestClimax(OLIVE_HARVEST_DURATION_S + 0.05);

    expect(brim.phase).toBe("brim");
    expect(brim.fillOverride).toBeGreaterThan(0.95);

    expect(overflow.phase).toBe("overflow");
    expect(overflow.flowProgress).toBeGreaterThan(0.25);
    expect(overflow.fillOverride).toBeLessThan(1);

    expect(drain.phase).toBe("drain");
    expect(drain.fillOverride).toBeLessThan(0.4);
    expect(drain.fillOverride).toBeGreaterThan(OLIVE_BASE_FILL);

    expect(ended.active).toBe(false);
    expect(ended.fillOverride).toBe(OLIVE_BASE_FILL);
  });

  it("flows overflow oil rivulets naturally from the top rim down to the bottom edge", () => {
    expect(OLIVE_OVERFLOW_TRACKS.length).toBe(OLIVE_OVERFLOW_RIVULET_COUNT);
    const start = evaluateOverflowRivulet(0.0, 0.05, 1.0);
    const mid = evaluateOverflowRivulet(0.38, 0.05, 1.0);
    const bottom = evaluateOverflowRivulet(0.74, 0.05, 1.0);
    const done = evaluateOverflowRivulet(1.25, 0.05, 1.0);

    expect(start.visible).toBe(false);
    expect(mid.visible).toBe(true);
    expect(mid.headY).toBeLessThan(mid.tailY);
    expect(bottom.visible).toBe(true);
    expect(bottom.atBottomRim).toBe(true);
    expect(done.visible).toBe(false);
  });

  it("keeps swallowed belly olives strictly inside the front crystal glass surface across upright and upside-down gravity", () => {
    const oilRx = PAD_RX * 0.86;
    const oilRy = PAD_RY * 0.86;
    const oilRz = PAD_RZ * 0.67;
    const oliveHalfZ = 0.057;
    const low = evaluateBellyOlivePose(-0.36, 0.05, 0.5, 1.0, 0.25, 0, 0, oilRx, oilRy, oilRz, 0, 1, 0);
    const high = evaluateBellyOlivePose(-0.36, 0.05, 0.5, 1.0, 0.85, 0, 0, oilRx, oilRy, oilRz, 0, 1, 0);
    const upsideDown = evaluateBellyOlivePose(-0.36, 0.05, 0.5, 1.0, 0.25, 0, 0, oilRx, oilRy, oilRz, 0, -1, 0);

    expect(high.yLocal).toBeGreaterThan(low.yLocal + 0.45);
    // When inverted (local up = -Y), low fill pools near local +Y (the mascot's top/rings, now at bottom!)
    expect(upsideDown.yLocal).toBeGreaterThan(0.2);
    for (const pose of [low, high, upsideDown]) {
      const glassZ = superellipsoidZ(pose.x, pose.yLocal);
      expect(pose.z + oliveHalfZ).toBeLessThan(glassZ - 0.02);
    }
  });

  it("clamps arbitrary 3D gravity-leveled liquid plane points strictly inside the superellipsoid", () => {
    const rx = 0.808;
    const ry = 0.782;
    const rz = 0.268;
    // Test upside-down plane & diagonal 45-degree plane
    const cases: Array<[number, number, number, number, number, number]> = [
      [0, 0.5, 0, 0.95, 0.5, 0.2],
      [0.3, -0.3, 0, 0.85, -0.85, 0.25],
      [-0.4, 0.2, 0.05, -0.9, 0.7, 0.3],
    ];
    for (const [cx, cy, cz, qx, qy, qz] of cases) {
      const s = clampSegmentInsideSuperellipsoid(cx, cy, cz, qx, qy, qz, rx, ry, rz);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1);
      const px = cx + (qx - cx) * s;
      const py = cy + (qy - cy) * s;
      const pz = cz + (qz - cz) * s;
      expect(evaluateSuperellipsoidField(px, py, pz, rx, ry, rz)).toBeLessThanOrEqual(1.01);
    }
  });

  it("places the 5 floating oil drops widely out along the outer edges of the interactive hero container", () => {
    expect(OLIVE_ORB_SLOTS.length).toBe(5);
    for (const slot of OLIVE_ORB_SLOTS) {
      expect(Math.abs(slot[0])).toBeGreaterThan(2.5);
    }
  });

  it("produces gentle, bounded, phase-continuous olive leaf sway", () => {
    const s1 = evaluateLeafSway(10.0, 0.9, 0);
    const s2 = evaluateLeafSway(10.016, 0.9, 0);
    expect(Math.abs(s1.rz)).toBeLessThan(0.06);
    expect(Math.abs(s2.rz - s1.rz)).toBeLessThan(0.004);
  });

  it("regrows plucked olives and popped orbs with an elastic overshoot after cooldown", () => {
    expect(evaluateRegrow(0.5, 2.0, 0.5)).toEqual({ ready: false, scale: 0 });
    const peak = Math.max(
      evaluateRegrow(2.15, 2.0, 0.5).scale,
      evaluateRegrow(2.25, 2.0, 0.5).scale,
      evaluateRegrow(2.35, 2.0, 0.5).scale,
    );
    expect(peak).toBeGreaterThan(1.02);
    expect(evaluateRegrow(2.6, 2.0, 0.5)).toEqual({ ready: true, scale: 1 });
  });

  it("applies viscous magnetic attraction to nearby floating orbs and decays cleanly with distance", () => {
    const near = evaluateOrbMagnetForce(0, 0, 0.2, 0.1, 2.5, 0.4, 0.95);
    const far = evaluateOrbMagnetForce(0, 0, 2.8, 2.4, 2.5, 0.4, 0.95);

    expect(near.proximity).toBeGreaterThan(0.8);
    expect(near.fx).toBeGreaterThan(1.5);
    expect(far.proximity).toBe(0);
    expect(far.fx).toBe(0);
  });

  it("slides surface oil beads smoothly downward until reaching the bottom rim", () => {
    let y = 0.2;
    let vy = 0;
    let reached = false;
    for (let i = 0; i < 400; i++) {
      const step = computeSlidingBeadStep(y, vy, 0.03);
      expect(step.yLocal).toBeLessThanOrEqual(y);
      y = step.yLocal;
      vy = step.vy;
      if (step.reachedBottom) {
        reached = true;
        break;
      }
    }
    expect(reached).toBe(true);
  });

  it("keeps clamped internal oil vertices strictly inside the inner superellipsoid at every fill level", () => {
    const rx = 0.808;
    const ry = 0.782;
    const rz = 0.268;
    const testCases: Array<[number, number, number]> = [
      [0.8, -0.68, 0.05],
      [0.65, -0.55, 0.22],
      [0.5, 0.72, 0.2],
      [0.8, 0.0, 0.0],
    ];
    for (const [x, y, z] of testCases) {
      const s = clampInsideSuperellipsoidXZ(x, y, z, rx, ry, rz);
      expect(s).toBeGreaterThan(0);
      expect(s).toBeLessThanOrEqual(1);
      const rXY = Math.pow(
        Math.pow(Math.abs(s * x) / rx, PAD_P) + Math.pow(Math.abs(y) / ry, PAD_P),
        1 / PAD_P,
      );
      const f = Math.pow(rXY, PAD_Q) + Math.pow(Math.abs(s * z) / rz, PAD_Q);
      expect(f).toBeLessThanOrEqual(1.005);
    }
  });

  it("exposes Mediterranean olive palettes, 3 cultivars, and resolves olive theme in registry", async () => {
    expect(OLIVE_FRUIT_SPECS.length).toBe(3);
    expect(OLIVE_OIL_PALETTE.length).toBeGreaterThanOrEqual(5);
    expect(OLIVE_OIL_PALETTE).toContain(nextOilColor(-3));

    const light = await resolveMascotTheme("olive", false);
    const dark = await resolveMascotTheme("olive", true);
    expect(light.spec.id).toBe("olive");
    expect(dark.spec.id).toBe("olive");
    expect(light.spec.useSereneHappy).toBe(true);
    expect(light.spec.customCoreGlow).toBe(true);
    expect(typeof light.createPlugin).toBe("function");
  });
});
