import { PAD_RX, PAD_RY, superellipsoidZ } from "../math";

/** Authentic Japanese sakura palette tuned to `blossom.css` rose-quartz & spring tones. */
export const SAKURA_PETAL_PALETTE: ReadonlyArray<number> = [
  0xffe6f0, // snow-pale sakura
  0xffb5d0, // classic Somei-Yoshino pink
  0xf282ae, // blush rose petal
  0xffe2b5, // golden hanami petal
];

export const SAKURA_BLOOM_PALETTE: ReadonlyArray<number> = [
  0xffc7dc, // soft sakura blush
  0xffa3c6, // vibrant cherry blossom
  0xffe0ec, // pearl white-pink
  0xf78bb7, // deep spring rose
];

export const SAKURA_MANKAI_CLICKS = 5;
export const SAKURA_COMBO_WINDOW_MS = 3800;
export const SAKURA_FUBUKI_DURATION_S = 2.8;
export const SAKURA_IDLE_BREEZE_DELAY_S = 5.0;
export const SAKURA_MAX_WIND_PETALS = 72;
export const SAKURA_AMBIENT_PETAL_COUNT = 10;
export const SAKURA_MAX_SURFACE_BLOOMS = 32;
export const SAKURA_BRANCH_BUD_COUNT = 5;

const FACE_HALF_X = 0.46;
const FACE_MIN_Y = -0.45;
const FACE_MAX_Y = 0.28;
const PUNCH_BAND_Y = 0.54;
const MAX_RXY = 0.88;

export interface SurfacePoint {
  readonly x: number;
  readonly yLocal: number;
  readonly z: number;
}

export interface WindForceSample {
  readonly fx: number;
  readonly fy: number;
  readonly fz: number;
  readonly torque: number;
}

export interface ComboStepResult {
  readonly level: number;
  readonly triggeredFubuki: boolean;
}

/** True if `(x, yLocal)` lies inside the central face cutout or top binder punch-hole band. */
export function isInsideFaceSafeZone(x: number, yLocal: number): boolean {
  if (yLocal > PUNCH_BAND_Y) return true;
  return Math.abs(x) < FACE_HALF_X && yLocal > FACE_MIN_Y && yLocal < FACE_MAX_Y;
}

/**
 * Project a desired crystal click `(x, yLocal)` onto a clean front-bevel point on the superellipsoid,
 * smoothly pushing points inside the face or punch-hole zone out to the nearest framing edge.
 */
export function clampSurfaceBloomPoint(x: number, yLocal: number): SurfacePoint {
  let px = x;
  let py = Math.min(PUNCH_BAND_Y, yLocal);

  if (Math.abs(px) < FACE_HALF_X && py > FACE_MIN_Y && py < FACE_MAX_Y) {
    // Push radially outward from the face center (0, -0.08) to the nearest safe frame boundary.
    const cx = 0;
    const cy = -0.085;
    let dx = px - cx;
    let dy = py - cy;
    if (Math.hypot(dx, dy) < 1e-4) {
      dx = 0.56;
      dy = -0.35;
    }
    const tx = Math.abs(dx) > 1e-5 ? (FACE_HALF_X + 0.05) / Math.abs(dx) : Infinity;
    const ty =
      dy > 1e-5
        ? (FACE_MAX_Y + 0.05 - cy) / dy
        : dy < -1e-5
          ? (FACE_MIN_Y - 0.05 - cy) / dy
          : Infinity;
    const t = Math.min(tx, ty);
    px = cx + dx * t;
    py = Math.min(PUNCH_BAND_Y, cy + dy * t);
  }

  // Keep cleanly inside the curved front squircle bevel so blossoms never hang past the rim.
  const rXY = Math.pow(Math.pow(Math.abs(px) / PAD_RX, 5) + Math.pow(Math.abs(py) / PAD_RY, 5), 0.2);
  if (rXY > MAX_RXY) {
    const scale = MAX_RXY / rXY;
    px *= scale;
    py *= scale;
  }

  // Final guard if rim clamp nudged back into the face box (e.g. near top corners).
  if (isInsideFaceSafeZone(px, py)) {
    px = px >= 0 ? Math.max(FACE_HALF_X + 0.04, px) : Math.min(-(FACE_HALF_X + 0.04), px);
    py = Math.min(PUNCH_BAND_Y - 0.02, py);
  }

  const z = superellipsoidZ(px, py);
  return { x: px, yLocal: py, z };
}

/** Pick an aesthetic golden-angle perimeter spot around the crystal frame (for keyboard / off-body clicks). */
export function selectPresetBloomSpot(index: number): SurfacePoint {
  const angle = index * 2.3999632 + 0.42;
  const rx = Math.cos(angle) * 0.68;
  const ry = Math.sin(angle) * 0.62 - 0.06;
  return clampSurfaceBloomPoint(rx, ry);
}

/**
 * Evaluate how open each of the 5 branch buds should be (`0` tight bud -> `1` full blossom).
 * Bud `0` is the permanent crown flower (always open); buds `1..4` unfurl progressively with `bloomStage`.
 */
export function evaluateBranchBudOpen(budIndex: number, bloomStage: number, fubukiActive: boolean): number {
  if (budIndex <= 0) return 1;
  if (fubukiActive) return 1;
  const clamped = Math.max(0, Math.min(SAKURA_BRANCH_BUD_COUNT - 1, bloomStage));
  if (clamped >= budIndex) return 1;
  if (clamped > budIndex - 1) return Math.max(0.14, clamped - (budIndex - 1));
  return 0.14;
}

/**
 * Elastic pop-open scale curve for a freshly bloomed 3D sakura flower on the crystal (`0 -> ~1.16 -> 1.0`).
 */
export function evaluateBloomPopScale(ageS: number): number {
  if (ageS <= 0) return 0;
  if (ageS >= 0.55) return 1;
  const u = ageS / 0.55;
  const damp = Math.exp(-5.4 * u);
  const osc = Math.cos(u * Math.PI * 2.15);
  return Math.max(0, 1 - damp * osc);
}

/**
 * Advance the Mankai (Full Bloom) click combo counter. Reaching `SAKURA_MANKAI_CLICKS`
 * triggers a celebratory *Sakura Fubuki* cherry-blossom blizzard.
 */
export function advanceComboState(currentLevel: number, nowMs: number, lastClickMs: number): ComboStepResult {
  const withinWindow = lastClickMs > 0 && nowMs - lastClickMs <= SAKURA_COMBO_WINDOW_MS;
  const next = withinWindow ? currentLevel + 1 : 1;
  if (next >= SAKURA_MANKAI_CLICKS) {
    return { level: SAKURA_MANKAI_CLICKS, triggeredFubuki: true };
  }
  return { level: next, triggeredFubuki: false };
}

/**
 * Compute smooth aerodynamic cursor-wake wind force on a 3D petal near the pointer.
 * Combines directional draft along cursor velocity + gentle swirl lift so sweeping the pointer
 * feels like brushing a hand through floating cherry-blossom petals.
 */
export function computeCursorWindForce(
  petalX: number,
  petalY: number,
  cursorX: number,
  cursorY: number,
  cursorVx: number,
  cursorVy: number,
  radius: number,
): WindForceSample {
  if (radius <= 1e-4) return { fx: 0, fy: 0, fz: 0, torque: 0 };
  const speed = Math.hypot(cursorVx, cursorVy);
  if (speed < 0.04) return { fx: 0, fy: 0, fz: 0, torque: 0 };

  const dx = petalX - cursorX;
  const dy = petalY - cursorY;
  const distSq = dx * dx + dy * dy;
  const invR2 = 1 / (radius * radius);
  const falloff = Math.exp(-distSq * invR2 * 1.85);
  if (falloff < 0.015) return { fx: 0, fy: 0, fz: 0, torque: 0 };

  const clampedSpeed = Math.min(8.5, speed);
  const scale = (clampedSpeed / speed) * falloff;
  // Cross-product sign creates a subtle wing-tip swirl around the pointer path
  const dist = Math.sqrt(distSq) + 0.14;
  const swirlX = (-dy / dist) * clampedSpeed * 0.24 * falloff;
  const swirlY = (dx / dist) * clampedSpeed * 0.24 * falloff;

  const fx = cursorVx * scale * 0.92 + swirlX;
  const fy = cursorVy * scale * 0.92 + swirlY + falloff * clampedSpeed * 0.08;
  const fz = ((dx * cursorVy - dy * cursorVx) / (dist * 3.5)) * falloff;
  const torque = ((dx * cursorVy - dy * cursorVx) / dist) * falloff * 1.4;

  return { fx, fy, fz, torque };
}
