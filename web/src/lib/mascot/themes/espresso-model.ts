/**
 * Pure simulation and curve helpers for the Espresso 3D landing mascot.
 * Grounded in `web/src/lib/ui/themes/espresso.css` (warm espresso brown, cream foam, latte gold).
 */

export type LatteArtKind = "heart" | "tulip" | "rosetta" | "star" | "crown";

export const LATTE_ART_ORDER: ReadonlyArray<LatteArtKind> = ["heart", "tulip", "rosetta", "star", "crown"];

/** Coffee-house crema & foam palette grounded in `espresso.css`. */
export const ESPRESSO_ROAST_PALETTE: ReadonlyArray<number> = [
  0xfff4e2, // Steamed milk foam
  0xe6c286, // Latte gold highlight
  0xc98842, // Golden caramel crema
  0xb56834, // Cinnamon roast amber
  0x7a4422, // Rich espresso crema
];

export const ESPRESSO_RUSH_THRESHOLD = 6;
export const ESPRESSO_RUSH_DURATION_S = 2.2;
export const ESPRESSO_POUR_DURATION_S = 0.72;
export const ESPRESSO_MARK_FADE_DELAY_S = 5.5;
export const ESPRESSO_MARK_FADE_DURATION_S = 1.4;
export const ESPRESSO_BEAN_REGROW_DELAY_S = 2.3;
export const ESPRESSO_BEAN_REGROW_GROW_S = 0.42;

/**
 * Five orbiting roasted coffee-bean slots positioned cleanly around the mascot halo,
 * balanced opposite the upper-right demitasse cup and upper-left milk pitcher.
 * Format: [x, y, z, scale, phase, baseRotZ]
 */
export const ESPRESSO_BEAN_SLOTS: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [-1.3, 0.14, 0.34, 1.0, 0.0, 0.38],
  [-1.16, -0.68, 0.36, 0.94, 1.3, -0.46],
  [-0.24, -1.18, 0.32, 0.88, 2.55, 0.72],
  [1.24, -0.64, 0.34, 0.96, 3.8, -0.34],
  [0.18, 1.24, 0.24, 0.86, 5.05, 0.56],
];

export function nextLatteArt(step: number): LatteArtKind {
  const len = LATTE_ART_ORDER.length;
  const idx = ((Math.floor(step) % len) + len) % len;
  return LATTE_ART_ORDER[idx] ?? "heart";
}

export function nextCremaColor(step: number): number {
  const len = ESPRESSO_ROAST_PALETTE.length;
  const idx = ((Math.floor(step) % len) + len) % len;
  return ESPRESSO_ROAST_PALETTE[idx] ?? 0xfff4e2;
}

export interface PourStreamSample {
  active: boolean;
  /** Normalized progress of the stream tip along the spout-to-cup arc (0..1). */
  headT: number;
  /** Normalized progress of the stream tail detaching from the spout (0..1). */
  tailT: number;
  /** Pitcher tilt weight (0 = upright rest, 1 = full pour tilt). */
  pitcherTilt: number;
  /** Crema surface impact ripple weight (0..1). */
  cupRipple: number;
  /** Latte-art bloom scale envelope (0..1.16 with soft overshoot). */
  foamScale: number;
}

/** Smooth barista pour curve: pitcher tilts, milk ribbon arches into crema, blooms latte art, then lifts cleanly. */
export function evaluatePourStream(ageSec: number, durationSec = ESPRESSO_POUR_DURATION_S): PourStreamSample {
  if (ageSec < 0 || ageSec >= durationSec) {
    return { active: false, headT: 0, tailT: 0, pitcherTilt: 0, cupRipple: 0, foamScale: 1 };
  }
  const u = ageSec / Math.max(0.05, durationSec);

  // Stream shoots from spout (0..0.24), flows continuously (0.24..0.70), detaches cleanly (0.70..0.96).
  const headT = Math.min(1, u / 0.24);
  const tailT = u <= 0.7 ? 0 : Math.min(1, (u - 0.7) / 0.26);

  // Pitcher leans in fast, holds tilt through the pour, then gracefully returns upright.
  let pitcherTilt: number;
  if (u < 0.16) {
    const k = u / 0.16;
    pitcherTilt = 1 - Math.pow(1 - k, 3);
  } else if (u < 0.74) {
    pitcherTilt = 1;
  } else {
    const k = (u - 0.74) / 0.26;
    pitcherTilt = Math.max(0, 1 - k * k);
  }

  // Cup surface ripple starts once the milk stream lands (u >= 0.20) and decays gently.
  const rippleU = u <= 0.2 ? 0 : Math.min(1, (u - 0.2) / 0.76);
  const cupRipple = rippleU > 0 ? Math.sin(rippleU * Math.PI) : 0;

  // Latte art dips slightly on impact then blooms up with a soft creamy overshoot.
  let foamScale = 1;
  if (u >= 0.22) {
    const bloomU = Math.min(1, (u - 0.22) / 0.62);
    const easeOut = 1 - Math.pow(1 - bloomU, 3);
    const overshoot = Math.sin(bloomU * Math.PI) * 0.16;
    foamScale = 0.25 + 0.75 * easeOut + overshoot;
  } else {
    foamScale = 1 - (u / 0.22) * 0.35;
  }

  return {
    active: true,
    headT,
    tailT,
    pitcherTilt,
    cupRipple,
    foamScale,
  };
}

export interface BrewChargeResult {
  nextCharge: number;
  triggeredRush: boolean;
  normalized: number;
}

/** Increment brew energy and trigger Double-Shot Barista Rush upon reaching the threshold. */
export function evaluateBrewCharge(
  charge: number,
  delta: number,
  threshold = ESPRESSO_RUSH_THRESHOLD,
): BrewChargeResult {
  const safeThreshold = Math.max(1, threshold);
  const combined = Math.max(0, charge + delta);
  if (combined >= safeThreshold) {
    return {
      nextCharge: 0,
      triggeredRush: true,
      normalized: 1,
    };
  }
  return {
    nextCharge: combined,
    triggeredRush: false,
    normalized: combined / safeThreshold,
  };
}

export type BaristaRushPhase = "idle" | "surge" | "peak" | "settle";

export interface BaristaRushSample {
  active: boolean;
  phase: BaristaRushPhase;
  intensity: number;
  jitterAmp: number;
  orbitBoost: number;
  coreGlow: number;
}

/** Envelope for the 2.2 s Double-Shot Barista Rush climax. */
export function evaluateBaristaRush(ageSec: number, durationSec = ESPRESSO_RUSH_DURATION_S): BaristaRushSample {
  if (ageSec < 0 || ageSec >= durationSec) {
    return { active: false, phase: "idle", intensity: 0, jitterAmp: 0, orbitBoost: 0, coreGlow: 0 };
  }
  const u = ageSec / Math.max(0.1, durationSec);

  let phase: BaristaRushPhase;
  let intensity: number;
  if (u < 0.2) {
    phase = "surge";
    const k = u / 0.2;
    intensity = 1 - Math.pow(1 - k, 2.5);
  } else if (u < 0.72) {
    phase = "peak";
    const pulse = Math.sin(((u - 0.2) / 0.52) * Math.PI * 3) * 0.08;
    intensity = Math.min(1, 0.94 + pulse);
  } else {
    phase = "settle";
    const k = (u - 0.72) / 0.28;
    intensity = Math.max(0, Math.pow(1 - k, 2));
  }

  return {
    active: true,
    phase,
    intensity,
    jitterAmp: 0.038 * intensity,
    orbitBoost: 2.4 * intensity,
    coreGlow: 1.0 * intensity,
  };
}

export interface BeanRegrowSample {
  ready: boolean;
  scale: number;
}

/** Cracked coffee bean stays hidden during roast cooldown, then pops smoothly back into orbit. */
export function evaluateBeanRegrow(
  ageSec: number,
  delaySec = ESPRESSO_BEAN_REGROW_DELAY_S,
  growDurationSec = ESPRESSO_BEAN_REGROW_GROW_S,
): BeanRegrowSample {
  if (ageSec < delaySec) {
    return { ready: false, scale: 0 };
  }
  const growAge = ageSec - delaySec;
  if (growAge >= growDurationSec) {
    return { ready: true, scale: 1 };
  }
  const u = growAge / Math.max(0.05, growDurationSec);
  const overshoot = Math.sin(u * Math.PI) * 0.18;
  const ease = 1 - Math.pow(1 - u, 3);
  return {
    ready: false,
    scale: Math.max(0, ease + overshoot),
  };
}

export interface SteamWispSample {
  x: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  rotY: number;
  opacity: number;
}

const STEAM_BASE_OFFSETS = [-0.08, -0.025, 0.03, 0.085, 0.0] as const;

/** Evaluate one curling aromatic steam wisp deflected naturally by cursor breeze. */
export function evaluateSteamWisp(
  phase: number,
  index: number,
  buzz: number,
  windX: number,
  windY: number,
): SteamWispSample {
  const ox = STEAM_BASE_OFFSETS[index % STEAM_BASE_OFFSETS.length] ?? 0;
  const u = (((phase * 0.44 + index * 0.2) % 1) + 1) % 1;
  const env = Math.sin(u * Math.PI);
  const heightGain = 0.44 + buzz * 0.16;
  const windLift = Math.max(-0.06, Math.min(0.14, windY * 0.16 * u));

  const x = ox + Math.sin(phase * 1.45 + index * 1.85) * 0.03 + windX * (0.18 + u * 0.34);
  const y = u * heightGain + windLift;
  const z = Math.cos(phase * 1.2 + index * 1.4) * 0.028;

  return {
    x,
    y,
    z,
    scaleX: 0.62 + 0.42 * env + Math.abs(windX) * 0.18,
    scaleY: 0.56 + 0.68 * env + buzz * 0.28,
    rotY: Math.sin(phase * 1.15 + index * 1.6) * 0.5 + windX * 0.65,
    opacity: Math.max(0, Math.min(0.68, env * (0.56 + buzz * 0.12))),
  };
}

export interface SurfaceMarkFadeSample {
  visible: boolean;
  alpha: number;
  liftY: number;
}

/** Gently evaporates surface latte doodles into rising steam after the pointer leaves. */
export function evaluateSurfaceMarkFade(
  idleSec: number,
  delaySec = ESPRESSO_MARK_FADE_DELAY_S,
  durationSec = ESPRESSO_MARK_FADE_DURATION_S,
): SurfaceMarkFadeSample {
  if (idleSec <= delaySec) {
    return { visible: true, alpha: 1, liftY: 0 };
  }
  const elapsed = idleSec - delaySec;
  if (elapsed >= durationSec) {
    return { visible: false, alpha: 0, liftY: 0.18 };
  }
  const u = elapsed / Math.max(0.05, durationSec);
  const alpha = Math.max(0, Math.pow(1 - u, 1.6));
  const liftY = u * u * 0.18;
  return { visible: true, alpha, liftY };
}
