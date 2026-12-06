import { describe, expect, it } from "vitest";
import { PAD_Y } from "../math";
import { resolveMascotTheme } from "./index";
import {
  buildOledSurfaceGrid,
  evaluateScanlineCell,
  evaluateShockwave,
  nextOledColor,
  OLED_GLITCH_DURATION_S,
  OLED_SIGNAL_PALETTE,
  sampleGlitchSplit,
} from "./oled-model";

describe("oled-model", () => {
  it("builds a dense curved pixel grid while keeping the face and punch holes clear", () => {
    const cells = buildOledSurfaceGrid();
    expect(cells.length).toBeGreaterThanOrEqual(220);
    expect(cells.length).toBeLessThanOrEqual(460);
    for (const c of cells) {
      const yLocal = c.y - PAD_Y;
      const inFaceBox = Math.abs(c.x) < 0.44 && yLocal > -0.44 && yLocal < 0.3;
      expect(inFaceBox).toBe(false);
      expect(yLocal).toBeLessThanOrEqual(0.54);
      expect(c.z).toBeGreaterThan(0.05);
      expect(c.rowFrac).toBeGreaterThanOrEqual(0);
      expect(c.rowFrac).toBeLessThanOrEqual(1);
    }
  });

  it("cycles cleanly through OLED's 6 digital signal colors", () => {
    expect(OLED_SIGNAL_PALETTE).toHaveLength(6);
    expect(nextOledColor(0)).toBe(OLED_SIGNAL_PALETTE[0]);
    expect(nextOledColor(6)).toBe(OLED_SIGNAL_PALETTE[0]);
    expect(nextOledColor(7)).toBe(OLED_SIGNAL_PALETTE[1]);
  });

  it("quantizes RGB glitch split into 4 spatial steps and settles cleanly to inactive", () => {
    const s0 = sampleGlitchSplit(0.02, OLED_GLITCH_DURATION_S, 1);
    const s1 = sampleGlitchSplit(0.1, OLED_GLITCH_DURATION_S, 1);
    const s2 = sampleGlitchSplit(0.18, OLED_GLITCH_DURATION_S, 1);
    const s3 = sampleGlitchSplit(0.26, OLED_GLITCH_DURATION_S, 1);
    const done = sampleGlitchSplit(0.36, OLED_GLITCH_DURATION_S, 1);

    expect([s0.step, s1.step, s2.step, s3.step]).toEqual([0, 1, 2, 3]);
    expect(s0.active && s1.active && s2.active && s3.active).toBe(true);
    expect(Math.sign(s0.offsetX)).not.toBe(Math.sign(s1.offsetX));
    expect(done.active).toBe(false);
    expect(done.offsetX).toBe(0);
    expect(done.opacity).toBe(0);
  });

  it("propagates a circular shockwave outward and decays to zero after maxAge", () => {
    const onFront = evaluateShockwave(0.45, 0.25, 1.8, 0.22, 0.9);
    const farAhead = evaluateShockwave(1.4, 0.25, 1.8, 0.22, 0.9);
    const expired = evaluateShockwave(0.45, 1.0, 1.8, 0.22, 0.9);

    expect(onFront.ring).toBeGreaterThan(0.7);
    expect(farAhead.ring).toBeLessThan(0.05);
    expect(expired.ring).toBe(0);
    expect(expired.coreFlash).toBe(0);
  });

  it("sweeps painted pixels off top-to-bottom with a glowing scanline bar", () => {
    const above = evaluateScanlineCell(0.15, 0.5);
    const onLine = evaluateScanlineCell(0.5, 0.5);
    const below = evaluateScanlineCell(0.85, 0.5);

    expect(above.keepPainted).toBe(0);
    expect(onLine.onBar).toBeGreaterThan(0.7);
    expect(below.keepPainted).toBe(1);
    expect(below.onBar).toBe(0);
  });
});

describe("oled mascot theme registry", () => {
  it("resolves theme id 'oled' in both light and dark system modes with custom pixel face & glow", async () => {
    const lightMode = await resolveMascotTheme("oled", false);
    const darkMode = await resolveMascotTheme("oled", true);

    expect(lightMode.spec.id).toBe("oled");
    expect(darkMode.spec.id).toBe("oled");
    expect(lightMode.spec.replacesDefaultFace).toBe(true);
    expect(lightMode.spec.customCoreGlow).toBe(true);
    expect(typeof lightMode.createPlugin).toBe("function");
  });
});
