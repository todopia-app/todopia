import { describe, expect, it } from "vitest";
import { resolveMascotTheme } from "./index";
import {
  ESPRESSO_BEAN_REGROW_DELAY_S,
  ESPRESSO_BEAN_SLOTS,
  ESPRESSO_MARK_FADE_DELAY_S,
  ESPRESSO_MARK_FADE_DURATION_S,
  ESPRESSO_POUR_DURATION_S,
  ESPRESSO_ROAST_PALETTE,
  ESPRESSO_RUSH_DURATION_S,
  ESPRESSO_RUSH_THRESHOLD,
  evaluateBaristaRush,
  evaluateBeanRegrow,
  evaluateBrewCharge,
  evaluatePourStream,
  evaluateSteamWisp,
  evaluateSurfaceMarkFade,
  LATTE_ART_ORDER,
  nextCremaColor,
  nextLatteArt,
} from "./espresso-model";

describe("espresso-model", () => {
  it("cycles cleanly through all 5 latte art patterns and roast palette colors", () => {
    expect(LATTE_ART_ORDER).toEqual(["heart", "tulip", "rosetta", "star", "crown"]);
    expect(nextLatteArt(0)).toBe("heart");
    expect(nextLatteArt(4)).toBe("crown");
    expect(nextLatteArt(5)).toBe("heart");
    expect(nextLatteArt(-1)).toBe("crown");

    expect(ESPRESSO_ROAST_PALETTE).toHaveLength(5);
    expect(nextCremaColor(0)).toBe(ESPRESSO_ROAST_PALETTE[0]);
    expect(nextCremaColor(5)).toBe(ESPRESSO_ROAST_PALETTE[0]);
    expect(nextCremaColor(-1)).toBe(ESPRESSO_ROAST_PALETTE[4]);
  });

  it("places 5 orbiting coffee beans around the silhouette clear of the face", () => {
    expect(ESPRESSO_BEAN_SLOTS).toHaveLength(5);
    for (const [x, y, z, scale] of ESPRESSO_BEAN_SLOTS) {
      expect(Math.hypot(x, y)).toBeGreaterThanOrEqual(1.1);
      expect(z).toBeGreaterThan(-0.3);
      expect(scale).toBeGreaterThan(0.7);
    }
  });

  it("animates the milk pitcher pour stream from spout into cup and settles cleanly", () => {
    const start = evaluatePourStream(0.05, ESPRESSO_POUR_DURATION_S);
    const mid = evaluatePourStream(ESPRESSO_POUR_DURATION_S * 0.48, ESPRESSO_POUR_DURATION_S);
    const tail = evaluatePourStream(ESPRESSO_POUR_DURATION_S * 0.85, ESPRESSO_POUR_DURATION_S);
    const done = evaluatePourStream(ESPRESSO_POUR_DURATION_S + 0.05, ESPRESSO_POUR_DURATION_S);

    expect(start.active).toBe(true);
    expect(start.headT).toBeGreaterThan(0);
    expect(start.tailT).toBe(0);

    expect(mid.active).toBe(true);
    expect(mid.headT).toBe(1);
    expect(mid.pitcherTilt).toBeGreaterThan(0.75);
    expect(mid.cupRipple).toBeGreaterThan(0.3);

    expect(tail.active).toBe(true);
    expect(tail.tailT).toBeGreaterThan(0.3);
    expect(tail.foamScale).toBeGreaterThan(0.8);

    expect(done.active).toBe(false);
    expect(done.pitcherTilt).toBe(0);
  });

  it("accumulates brew charge and triggers Barista Rush at the threshold", () => {
    const step1 = evaluateBrewCharge(0, 1, ESPRESSO_RUSH_THRESHOLD);
    expect(step1.triggeredRush).toBe(false);
    expect(step1.nextCharge).toBe(1);
    expect(step1.normalized).toBeCloseTo(1 / ESPRESSO_RUSH_THRESHOLD, 4);

    const trigger = evaluateBrewCharge(ESPRESSO_RUSH_THRESHOLD - 1, 1, ESPRESSO_RUSH_THRESHOLD);
    expect(trigger.triggeredRush).toBe(true);
    expect(trigger.nextCharge).toBe(0);
    expect(trigger.normalized).toBe(1);
  });

  it("envelopes Barista Rush through surge, peak, settle, and idle phases", () => {
    const surge = evaluateBaristaRush(0.18, ESPRESSO_RUSH_DURATION_S);
    const peak = evaluateBaristaRush(ESPRESSO_RUSH_DURATION_S * 0.45, ESPRESSO_RUSH_DURATION_S);
    const settle = evaluateBaristaRush(ESPRESSO_RUSH_DURATION_S * 0.88, ESPRESSO_RUSH_DURATION_S);
    const idle = evaluateBaristaRush(ESPRESSO_RUSH_DURATION_S + 0.1, ESPRESSO_RUSH_DURATION_S);

    expect(surge.active).toBe(true);
    expect(surge.phase).toBe("surge");
    expect(peak.phase).toBe("peak");
    expect(peak.intensity).toBeGreaterThan(0.8);
    expect(peak.orbitBoost).toBeGreaterThan(1.5);
    expect(settle.phase).toBe("settle");
    expect(settle.intensity).toBeLessThan(peak.intensity);
    expect(idle.active).toBe(false);
    expect(idle.phase).toBe("idle");
    expect(idle.intensity).toBe(0);
  });

  it("keeps cracked beans hidden during cooldown then regrows smoothly to full size", () => {
    const waiting = evaluateBeanRegrow(ESPRESSO_BEAN_REGROW_DELAY_S * 0.5);
    const growing = evaluateBeanRegrow(ESPRESSO_BEAN_REGROW_DELAY_S + 0.15);
    const ready = evaluateBeanRegrow(ESPRESSO_BEAN_REGROW_DELAY_S + 0.6);

    expect(waiting.ready).toBe(false);
    expect(waiting.scale).toBe(0);
    expect(growing.ready).toBe(false);
    expect(growing.scale).toBeGreaterThan(0.2);
    expect(ready.ready).toBe(true);
    expect(ready.scale).toBe(1);
  });

  it("deflects rising steam wisps along cursor breeze while keeping smooth opacity envelope", () => {
    const calm = evaluateSteamWisp(0.9, 1, 0, 0, 0);
    const breezy = evaluateSteamWisp(0.9, 1, 0.5, 0.8, 0.2);

    expect(breezy.x).toBeGreaterThan(calm.x);
    expect(breezy.scaleY).toBeGreaterThan(calm.scaleY);
    expect(calm.opacity).toBeGreaterThan(0);
    expect(calm.opacity).toBeLessThanOrEqual(1);
  });

  it("steams surface latte marks away smoothly after the idle delay", () => {
    const fresh = evaluateSurfaceMarkFade(1.0);
    const fading = evaluateSurfaceMarkFade(ESPRESSO_MARK_FADE_DELAY_S + ESPRESSO_MARK_FADE_DURATION_S * 0.5);
    const gone = evaluateSurfaceMarkFade(ESPRESSO_MARK_FADE_DELAY_S + ESPRESSO_MARK_FADE_DURATION_S + 0.1);

    expect(fresh.visible).toBe(true);
    expect(fresh.alpha).toBe(1);
    expect(fresh.liftY).toBe(0);

    expect(fading.visible).toBe(true);
    expect(fading.alpha).toBeGreaterThan(0);
    expect(fading.alpha).toBeLessThan(1);
    expect(fading.liftY).toBeGreaterThan(0);

    expect(gone.visible).toBe(false);
    expect(gone.alpha).toBe(0);
  });
});

describe("espresso mascot theme registry", () => {
  it("resolves theme id 'espresso' in both light and dark modes with custom core glow and plugin", async () => {
    const light = await resolveMascotTheme("espresso", false);
    const dark = await resolveMascotTheme("espresso", true);

    expect(light.spec.id).toBe("espresso");
    expect(dark.spec.id).toBe("espresso");
    expect(light.spec.customCoreGlow).toBe(true);
    expect(typeof light.createPlugin).toBe("function");
  });
});
