import { describe, expect, it } from "vitest";
import { PAD_RY, PAD_Y } from "../math";
import { resolveMascotTheme } from "./index";
import {
  classifyPaperHit,
  evaluateBlotSpread,
  evaluateGlassesGlint,
  evaluatePagePeel,
  nextPaperInk,
  PAPER_GLASSES_GLINT_DURATION_S,
  PAPER_INK_PALETTE,
  pickPaperMarkKind,
  samplePaperAirplanePose,
} from "./paper-model";

describe("paper-model", () => {
  it("cycles cleanly through Paper's 5 archival ink colors", () => {
    expect(PAPER_INK_PALETTE).toHaveLength(5);
    expect(nextPaperInk(0)).toBe(PAPER_INK_PALETTE[0]);
    expect(nextPaperInk(5)).toBe(PAPER_INK_PALETTE[0]);
    expect(nextPaperInk(-1)).toBe(PAPER_INK_PALETTE[4]);
  });

  it("alternates ink blots, checkmarks, wax seals, and marginalia stars", () => {
    const seq = [0, 1, 2, 3, 4, 5].map((i) => pickPaperMarkKind(i));
    expect(seq).toContain("blot");
    expect(seq).toContain("check");
    expect(seq).toContain("wax");
    expect(seq).toContain("star");
    expect(pickPaperMarkKind(6)).toBe(seq[0]);
  });

  it("classifies clicks on glasses, bookmark, curled corner, and open page", () => {
    expect(classifyPaperHit(0.2, PAD_Y + 0.05)).toBe("glasses");
    expect(classifyPaperHit(-0.3, PAD_Y + 0.12)).toBe("glasses");
    expect(classifyPaperHit(0.44, PAD_Y - PAD_RY + 0.05)).toBe("bookmark");
    expect(classifyPaperHit(0.66, PAD_Y - 0.62)).toBe("corner");
    expect(classifyPaperHit(0.52, PAD_Y - 0.48)).toBe("page");
    expect(classifyPaperHit(-0.62, PAD_Y - 0.25)).toBe("page");
    expect(classifyPaperHit(0.0, PAD_Y + 0.5)).toBe("page");
  });

  it("expands fountain-pen ink blots organically and dries wet sheen over time", () => {
    const start = evaluateBlotSpread(0);
    const mid = evaluateBlotSpread(0.11);
    const settled = evaluateBlotSpread(0.35);
    const dried = evaluateBlotSpread(1.2);

    expect(start.scale).toBeLessThan(mid.scale);
    expect(mid.scale).toBeLessThan(settled.scale);
    expect(settled.scale).toBe(1);
    expect(start.wetSheen).toBe(1);
    expect(dried.wetSheen).toBe(0);
  });

  it("peels the page diagonally from bottom-right to top-left and sweeps marks underneath", () => {
    const startCorner = evaluatePagePeel(1, 0, 0.25);
    const topLeftEarly = evaluatePagePeel(0, 1, 0.25);
    const topLeftLate = evaluatePagePeel(0, 1, 0.92);

    expect(startCorner.swept).toBe(true);
    expect(startCorner.liftZ).toBeGreaterThan(0.1);
    expect(startCorner.shiftX).toBeLessThan(0);
    expect(startCorner.shiftY).toBeGreaterThan(0);

    expect(topLeftEarly.swept).toBe(false);
    expect(topLeftEarly.liftZ).toBe(0);

    expect(topLeftLate.swept).toBe(true);
    expect(topLeftLate.opacity).toBeLessThan(0.5);
  });

  it("runs a bounded scholarly glasses push-up and lens glint sweep", () => {
    const dip = evaluateGlassesGlint(0.05);
    const peak = evaluateGlassesGlint(0.28);
    const done = evaluateGlassesGlint(PAPER_GLASSES_GLINT_DURATION_S + 0.05);

    expect(dip.active).toBe(true);
    expect(dip.liftY).toBeLessThan(0);
    expect(peak.active).toBe(true);
    expect(peak.liftY).toBeGreaterThan(0);
    expect(peak.opacity).toBeGreaterThan(0.5);
    expect(done.active).toBe(false);
    expect(done.opacity).toBe(0);
  });

  it("glides folded paper airplanes outward along smooth opposing 3D arcs", () => {
    const earlyA = samplePaperAirplanePose(0.15, 0);
    const midA = samplePaperAirplanePose(0.55, 0);
    const midB = samplePaperAirplanePose(0.55, 1);
    const endA = samplePaperAirplanePose(1.0, 0);

    expect(Math.hypot(midA.x, midA.y)).toBeGreaterThan(Math.hypot(earlyA.x, earlyA.y));
    expect(Math.sign(midA.bankRad)).toBe(-Math.sign(midB.bankRad));
    expect(midA.opacity).toBe(1);
    expect(endA.opacity).toBe(0);
  });
});

describe("paper mascot theme registry", () => {
  it("resolves theme id 'paper' in both light and dark modes with custom core glow & plugin", async () => {
    const light = await resolveMascotTheme("paper", false);
    const dark = await resolveMascotTheme("paper", true);

    expect(light.spec.id).toBe("paper");
    expect(dark.spec.id).toBe("paper");
    expect(light.spec.useSereneHappy).toBe(true);
    expect(light.spec.customCoreGlow).toBe(true);
    expect(typeof light.createPlugin).toBe("function");
  });
});
