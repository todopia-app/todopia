import { describe, expect, it } from "vitest";
import { PAD_Y } from "../math";
import {
  classifyHalloweenHit,
  evaluateSelfZapReaction,
  evaluateVoltageStep,
  evaluateXRayFlash,
  GHOST_HOME_SPOTS,
  HALLOWEEN_ARC_PALETTE,
  HALLOWEEN_GHOST_BURN_TIME_S,
  HALLOWEEN_MAX_GHOSTS,
  HALLOWEEN_OVERCHARGE_VOLTAGE,
  HALLOWEEN_SELF_ZAP_DURATION_S,
  HALLOWEEN_XRAY_DURATION_S,
  nextHalloweenColor,
  pointToSegmentDistance2D,
  sampleLightningPath,
  stepGhostBurn,
  stepGhostSteering,
} from "./halloween-model";
import { resolveMascotTheme } from "./index";

describe("halloween-model", () => {
  it("classifies bolt, stitch, face, and body hit zones accurately", () => {
    expect(classifyHalloweenHit(-0.92, PAD_Y - 0.3)).toBe("bolt_left");
    expect(classifyHalloweenHit(0.94, PAD_Y - 0.28)).toBe("bolt_right");
    expect(classifyHalloweenHit(0.42, PAD_Y + 0.3)).toBe("stitches");
    expect(classifyHalloweenHit(0.0, PAD_Y - 0.05)).toBe("face");
    expect(classifyHalloweenHit(-0.62, PAD_Y - 0.6)).toBe("body");
    expect(classifyHalloweenHit(0.65, PAD_Y - 0.55)).toBe("body");
  });

  it("cycles deterministically through Halloween's electric palette", () => {
    expect(HALLOWEEN_ARC_PALETTE.length).toBeGreaterThanOrEqual(4);
    expect(nextHalloweenColor(0)).toBe(HALLOWEEN_ARC_PALETTE[0]);
    expect(nextHalloweenColor(HALLOWEEN_ARC_PALETTE.length)).toBe(HALLOWEEN_ARC_PALETTE[0]);
    expect(nextHalloweenColor(-1)).toBe(HALLOWEEN_ARC_PALETTE[HALLOWEEN_ARC_PALETTE.length - 1]);
  });

  it("awards double voltage for bolts and burned ghosts and triggers Overcharge at threshold", () => {
    const bodyStep = evaluateVoltageStep(0, "body");
    expect(bodyStep.chargeDelta).toBe(1);
    expect(bodyStep.nextVoltage).toBe(1);
    expect(bodyStep.triggeredOvercharge).toBe(false);

    const boltStep = evaluateVoltageStep(1, "bolt_left");
    expect(boltStep.chargeDelta).toBe(2);
    expect(boltStep.nextVoltage).toBe(3);

    const burnStep = evaluateVoltageStep(3, "ghost_burn");
    expect(burnStep.chargeDelta).toBe(2);
    expect(burnStep.nextVoltage).toBe(5);

    const climax = evaluateVoltageStep(HALLOWEEN_OVERCHARGE_VOLTAGE - 1, "ghost_burn");
    expect(climax.triggeredOvercharge).toBe(true);
    expect(climax.nextVoltage).toBe(0);
  });

  it("generates jagged 3D lightning paths pinned exactly to start and end points", () => {
    const start = { x: -1.1, y: -0.4, z: 0 };
    const end = { x: 1.1, y: -0.4, z: 0 };
    const pts = sampleLightningPath(start, end, 10, 42, 0.2, 0.7);

    expect(pts).toHaveLength(11);
    expect(pts[0]).toEqual(start);
    expect(pts[pts.length - 1]).toEqual(end);
    expect(pts[5]!.y).toBeGreaterThan(start.y + 0.3);

    const pts2 = sampleLightningPath(start, end, 10, 99, 0.2, 0.7);
    const diff = pts.reduce((acc, p, i) => acc + Math.abs(p.x - pts2[i]!.x) + Math.abs(p.y - pts2[i]!.y), 0);
    expect(diff).toBeGreaterThan(0.15);
  });

  it("samples cartoon X-ray skull flash and settles cleanly to inactive", () => {
    const start = evaluateXRayFlash(0.03, HALLOWEEN_XRAY_DURATION_S);
    const mid = evaluateXRayFlash(HALLOWEEN_XRAY_DURATION_S * 0.5, HALLOWEEN_XRAY_DURATION_S);
    const done = evaluateXRayFlash(HALLOWEEN_XRAY_DURATION_S + 0.05, HALLOWEEN_XRAY_DURATION_S);

    expect(start.active).toBe(true);
    expect(start.opacity).toBeGreaterThan(0.4);
    expect(mid.active).toBe(true);
    expect(mid.scale).toBeGreaterThan(0.9);
    expect(done.active).toBe(false);
    expect(done.opacity).toBe(0);
  });

  it("computes exact 2D distance from a ghost to a lightning beam segment", () => {
    // Horizontal beam from (-1, 0) to (1, 0)
    expect(pointToSegmentDistance2D(0, 0.15, -1, 0, 1, 0)).toBeCloseTo(0.15, 5);
    expect(pointToSegmentDistance2D(2, 0, -1, 0, 1, 0)).toBeCloseTo(1.0, 5);
    expect(pointToSegmentDistance2D(-1, 0, -1, 0, 1, 0)).toBeCloseTo(0, 5);
  });

  it("steers ghosts smoothly away from an approaching cursor without teleporting or crossing the face", () => {
    expect(GHOST_HOME_SPOTS).toHaveLength(HALLOWEEN_MAX_GHOSTS);
    const home = GHOST_HOME_SPOTS[0]!;
    let state = { x: home.x, y: home.y, vx: 0, vy: 0, jukeSign: 1 };

    // Cursor approaches right next to the ghost from its right side
    const cursor = { x: home.x + 0.35, y: home.y };
    const startDist = Math.hypot(state.x - cursor.x, state.y - cursor.y);

    let maxStepDist = 0;
    for (let step = 0; step < 18; step++) {
      const next = stepGhostSteering(state, home, cursor, 1 / 60, step * 0.05);
      const stepDist = Math.hypot(next.x - state.x, next.y - state.y);
      maxStepDist = Math.max(maxStepDist, stepDist);
      expect(next.panic).toBeGreaterThan(0.2);
      state = { x: next.x, y: next.y, vx: next.vx, vy: next.vy, jukeSign: next.jukeSign };
    }

    const endDist = Math.hypot(state.x - cursor.x, state.y - cursor.y);
    // Ghost actively dodged away from the cursor, and every frame step stayed smooth (no sudden jumps)
    expect(endDist).toBeGreaterThan(startDist + 0.12);
    expect(maxStepDist).toBeLessThan(0.12);
    // Never drifts over the zombie's central face silhouette
    expect(Math.hypot(state.x, state.y - PAD_Y)).toBeGreaterThan(1.08);
  });

  it("ramps ghost burn progress while zapped, vaporizes at 1, and cools smoothly when escaped", () => {
    const partial = stepGhostBurn(0, true, HALLOWEEN_GHOST_BURN_TIME_S * 0.5);
    expect(partial.vaporized).toBe(false);
    expect(partial.burnProgress).toBeGreaterThan(0.4);
    expect(partial.burnProgress).toBeLessThan(0.8);

    const cooled = stepGhostBurn(partial.burnProgress, false, 0.2);
    expect(cooled.vaporized).toBe(false);
    expect(cooled.burnProgress).toBeLessThan(partial.burnProgress);

    const finished = stepGhostBurn(partial.burnProgress, true, HALLOWEEN_GHOST_BURN_TIME_S * 0.7);
    expect(finished.vaporized).toBe(true);
    expect(finished.burnProgress).toBe(1);
  });

  it("drives escalating self-zap blush, rosy cheeks, bolt steam, and cool-down smoothly", () => {
    const zapPhase = evaluateSelfZapReaction(0.08, 1);
    const blushPeakT1 = evaluateSelfZapReaction(0.55, 1);
    const blushPeakT3 = evaluateSelfZapReaction(0.55, 3);
    const cooling = evaluateSelfZapReaction(1.45, 2);
    const done = evaluateSelfZapReaction(HALLOWEEN_SELF_ZAP_DURATION_S + 0.1, 3);

    expect(zapPhase.active).toBe(true);
    expect(zapPhase.shiverAmp).toBeGreaterThan(0.03);

    expect(blushPeakT1.active).toBe(true);
    expect(blushPeakT1.blushIntensity).toBeGreaterThan(0.55);
    expect(blushPeakT1.cheekScale).toBeGreaterThan(0.8);
    expect(blushPeakT1.steamRate).toBeGreaterThan(0);

    expect(blushPeakT3.blushIntensity).toBeGreaterThan(blushPeakT1.blushIntensity);
    expect(blushPeakT3.steamRate).toBeGreaterThan(blushPeakT1.steamRate);

    expect(cooling.blushIntensity).toBeLessThan(blushPeakT3.blushIntensity);
    expect(done.active).toBe(false);
    expect(done.blushIntensity).toBe(0);
    expect(done.cheekScale).toBe(0);
    expect(done.steamRate).toBe(0);
  });
});

describe("halloween mascot theme registry", () => {
  it("resolves theme id 'halloween' with custom zombie face and bio-glow", async () => {
    const lightMode = await resolveMascotTheme("halloween", false);
    const darkMode = await resolveMascotTheme("halloween", true);

    expect(lightMode.spec.id).toBe("halloween");
    expect(darkMode.spec.id).toBe("halloween");
    expect(lightMode.spec.replacesDefaultFace).toBe(true);
    expect(lightMode.spec.customCoreGlow).toBe(true);
    expect(typeof lightMode.createPlugin).toBe("function");
  });
});
