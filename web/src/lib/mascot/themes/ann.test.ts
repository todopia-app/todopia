import { describe, expect, it } from "vitest";
import { PAD_Y } from "../math";
import {
  ANN_ANGEL_FINALE_S,
  ANN_BOW_STYLES,
  ANN_GLAM_PALETTE,
  ANN_IDLE_RESET_DELAY_S,
  ANN_IDLE_RESET_DURATION_S,
  ANN_TOOL_DURATION_S,
  applyMakeupInteraction,
  buildFloralWingPetals,
  classifyMakeupZone,
  createAnnMakeupState,
  createAnnPetState,
  evaluateStepReveal,
  feedPetMotion,
  MAKEUP_ORDER,
  nextBowStyle,
  stepAnnMakeupState,
  stepPetState,
} from "./ann-model";
import { resolveMascotTheme } from "./index";

describe("ann-model (makeup, winged eyeliner & white floral-petal wings)", () => {
  it("cycles cleanly through couture satin bow styles and diamond sparkle palette", () => {
    expect(ANN_BOW_STYLES.length).toBeGreaterThanOrEqual(5);
    expect(ANN_GLAM_PALETTE.length).toBeGreaterThanOrEqual(6);
    expect(nextBowStyle(0).name).toBe("hot-magenta");
    expect(nextBowStyle(ANN_BOW_STYLES.length).name).toBe("hot-magenta");
    expect(nextBowStyle(-1)).toEqual(ANN_BOW_STYLES[ANN_BOW_STYLES.length - 1]);
  });

  it("classifies front face hits into lips, eyes, cheeks, and body zones", () => {
    expect(classifyMakeupZone(0, PAD_Y - 0.32, 0.35)).toBe("lips");
    expect(classifyMakeupZone(-0.22, PAD_Y + 0.08, 0.35)).toBe("eyes");
    expect(classifyMakeupZone(0.46, PAD_Y - 0.16, 0.3)).toBe("cheeks");
    expect(classifyMakeupZone(-0.78, PAD_Y - 0.65, 0.2)).toBe("body");
    expect(classifyMakeupZone(0, PAD_Y - 0.32, -0.35)).toBe("body");
  });

  it("applies dedicated winged eyeliner, paints left-then-right in sync with the tool, and blooms floral wings after the 5th stroke", () => {
    const state = createAnnMakeupState();

    // Clicking eyes applies dedicated winged cat-eyeliner first!
    const r1 = applyMakeupInteraction(state, "eyes");
    expect(r1.appliedStep).toBe("eyeliner");
    expect(state.activeTool).toBe("eyeliner");
    expect(state.toolDurationS).toBe(ANN_TOOL_DURATION_S);

    // Mid-stroke progressive reveal paints left eye first, then right eye!
    state.toolElapsedS = ANN_TOOL_DURATION_S * 0.42;
    const midReveal = evaluateStepReveal(state, "eyeliner", 1);
    expect(midReveal.left).toBeGreaterThan(0.7);
    expect(midReveal.right).toBe(0);

    state.toolElapsedS = ANN_TOOL_DURATION_S * 0.85;
    const endReveal = evaluateStepReveal(state, "eyeliner", 1);
    expect(endReveal.left).toBe(1);
    expect(endReveal.right).toBe(1);

    // Complete remaining 4 steps
    expect(applyMakeupInteraction(state, "eyes").appliedStep).toBe("lashes");
    expect(applyMakeupInteraction(state, "lips").appliedStep).toBe("lips");
    expect(applyMakeupInteraction(state, "cheeks").appliedStep).toBe("blush");
    const r5 = applyMakeupInteraction(state, "body");
    expect(r5.appliedStep).toBe("highlighter");
    expect(r5.completedMakeup).toBe(true);
    expect(state.pendingAngelReveal).toBe(true);
    expect(state.angelUnlocked).toBe(false);

    // As the finishing highlighter sweep reaches 70%, the white-petal Angel Wings bloom!
    const tick = stepAnnMakeupState(state, ANN_TOOL_DURATION_S * 0.72, true);
    expect(tick.triggeredAngelReveal).toBe(true);
    expect(state.angelUnlocked).toBe(true);
    expect(state.finaleRemainingS).toBe(ANN_ANGEL_FINALE_S);

    // Subsequent clicks in Angel Mode flap the white-petal wings
    const r6 = applyMakeupInteraction(state, "body");
    expect(r6.appliedStep).toBeNull();
    expect(state.wingFlapCount).toBe(1);
  });

  it("resets makeup & wings cleanly after the idle delay once pointer leaves", () => {
    const state = createAnnMakeupState();
    for (let i = 0; i < MAKEUP_ORDER.length; i++) {
      applyMakeupInteraction(state, "body");
    }
    stepAnnMakeupState(state, ANN_TOOL_DURATION_S + ANN_ANGEL_FINALE_S + 0.1, true);
    expect(state.angelUnlocked).toBe(true);
    expect(state.activeTool).toBeNull();

    const beforeFade = stepAnnMakeupState(state, ANN_IDLE_RESET_DELAY_S - 0.5, false);
    expect(beforeFade.idleFade).toBe(0);

    const midFade = stepAnnMakeupState(state, 0.5 + ANN_IDLE_RESET_DURATION_S * 0.5, false);
    expect(midFade.idleFade).toBeGreaterThan(0.4);
    expect(midFade.idleFade).toBeLessThan(1);

    const done = stepAnnMakeupState(state, ANN_IDLE_RESET_DURATION_S, false);
    expect(done.idleFade).toBe(1);
    expect(state.angelUnlocked).toBe(false);
    expect(state.appliedCount).toBe(0);
  });

  it("builds a dense, lush cloud of 200+ sculpted white floral petals per wing", () => {
    const rightPetals = buildFloralWingPetals(1);
    const leftPetals = buildFloralWingPetals(-1);
    expect(rightPetals.length).toBeGreaterThanOrEqual(200);
    expect(leftPetals.length).toBe(rightPetals.length);
    for (const p of rightPetals) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.scale).toBeGreaterThan(0.5);
      expect(p.brightness).toBeGreaterThanOrEqual(0.15);
      expect(p.brightness).toBeLessThanOrEqual(1);
      expect(Math.hypot(p.nx, p.ny, p.nz)).toBeCloseTo(1, 3);
    }
    for (const p of leftPetals) {
      expect(p.x).toBeLessThan(0);
    }
  });

  it("detects back-and-forth cheek petting sweeps and emits diamond sparkles", () => {
    const pet = createAnnPetState();
    for (let i = 0; i < 8; i++) {
      feedPetMotion(pet, i % 2 === 0 ? 12 : -12, 2);
    }
    expect(pet.energy).toBeGreaterThanOrEqual(0.42);
    expect(stepPetState(pet, 0.016, true).emitSparkle).toBe(true);
    stepPetState(pet, 2.0, false);
    expect(pet.energy).toBe(0);
  });
});

describe("ann mascot theme registry", () => {
  it("resolves theme id 'ann' without heart-eyes override and with custom angelic glow", async () => {
    const light = await resolveMascotTheme("ann", false);
    const dark = await resolveMascotTheme("ann", true);
    expect(light.spec.id).toBe("ann");
    expect(dark.spec.id).toBe("ann");
    expect(light.spec.suppressDefaultHappyEyes).toBeFalsy();
    expect(light.spec.customCoreGlow).toBe(true);
    expect(typeof light.createPlugin).toBe("function");
  });
});
