import { PAD_P, PAD_Q, PAD_RX, PAD_RY, superellipsoidZ } from "../math";

/**
 * Pure simulation, geometry-clamping, and animation curve helpers for the Olive 3D landing mascot.
 * Grounded in `web/src/lib/ui/themes/olive.css` (sage dark ground, pale olive-cream rings,
 * Mediterranean jewel tones) and Olive's signature `--moment: fill` golden olive-oil jar animation.
 */

/** Three authentic Mediterranean olive cultivars hanging on the interactive olive bough. */
export type OliveCultivar = "spanish" | "castelvetrano" | "kalamata";

export interface OliveFruitSpec {
  readonly cultivar: OliveCultivar;
  readonly bodyColor: number;
  readonly bodyEmissive: number;
  readonly hasPimento: boolean;
  readonly oilBurstColor: number;
}

export const OLIVE_FRUIT_SPECS: ReadonlyArray<OliveFruitSpec> = [
  {
    cultivar: "spanish",
    bodyColor: 0x82a63c,
    bodyEmissive: 0x374d12,
    hasPimento: true,
    oilBurstColor: 0xffcc18,
  },
  {
    cultivar: "castelvetrano",
    bodyColor: 0x9ec447,
    bodyEmissive: 0x456015,
    hasPimento: false,
    oilBurstColor: 0xffd82b,
  },
  {
    cultivar: "kalamata",
    bodyColor: 0x5c2b44,
    bodyEmissive: 0x2b101e,
    hasPimento: false,
    oilBurstColor: 0xf5bc14,
  },
];

/** Bright sunny yellow-gold extra-virgin olive oil palette. */
export const OLIVE_OIL_PALETTE: ReadonlyArray<number> = [
  0xffd41c, // Bright sunny first-press yellow-gold
  0xffc312, // Rich warm golden olive oil
  0xffe247, // Sunlit lemon-gold shimmer
  0xf2b00c, // Deep golden reserve oil
  0xffe869, // Pale golden highlight
];

/** Low resting oil level at the bottom of the crystal so every gulp visibly fills the mascot. */
export const OLIVE_BASE_FILL = 0.15;
/** Harvest feeds (cruet pours, olives, or floating drops) needed to reach 100% overflow. */
export const OLIVE_HARVEST_THRESHOLD = 6;
/** Duration of the Natural Golden Oil Overflow & Dripping Cascade climax (seconds). */
export const OLIVE_HARVEST_DURATION_S = 3.6;
/** Duration of one artisan Tuscan cruet mouth-pour arc (seconds). */
export const OLIVE_POUR_DURATION_S = 1.15;
/** Idle delay after pointer leaves before excess oil gently settles back to resting level (seconds). */
export const OLIVE_IDLE_SETTLE_DELAY_S = 6.5;
/** Delay before a plucked olive begins regrowing as a bud on the bough (seconds). */
export const OLIVE_FRUIT_REGROW_DELAY_S = 1.9;
export const OLIVE_FRUIT_REGROW_GROW_S = 0.5;
/** Delay before a popped floating golden oil orb regrows in orbit (seconds). */
export const OLIVE_ORB_REGROW_DELAY_S = 2.0;
export const OLIVE_ORB_REGROW_GROW_S = 0.45;
export const OLIVE_MAX_BELLY_OLIVES = 6;
export const OLIVE_MAX_SURFACE_BEADS = 18;
export const OLIVE_INTERNAL_BUBBLE_COUNT = 24;
export const OLIVE_MAX_SPLASH_DROPS = 64;
export const OLIVE_MAX_LEAF_CONFETTI = 16;
export const OLIVE_OVERFLOW_RIVULET_COUNT = 6;

/**
 * Five floating golden oil drops distributed widely near the left and right edges of the
 * interactive `.hero-mascot` container so the central mascot silhouette stays airy and uncluttered.
 * Horizontal positions scale responsively to the container's visible width.
 * Format: [x, baseY, z, bobAmp, speed, phaseOffset, baseScale]
 */
export const OLIVE_ORB_SLOTS: ReadonlyArray<readonly [number, number, number, number, number, number, number]> = [
  [-3.45, 0.72, 0.22, 0.12, 0.88, 0.3, 1.08],
  [-2.75, -0.78, 0.26, 0.11, 0.94, 1.8, 1.0],
  [-3.55, -0.12, 0.18, 0.1, 0.82, 3.1, 0.92],
  [2.85, -0.82, 0.26, 0.11, 0.96, 4.2, 1.02],
  [3.48, 0.54, 0.22, 0.12, 0.86, 5.4, 1.08],
];

/**
 * Six natural overflow rivulet tracks cresting over the top edge of the mascot and running
 * gracefully down the curved front/side glass bevels (routed cleanly around the eyes & smile).
 * Format: [startX, meanderAmp, meanderFreq, startDelay, speed, thickness, phase]
 */
export const OLIVE_OVERFLOW_TRACKS: ReadonlyArray<
  readonly [number, number, number, number, number, number, number]
> = [
  [-0.76, 0.032, 4.8, 0.0, 0.96, 1.08, 0.4],
  [-0.56, 0.028, 5.4, 0.08, 1.04, 1.18, 1.7],
  [-0.39, 0.022, 5.2, 0.16, 0.9, 0.96, 2.9],
  [0.4, 0.022, 5.6, 0.12, 0.92, 0.96, 4.1],
  [0.57, 0.03, 5.0, 0.05, 1.06, 1.18, 5.2],
  [0.77, 0.032, 4.6, 0.1, 0.94, 1.06, 0.9],
];

const FACE_HALF_X = 0.46;
const FACE_MIN_Y = -0.46;
const FACE_MAX_Y = 0.29;
const PUNCH_BAND_Y = 0.54;
const MAX_RXY = 0.87;

export interface SurfaceBeadPoint {
  readonly x: number;
  readonly yLocal: number;
  readonly z: number;
}

/** True if `(x, yLocal)` lies inside the central face cutout or top binder punch-hole band. */
export function isInsideFaceSafeZone(x: number, yLocal: number): boolean {
  if (yLocal > PUNCH_BAND_Y) return true;
  return Math.abs(x) < FACE_HALF_X && yLocal > FACE_MIN_Y && yLocal < FACE_MAX_Y;
}

/**
 * Clamp a crystal-surface tap point onto the curved front bevel of the superellipsoid,
 * pushing center-face or punch-hole clicks cleanly to the nearest framing edge so the face
 * stays unobstructed.
 */
export function clampSurfaceBeadPoint(x: number, yLocal: number): SurfaceBeadPoint {
  let px = x;
  let py = Math.min(PUNCH_BAND_Y - 0.01, yLocal);

  if (Math.abs(px) < FACE_HALF_X && py > FACE_MIN_Y && py < FACE_MAX_Y) {
    const cx = 0;
    const cy = -0.085;
    let dx = px - cx;
    let dy = py - cy;
    if (Math.hypot(dx, dy) < 1e-4) {
      dx = 0.58;
      dy = -0.32;
    }
    const tx = Math.abs(dx) > 1e-5 ? (FACE_HALF_X + 0.045) / Math.abs(dx) : Infinity;
    const ty =
      dy > 1e-5
        ? (FACE_MAX_Y + 0.045 - cy) / dy
        : dy < -1e-5
          ? (FACE_MIN_Y - 0.045 - cy) / dy
          : Infinity;
    const t = Math.min(tx, ty);
    px = cx + dx * t;
    py = Math.min(PUNCH_BAND_Y - 0.01, cy + dy * t);
  }

  const rXY = Math.pow(Math.pow(Math.abs(px) / PAD_RX, PAD_P) + Math.pow(Math.abs(py) / PAD_RY, PAD_P), 1 / PAD_P);
  if (rXY > MAX_RXY) {
    const scale = MAX_RXY / rXY;
    px *= scale;
    py *= scale;
  }

  if (isInsideFaceSafeZone(px, py)) {
    px = px >= 0 ? Math.max(FACE_HALF_X + 0.04, px) : Math.min(-(FACE_HALF_X + 0.04), px);
    py = Math.min(PUNCH_BAND_Y - 0.02, py);
  }

  const z = superellipsoidZ(px, py);
  return { x: px, yLocal: py, z };
}

/** Pick an aesthetic golden-angle perimeter spot on the crystal bevel (for keyboard / edge clicks). */
export function selectPresetBeadSpot(index: number): SurfaceBeadPoint {
  const angle = index * 2.3999632 + 0.55;
  const rx = Math.cos(angle) * 0.68;
  const ry = Math.sin(angle) * 0.56 - 0.04;
  return clampSurfaceBeadPoint(rx, ry);
}

/** Pick a cycling bright yellow-gold olive oil color from the palette. */
export function nextOilColor(step: number): number {
  const len = OLIVE_OIL_PALETTE.length;
  const idx = ((Math.floor(step) % len) + len) % len;
  return OLIVE_OIL_PALETTE[idx] ?? 0xffd41c;
}

/**
 * Map harvest charge (`0..threshold`) to the vessel's target liquid gold fill level (`baseFill..1.0`).
 * Nearly linear progression so every single gulp/olive visibly climbs the mascot's glass belly.
 */
export function evaluateOilFillLevel(
  charge: number,
  threshold = OLIVE_HARVEST_THRESHOLD,
  baseFill = OLIVE_BASE_FILL,
): number {
  const safeThreshold = Math.max(1, threshold);
  const clampedBase = Math.max(0.05, Math.min(0.85, baseFill));
  const u = Math.max(0, Math.min(1, charge / safeThreshold));
  const eased = 1 - Math.pow(1 - u, 1.1);
  return clampedBase + (1 - clampedBase) * eased;
}

export interface HarvestChargeResult {
  readonly nextCharge: number;
  readonly triggeredHarvest: boolean;
  readonly normalized: number;
}

/** Advance harvest energy and detect the 100% Natural Golden Oil Overflow climax. */
export function advanceHarvestCharge(
  charge: number,
  delta: number,
  threshold = OLIVE_HARVEST_THRESHOLD,
): HarvestChargeResult {
  const safeThreshold = Math.max(1, threshold);
  const combined = Math.max(0, charge + delta);
  if (combined >= safeThreshold) {
    return {
      nextCharge: 0,
      triggeredHarvest: true,
      normalized: 1,
    };
  }
  return {
    nextCharge: combined,
    triggeredHarvest: false,
    normalized: combined / safeThreshold,
  };
}

export interface CruetPourSample {
  readonly active: boolean;
  readonly headT: number;
  readonly tailT: number;
  readonly cruetTilt: number;
  readonly splashWeight: number;
  readonly spoutGlow: number;
  readonly mouthOpen: number;
}

/** Smooth Tuscan cruet mouth-pour curve: bottle tilts in, silky oil arcs into open mouth, lifts cleanly. */
export function evaluateCruetPour(ageSec: number, durationSec = OLIVE_POUR_DURATION_S): CruetPourSample {
  if (ageSec < 0 || ageSec >= durationSec) {
    return { active: false, headT: 0, tailT: 0, cruetTilt: 0, splashWeight: 0, spoutGlow: 0, mouthOpen: 0 };
  }
  const u = ageSec / Math.max(0.08, durationSec);

  const headT = Math.min(1, u / 0.22);
  const tailT = u <= 0.72 ? 0 : Math.min(1, (u - 0.72) / 0.24);

  let cruetTilt: number;
  if (u < 0.16) {
    const k = u / 0.16;
    cruetTilt = 1 - Math.pow(1 - k, 3);
  } else if (u < 0.74) {
    cruetTilt = 1;
  } else {
    const k = (u - 0.74) / 0.26;
    cruetTilt = Math.max(0, 1 - k * k);
  }

  const splashU = u <= 0.2 ? 0 : Math.min(1, (u - 0.2) / 0.76);
  const splashWeight = splashU > 0 ? Math.sin(splashU * Math.PI) : 0;
  const spoutGlow = Math.sin(u * Math.PI);

  let mouthOpen: number;
  if (u < 0.14) {
    mouthOpen = u / 0.14;
  } else if (u < 0.84) {
    mouthOpen = 1;
  } else {
    mouthOpen = Math.max(0, 1 - (u - 0.84) / 0.16);
  }

  return {
    active: true,
    headT,
    tailT,
    cruetTilt,
    splashWeight,
    spoutGlow,
    mouthOpen,
  };
}

export type HarvestPhase = "idle" | "brim" | "overflow" | "drain";

export interface HarvestClimaxSample {
  readonly active: boolean;
  readonly phase: HarvestPhase;
  /** Master celebration glow envelope (0..1). */
  readonly intensity: number;
  /** Target liquid fill inside the vessel (brims to 1.0, then visibly drains as oil runs down the outside!). */
  readonly fillOverride: number;
  /** Normalized progress of the viscous golden oil rivulets flowing down the glass (`0..1`). */
  readonly flowProgress: number;
  /** Warm Tuscan sunbeam glow weight (0..1). */
  readonly sunGlow: number;
  /** Gentle internal bubble shimmer boost. */
  readonly swirlBoost: number;
}

/**
 * 3-phase natural liquid overflow climax (3.6 s):
 * - `brim` (0..0.14): golden oil swells right up to 100% and crests over the top glass rim.
 * - `overflow` (0.14..0.76): viscous golden oil rivulets naturally run down the curved glass
 *   sides and front bevel, dripping off the bottom while the internal level gradually drains.
 * - `drain` (0.76..1.0): last golden beads slide off the bottom rim and the internal pool settles to rest.
 */
export function evaluateHarvestClimax(
  ageSec: number,
  durationSec = OLIVE_HARVEST_DURATION_S,
  baseFill = OLIVE_BASE_FILL,
): HarvestClimaxSample {
  if (ageSec < 0 || ageSec >= durationSec) {
    return {
      active: false,
      phase: "idle",
      intensity: 0,
      fillOverride: baseFill,
      flowProgress: 0,
      sunGlow: 0,
      swirlBoost: 0,
    };
  }
  const u = ageSec / Math.max(0.2, durationSec);

  if (u < 0.14) {
    const k = u / 0.14;
    const ease = 1 - Math.pow(1 - k, 2.4);
    return {
      active: true,
      phase: "brim",
      intensity: 0.4 + 0.55 * ease,
      fillOverride: 0.92 + 0.08 * ease,
      flowProgress: 0.06 * ease,
      sunGlow: 0.4 + 0.5 * ease,
      swirlBoost: 1.4 * ease,
    };
  }

  if (u < 0.76) {
    const k = (u - 0.14) / 0.62;
    // Internal oil visibly drains from 1.0 -> 0.42 as the golden rivulets pour down the outside!
    const drainEase = k * k * (3 - 2 * k);
    const fillOverride = 1.0 - (1.0 - 0.4) * drainEase;
    return {
      active: true,
      phase: "overflow",
      intensity: 0.95 - k * 0.2,
      fillOverride,
      flowProgress: 0.06 + k * 0.74,
      sunGlow: 0.92 - k * 0.25,
      swirlBoost: 1.5 * (1 - k * 0.4),
    };
  }

  const k = (u - 0.76) / 0.24;
  const ease = k * k * (3 - 2 * k);
  return {
    active: true,
    phase: "drain",
    intensity: Math.max(0, 0.75 * Math.pow(1 - k, 1.8)),
    fillOverride: 0.4 - (0.4 - baseFill) * ease,
    flowProgress: 0.8 + k * 0.2,
    sunGlow: Math.max(0, 0.67 * Math.pow(1 - k, 1.8)),
    swirlBoost: Math.max(0, 0.9 * (1 - k)),
  };
}

export interface OverflowRivuletSample {
  readonly visible: boolean;
  /** Top edge of the oil stream on the pad (`yLocal`, starts cleanly below the binder rings). */
  readonly tailY: number;
  /** Leading rounded droplet head of the oil stream (`yLocal`, flows from shoulder `+0.66` down to `-0.84`). */
  readonly headY: number;
  /** Thickness scale (`0..1`) as the stream swells and thins out naturally. */
  readonly thicknessScale: number;
  /** True when the leading heavy drop reaches the bottom rim to detach a falling drop. */
  readonly atBottomRim: boolean;
}

/**
 * Evaluate the viscous gravity flow of one golden oil rivulet running naturally down the mascot's
 * curved crystal surface during the overflow climax. Starts cleanly below the binder rings (`+0.66`).
 */
export function evaluateOverflowRivulet(
  flowProgress: number,
  startDelay: number,
  speed: number,
): OverflowRivuletSample {
  const localT = (flowProgress - startDelay) * speed;
  if (localT <= 0 || localT >= 1.12) {
    return { visible: false, tailY: 0.66, headY: 0.66, thicknessScale: 0, atBottomRim: false };
  }
  const topY = 0.66;
  const bottomY = -0.84;
  const span = topY - bottomY;

  const headU = Math.min(1, Math.pow(Math.min(1, localT / 0.66), 1.25));
  const tailU = localT <= 0.44 ? 0 : Math.min(1, (localT - 0.44) / 0.62);

  const headY = topY - headU * span;
  const tailY = topY - tailU * span;
  if (tailY - headY < 0.04) {
    return { visible: false, tailY, headY, thicknessScale: 0, atBottomRim: false };
  }

  const fadeIn = Math.min(1, localT / 0.14);
  const fadeOut = tailU > 0.72 ? Math.max(0, 1 - (tailU - 0.72) / 0.28) : 1;
  return {
    visible: true,
    tailY,
    headY,
    thicknessScale: fadeIn * fadeOut,
    atBottomRim: headU >= 0.94 && tailU < 0.78,
  };
}

export interface RegrowSample {
  readonly ready: boolean;
  readonly scale: number;
}

/** Smooth elastic regrowth curve shared by plucked olives and popped floating oil orbs. */
export function evaluateRegrow(ageSec: number, delaySec: number, growDurationSec: number): RegrowSample {
  if (ageSec < delaySec) {
    return { ready: false, scale: 0 };
  }
  const growAge = ageSec - delaySec;
  if (growAge >= growDurationSec) {
    return { ready: true, scale: 1 };
  }
  const u = growAge / Math.max(0.05, growDurationSec);
  const ease = 1 - Math.pow(1 - u, 3);
  const overshoot = Math.sin(u * Math.PI) * 0.18;
  return {
    ready: false,
    scale: Math.max(0, ease + overshoot),
  };
}

export interface OrbMagnetSample {
  readonly fx: number;
  readonly fy: number;
  readonly proximity: number;
}

/**
 * Viscous zero-G liquid-gold attraction + swirl around the pointer for floating oil orbs.
 * Nearby orbs drift gently toward the pointer's wake and stretch organically along their velocity.
 */
export function evaluateOrbMagnetForce(
  orbX: number,
  orbY: number,
  cursorX: number,
  cursorY: number,
  cursorVx: number,
  cursorVy: number,
  radius: number,
): OrbMagnetSample {
  if (radius <= 1e-4) return { fx: 0, fy: 0, proximity: 0 };
  const dx = cursorX - orbX;
  const dy = cursorY - orbY;
  const distSq = dx * dx + dy * dy;
  const invR2 = 1 / (radius * radius);
  const proximity = Math.exp(-distSq * invR2 * 2.1);
  if (proximity < 0.02) return { fx: 0, fy: 0, proximity: 0 };

  const dist = Math.sqrt(distSq) + 0.12;
  const pull = proximity * 1.45;
  const clampedVx = Math.max(-5.5, Math.min(5.5, cursorVx));
  const clampedVy = Math.max(-5.5, Math.min(5.5, cursorVy));
  const swirlX = (-dy / dist) * (clampedVx * 0.16 + clampedVy * 0.16) * proximity;
  const swirlY = (dx / dist) * (clampedVx * 0.16 + clampedVy * 0.16) * proximity;

  return {
    fx: (dx / dist) * pull + clampedVx * proximity * 0.85 + swirlX,
    fy: (dy / dist) * pull + clampedVy * proximity * 0.85 + swirlY,
    proximity,
  };
}

export interface SlidingBeadStep {
  readonly yLocal: number;
  readonly vy: number;
  readonly reachedBottom: boolean;
}

/**
 * Viscous gravity slide for a glossy golden oil bead gliding down the curved crystal glass.
 * Combines gentle downward acceleration with syrupy surface-tension drag.
 */
export function computeSlidingBeadStep(yLocal: number, vy: number, dt: number, minY = -0.76): SlidingBeadStep {
  const safeDt = Math.max(0, Math.min(0.05, dt));
  const nextVy = (vy - 0.18 * safeDt) * Math.exp(-1.55 * safeDt);
  const nextY = yLocal + nextVy * safeDt;
  if (nextY <= minY) {
    return { yLocal: minY, vy: 0, reachedBottom: true };
  }
  return { yLocal: nextY, vy: nextVy, reachedBottom: false };
}

export interface LeafSwaySample {
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
}

/**
 * Smooth, phase-continuous Mediterranean breeze sway for olive leaves.
 * Driven strictly by an accumulated `leafClock` so leaves sway lazily and organically
 * without ever jittering or phase-jumping.
 */
export function evaluateLeafSway(leafClock: number, phase: number, breezeBoost: number): LeafSwaySample {
  const amp = 1 + Math.max(0, Math.min(1.2, breezeBoost)) * 0.4;
  const primary = Math.sin(leafClock * 1.05 + phase) * 0.026 * amp;
  const secondary = Math.sin(leafClock * 0.62 + phase * 1.7) * 0.013 * amp;
  const twist = Math.cos(leafClock * 0.84 + phase * 1.3) * 0.02 * amp;
  return {
    rx: (primary + secondary) * 0.45,
    ry: twist,
    rz: primary + secondary,
  };
}

export interface BellyOlivePose {
  readonly x: number;
  readonly yLocal: number;
  readonly z: number;
  readonly tiltZ: number;
}

/**
 * Evaluate the implicit superellipsoid function `F(x, y, z) <= 1` for `(rx, ry, rz)`.
 */
export function evaluateSuperellipsoidField(
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
): number {
  const gx = Math.abs(x) / rx;
  const gy = Math.abs(y) / ry;
  const gz = Math.abs(z) / rz;
  const rXY = Math.pow(Math.pow(gx, PAD_P) + Math.pow(gy, PAD_P), 1 / PAD_P);
  return Math.pow(rXY, PAD_Q) + Math.pow(gz, PAD_Q);
}

/**
 * Clamp a point `q = (qx, qy, qz)` on an arbitrary 3D liquid plane strictly inside the inner
 * superellipsoid `(rx, ry, rz)` by shrinking it along the in-plane segment from an interior
 * reference point `c = (cx, cy, cz)` lying on the same gravity-leveled plane.
 * Returns interpolation factor `s ∈ [0, 1]` such that `c + s * (q - c)` stays both on the exact
 * gravity plane AND strictly inside the crystal shell at any 3D orientation (including upside-down!).
 */
export function clampSegmentInsideSuperellipsoid(
  cx: number,
  cy: number,
  cz: number,
  qx: number,
  qy: number,
  qz: number,
  rx: number,
  ry: number,
  rz: number,
): number {
  if (evaluateSuperellipsoidField(qx, qy, qz, rx, ry, rz) <= 1) return 1;
  let lo = 0;
  let hi = 1;
  const dx = qx - cx;
  const dy = qy - cy;
  const dz = qz - cz;
  for (let i = 0; i < 6; i++) {
    const mid = (lo + hi) * 0.5;
    if (evaluateSuperellipsoidField(cx + dx * mid, cy + dy * mid, cz + dz * mid, rx, ry, rz) <= 1) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Compute the buoyant 3D pose of a swallowed olive floating STRICTLY INSIDE the crystal glass
 * along an arbitrary gravity-aligned local up vector `(ux, uy, uz)` — so flipping the mascot
 * sideways or upside-down naturally flows the floating olives to the new bottom with the oil!
 */
export function evaluateBellyOlivePose(
  laneX: number,
  depthBias: number,
  phase: number,
  floatClock: number,
  fillLevel: number,
  sloshX: number,
  swirlPhase: number,
  oilRx: number,
  oilRy: number,
  oilRz: number,
  upX = 0,
  upY = 1,
  upZ = 0,
): BellyOlivePose {
  const clampedFill = Math.max(0.08, Math.min(1, fillLevel));
  const upLen = Math.hypot(upX, upY, upZ) || 1;
  const ux = upX / upLen;
  const uy = upY / upLen;
  const uz = upZ / upLen;

  // Orthonormal lateral axis perpendicular to `u` (keeps left-right lane separation natural when upright or inverted)
  let t1x = uy;
  let t1y = -ux;
  let t1z = 0;
  const t1Len = Math.hypot(t1x, t1y, t1z);
  if (t1Len > 1e-4) {
    t1x /= t1Len;
    t1y /= t1Len;
  } else {
    t1x = 1;
    t1y = 0;
    t1z = 0;
  }

  // Approximate vessel extent along `u` and target height along gravity
  const halfExtent = Math.hypot(ux * oilRx, uy * oilRy, uz * oilRz) * 0.92;
  const waterlineH = -halfExtent + clampedFill * (halfExtent * 2);
  const bob = Math.sin(floatClock * 1.45 + phase) * 0.028;
  const drift = Math.sin(floatClock * 0.78 + phase * 1.4 + swirlPhase) * 0.055 - sloshX * 0.06;

  const h = Math.max(-halfExtent * 0.76, Math.min(halfExtent * 0.7, waterlineH - 0.1 - depthBias * 0.16 + bob));
  const lateral = Math.max(-oilRx * 0.52, Math.min(oilRx * 0.52, laneX + drift));

  let x = ux * h + t1x * lateral;
  let yLocal = uy * h + t1y * lateral;
  // Keep cleanly inside central crystal bounds
  x = Math.max(-oilRx * 0.56, Math.min(oilRx * 0.56, x));
  yLocal = Math.max(-oilRy * 0.64, Math.min(oilRy * 0.6, yLocal));

  // Guarantee the entire olive mesh (half-thickness ~0.057) stays strictly BEHIND the front glass surface!
  const frontGlassZ = superellipsoidZ(x, yLocal);
  const maxSafeCenterZ = Math.max(0.14, frontGlassZ - 0.088);
  const z = Math.min(maxSafeCenterZ, oilRz + 0.02);

  return {
    x,
    yLocal,
    z,
    tiltZ: Math.sin(floatClock * 1.15 + phase) * 0.22 - sloshX * 0.3,
  };
}

/**
 * Compute the exact radial shrink factor `s ∈ (0, 1]` that keeps `(s * x, y, s * z)` strictly inside
 * the inner superellipsoid `(rx, ry, rz)` at height `y`. Used to cap the sloshing 3D golden oil volume
 * with zero protrusion through the curved crystal bevel at every fill level and tilt angle.
 */
export function clampInsideSuperellipsoidXZ(
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
): number {
  const hy = Math.min(0.996, Math.abs(y) / ry);
  const gx = Math.abs(x) / rx;
  const gz = Math.abs(z) / rz;
  const hyP = Math.pow(hy, PAD_P);
  const evalAt = (s: number) => {
    const rXY = Math.pow(Math.pow(s * gx, PAD_P) + hyP, 1 / PAD_P);
    return Math.pow(rXY, PAD_Q) + Math.pow(s * gz, PAD_Q);
  };
  if (evalAt(1) <= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 6; i++) {
    const mid = (lo + hi) * 0.5;
    if (evalAt(mid) <= 1) lo = mid;
    else hi = mid;
  }
  return Math.max(0.02, lo);
}
