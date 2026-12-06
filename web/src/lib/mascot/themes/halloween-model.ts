import { PAD_Y } from "../math";

/** Halloween high-voltage & ghostly ectoplasm accent palette (mirrors `halloween.css`). */
export const HALLOWEEN_ARC_PALETTE: ReadonlyArray<number> = [
  0x9bff4d, // acid slime green
  0xc27dff, // electric violet
  0xff8c2b, // jack-o'-lantern ember orange
  0x6ef7b2, // ghostly ectoplasm mint
  0xe85ca8, // zombie plasma magenta
];

export type HalloweenHitZone = "bolt_left" | "bolt_right" | "stitches" | "face" | "body";
export type VoltageSource = HalloweenHitZone | "ghost_burn";

export const HALLOWEEN_OVERCHARGE_VOLTAGE = 7;
export const HALLOWEEN_OVERCHARGE_DURATION_S = 1.95;
export const HALLOWEEN_VOLTAGE_DECAY_WINDOW_S = 4.2;
export const HALLOWEEN_XRAY_DURATION_S = 0.48;
export const HALLOWEEN_SELF_ZAP_DURATION_S = 1.85;
export const HALLOWEEN_MAX_GHOSTS = 5;
export const HALLOWEEN_GHOST_BURN_TIME_S = 0.26;
export const HALLOWEEN_GHOST_COOL_RATE = 1.45;
export const HALLOWEEN_GHOST_HIT_RADIUS = 0.3;
export const HALLOWEEN_BEAM_HIT_RADIUS = 0.22;

export const GHOST_ARENA_MAX_X = 2.72;
export const GHOST_ARENA_MIN_Y = -0.94;
export const GHOST_ARENA_MAX_Y = 0.96;

export interface Point3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Point2Like {
  readonly x: number;
  readonly y: number;
}

export interface VoltageStepResult {
  readonly nextVoltage: number;
  readonly triggeredOvercharge: boolean;
  readonly chargeDelta: number;
}

export interface XRayFlashSample {
  readonly active: boolean;
  readonly opacity: number;
  readonly scale: number;
  readonly pulse: number;
}

export interface GhostKinematics {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly jukeSign: number;
}

export interface GhostSteeringResult extends GhostKinematics {
  readonly panic: number;
}

export interface GhostBurnResult {
  readonly burnProgress: number;
  readonly vaporized: boolean;
}

export interface SelfZapReactionSample {
  readonly active: boolean;
  readonly blushIntensity: number;
  readonly cheekScale: number;
  readonly steamRate: number;
  readonly shiverAmp: number;
  readonly crossEyes: number;
}

/** 5 spacious patrol home anchors flanking Frankenstein across the widened interactive stage. */
export const GHOST_HOME_SPOTS: ReadonlyArray<Point3Like> = [
  { x: -2.18, y: 0.46, z: 0.26 },
  { x: 2.2, y: 0.42, z: 0.26 },
  { x: -1.86, y: -0.54, z: 0.3 },
  { x: 1.9, y: -0.5, z: 0.28 },
  { x: 1.54, y: 0.8, z: 0.22 },
];

/** Cycle deterministically through Halloween's electric colors. */
export function nextHalloweenColor(step: number): number {
  const len = HALLOWEEN_ARC_PALETTE.length;
  const idx = ((Math.floor(step) % len) + len) % len;
  return HALLOWEEN_ARC_PALETTE[idx] ?? 0x9bff4d;
}

/** Classify a local hit point on `spinPivot` into an interactive zone of the Frankenstein Zombie mascot. */
export function classifyHalloweenHit(localX: number, localY: number): HalloweenHitZone {
  const boltY = PAD_Y - 0.3;
  if (localX <= -0.78 && Math.abs(localY - boltY) <= 0.34) {
    return "bolt_left";
  }
  if (localX >= 0.78 && Math.abs(localY - boltY) <= 0.34) {
    return "bolt_right";
  }
  const yLocal = localY - PAD_Y;
  if (localX >= 0.16 && localX <= 0.68 && yLocal >= 0.12 && yLocal <= 0.48) {
    return "stitches";
  }
  if (Math.abs(localX) <= 0.46 && yLocal >= -0.44 && yLocal <= 0.24) {
    return "face";
  }
  return "body";
}

/** Advance Frankenstein's Tesla voltage meter; bolts and burned ghosts add double charge. */
export function evaluateVoltageStep(currentVoltage: number, source: VoltageSource): VoltageStepResult {
  const chargeDelta = source === "bolt_left" || source === "bolt_right" || source === "ghost_burn" ? 2 : 1;
  const total = Math.max(0, currentVoltage) + chargeDelta;
  if (total >= HALLOWEEN_OVERCHARGE_VOLTAGE) {
    return { nextVoltage: 0, triggeredOvercharge: true, chargeDelta };
  }
  return { nextVoltage: total, triggeredOvercharge: false, chargeDelta };
}

function hashSigned(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return (s - Math.floor(s)) * 2 - 1;
}

/**
 * Generate a deterministic jagged 3D lightning polyline between `start` and `end`.
 * Intermediate points arch upward by `arcLift` and jitter perpendicularly, fading cleanly to 0 at both endpoints.
 */
export function sampleLightningPath(
  start: Point3Like,
  end: Point3Like,
  segments: number,
  seed: number,
  jitterAmp: number,
  arcLift = 0,
): Point3Like[] {
  const count = Math.max(2, Math.floor(segments));
  const out: Point3Like[] = [{ x: start.x, y: start.y, z: start.z }];

  for (let i = 1; i < count; i++) {
    const u = i / count;
    const envelope = Math.sin(u * Math.PI);
    const bx = start.x + (end.x - start.x) * u;
    const by = start.y + (end.y - start.y) * u + envelope * arcLift;
    const bz = start.z + (end.z - start.z) * u + envelope * arcLift * 0.28;

    const jx = hashSigned(seed * 13.7 + i * 3.1) * jitterAmp * envelope;
    const jy = hashSigned(seed * 29.3 + i * 5.7) * jitterAmp * envelope;
    const jz = hashSigned(seed * 41.9 + i * 7.3) * jitterAmp * 0.75 * envelope;

    out.push({ x: bx + jx, y: by + jy, z: bz + jz });
  }
  out.push({ x: end.x, y: end.y, z: end.z });
  return out;
}

/**
 * Sample cartoon electrocution X-ray skull flicker inside the translucent zombie crystal.
 * Uses 3 distinct cartoon pulse peaks and cleanly settles to inactive after `durationS`.
 */
export function evaluateXRayFlash(elapsedS: number, durationS = HALLOWEEN_XRAY_DURATION_S): XRayFlashSample {
  if (elapsedS < 0 || durationS <= 0 || elapsedS >= durationS) {
    return { active: false, opacity: 0, scale: 0.86, pulse: 0 };
  }
  const u = elapsedS / durationS;
  const fadeOut = u > 0.7 ? Math.max(0, 1 - (u - 0.7) / 0.3) : 1;
  const wave = 0.55 + 0.45 * Math.abs(Math.sin(u * Math.PI * 3));
  const opacity = Math.min(0.95, wave * fadeOut);
  const scale = 0.94 + 0.1 * wave;
  return { active: true, opacity, scale, pulse: wave };
}

/** Shortest 2D distance from point `(px, py)` to line segment `(ax, ay) -> (bx, by)`. */
export function pointToSegmentDistance2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-8) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Smooth, velocity-integrated ghost steering:
 * - Calmly patrols around `home` with a gentle float drift when the cursor is far.
 * - Actively weaves and dashes away with curved tangential jukes when the Tesla cursor closes in.
 * - Softly repels from arena borders and Frankenstein's central body so ghosts never jitter or block the face.
 */
export function stepGhostSteering(
  state: GhostKinematics,
  home: Point2Like,
  cursor: Point2Like | null,
  dt: number,
  driftPhase: number,
): GhostSteeringResult {
  const clampedDt = Math.min(0.05, Math.max(0.001, dt));
  let { x, y, vx, vy, jukeSign } = state;

  // Gentle organic patrol target around home spot
  const patrolX = home.x + Math.sin(driftPhase * 0.72) * 0.24;
  const patrolY = home.y + Math.cos(driftPhase * 0.96) * 0.18;

  let ax = (patrolX - x) * 2.4;
  let ay = (patrolY - y) * 2.6;
  let panic = 0;

  if (cursor) {
    const dx = x - cursor.x;
    const dy = y - cursor.y;
    const dist = Math.hypot(dx, dy);
    const awareness = 1.24;
    if (dist < awareness) {
      panic = Math.min(1, Math.pow(1 - dist / awareness, 0.75));
      const invD = dist > 1e-4 ? 1 / dist : 1;
      const nx = dist > 1e-4 ? dx * invD : jukeSign;
      const ny = dist > 1e-4 ? dy * invD : 0.4;

      // Flip juke direction softly when pressed against an arena edge so the ghost tries to slip past!
      if (Math.abs(x) > GHOST_ARENA_MAX_X - 0.35 || y > GHOST_ARENA_MAX_Y - 0.2 || y < GHOST_ARENA_MIN_Y + 0.2) {
        if (Math.sin(driftPhase * 2.7) > 0.65) {
          jukeSign = -jukeSign;
        }
      }

      // Tangential perpendicular vector for tricky curved dodging
      const tx = -ny * jukeSign;
      const ty = nx * jukeSign;

      const fleeStrength = 10.8 * panic;
      const jukeStrength = 5.8 * panic;
      ax += nx * fleeStrength + tx * jukeStrength;
      ay += ny * fleeStrength + ty * jukeStrength;
    }
  }

  // Soft boundary containment inside the widened interactive arena
  if (x > GHOST_ARENA_MAX_X - 0.28) ax -= (x - (GHOST_ARENA_MAX_X - 0.28)) * 18;
  if (x < -(GHOST_ARENA_MAX_X - 0.28)) ax -= (x + (GHOST_ARENA_MAX_X - 0.28)) * 18;
  if (y > GHOST_ARENA_MAX_Y - 0.18) ay -= (y - (GHOST_ARENA_MAX_Y - 0.18)) * 18;
  if (y < GHOST_ARENA_MIN_Y + 0.18) ay -= (y - (GHOST_ARENA_MIN_Y + 0.18)) * 18;

  // Keep ghosts cleanly outside Frankenstein's silhouette so they never cross over his face
  const bodyRx = 1.26;
  const bodyRy = 1.14;
  const relY = y - PAD_Y;
  const bodyNorm = Math.hypot(x / bodyRx, relY / bodyRy);
  if (bodyNorm < 1.08) {
    const push = (1.08 - bodyNorm) * 26;
    const bx = bodyNorm > 1e-4 ? x / bodyRx / bodyNorm : jukeSign;
    const by = bodyNorm > 1e-4 ? relY / bodyRy / bodyNorm : 0.2;
    ax += bx * push;
    ay += by * push;
  }

  // Integrate velocity with smooth damping & realistic speed limit (zero sudden teleport jumps)
  const damp = Math.exp(-(panic > 0.15 ? 3.2 : 4.2) * clampedDt);
  vx = (vx + ax * clampedDt) * damp;
  vy = (vy + ay * clampedDt) * damp;

  const maxSpeed = 1.55 + panic * 1.9;
  const speed = Math.hypot(vx, vy);
  if (speed > maxSpeed) {
    const scale = maxSpeed / speed;
    vx *= scale;
    vy *= scale;
  }

  x = Math.max(-GHOST_ARENA_MAX_X, Math.min(GHOST_ARENA_MAX_X, x + vx * clampedDt));
  y = Math.max(GHOST_ARENA_MIN_Y, Math.min(GHOST_ARENA_MAX_Y, y + vy * clampedDt));

  // Hard gentle clamp outside central face zone
  const nextRelY = y - PAD_Y;
  const nextNorm = Math.hypot(x / 1.18, nextRelY / 1.06);
  if (nextNorm < 1 && nextNorm > 1e-4) {
    x = (x / nextNorm) * 1.02;
    y = PAD_Y + (nextRelY / nextNorm) * 1.02;
  }

  return { x, y, vx, vy, jukeSign, panic };
}

/** Update a ghost's electric burn gauge while touched by Frankenstein's Tesla arc. */
export function stepGhostBurn(burnProgress: number, isHit: boolean, dt: number): GhostBurnResult {
  const clampedDt = Math.max(0, dt);
  if (isHit) {
    const next = Math.min(1, Math.max(0, burnProgress) + clampedDt / HALLOWEEN_GHOST_BURN_TIME_S);
    return { burnProgress: next, vaporized: next >= 1 };
  }
  const cooled = Math.max(0, Math.min(1, burnProgress) - clampedDt * HALLOWEEN_GHOST_COOL_RATE);
  return { burnProgress: cooled, vaporized: false };
}

/**
 * Sample Frankenstein's comedic "self-zap -> beet-red blush + steaming bolts -> cool-down" reaction.
 * `heatTier` (1..3) escalates blush intensity and steam jet rate on repeated body pokes.
 */
export function evaluateSelfZapReaction(
  elapsedS: number,
  heatTier: number,
  durationS = HALLOWEEN_SELF_ZAP_DURATION_S,
): SelfZapReactionSample {
  if (elapsedS < 0 || durationS <= 0 || elapsedS >= durationS) {
    return { active: false, blushIntensity: 0, cheekScale: 0, steamRate: 0, shiverAmp: 0, crossEyes: 0 };
  }
  const tier = Math.max(1, Math.min(3, Math.floor(heatTier)));
  const tierGain = 0.72 + (tier - 1) * 0.14; // 0.72 -> 0.86 -> 1.0

  // Snappy electric shudder in the opening 0.34 s
  const shiverU = Math.max(0, 1 - elapsedS / 0.34);
  const shiverAmp = shiverU * shiverU * (0.07 + tier * 0.018);

  // Rapid crimson blush surge (0 -> 0.24 s), holds bright (0.24 -> 1.05 s), smoothly cools down (1.05 -> end)
  let envelope: number;
  if (elapsedS < 0.24) {
    const u = elapsedS / 0.24;
    envelope = 1 - Math.pow(1 - u, 2.5);
  } else if (elapsedS < 1.05) {
    envelope = 1;
  } else {
    const coolU = (elapsedS - 1.05) / Math.max(0.05, durationS - 1.05);
    envelope = Math.max(0, 1 - Math.pow(coolU, 1.45));
  }

  const blushIntensity = Math.min(1, envelope * tierGain);
  const cheekScale = Math.min(1.22, envelope * (0.94 + (tier - 1) * 0.14));
  const steamWindow = elapsedS >= 0.14 && elapsedS <= 1.28 ? envelope : 0;
  const steamRate = steamWindow * (5.5 + (tier - 1) * 4.5);
  const crossEyes = elapsedS >= 0.12 && elapsedS <= 1.15 ? envelope * (0.65 + (tier - 1) * 0.18) : 0;

  return { active: true, blushIntensity, cheekScale, steamRate, shiverAmp, crossEyes };
}
