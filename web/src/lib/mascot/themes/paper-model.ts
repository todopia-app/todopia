import { PAD_RY, PAD_Y } from "../math";

/** Archival fountain-pen ink palette grounded in `web/src/lib/ui/themes/paper.css`. */
export const PAPER_INK_PALETTE: ReadonlyArray<number> = [
  0x241d16, // Sumi charcoal black ink
  0x283e63, // Iron-gall blue-black
  0x9c2c29, // Rubric oxblood crimson
  0x2e5c3e, // Archival verdigris emerald
  0x6b4322, // Sepia walnut ink
];

export type PaperMarkKind = "blot" | "check" | "star" | "wax";
export type PaperHitZone = "glasses" | "bookmark" | "corner" | "page";

export const PAPER_EUREKA_CLICKS = 7;
export const PAPER_EUREKA_DURATION_S = 1.85;
export const PAPER_PAGE_TURN_DELAY_S = 5.5;
export const PAPER_PAGE_TURN_DURATION_S = 0.96;
export const PAPER_GLASSES_GLINT_DURATION_S = 0.56;

const MARK_SEQUENCE: ReadonlyArray<PaperMarkKind> = ["blot", "check", "blot", "wax", "star", "check"];

export function nextPaperInk(step: number): number {
  const len = PAPER_INK_PALETTE.length;
  const idx = ((Math.floor(step) % len) + len) % len;
  return PAPER_INK_PALETTE[idx] ?? 0x241d16;
}

export function pickPaperMarkKind(step: number): PaperMarkKind {
  const len = MARK_SEQUENCE.length;
  const idx = ((Math.floor(step) % len) + len) % len;
  return MARK_SEQUENCE[idx] ?? "blot";
}

/** Classify a local hit point on `spinPivot` into an interactive zone of the Paper mascot. */
export function classifyPaperHit(localX: number, localY: number): PaperHitZone {
  const yLocal = localY - PAD_Y;
  if (Math.abs(localX) <= 0.46 && yLocal >= -0.17 && yLocal <= 0.27) {
    return "glasses";
  }
  if (localX >= 0.2 && localX <= 0.68 && yLocal <= -PAD_RY + 0.14) {
    return "bookmark";
  }
  if (localX >= 0.6 && yLocal <= -0.56) {
    return "corner";
  }
  return "page";
}

export interface BlotSpreadSample {
  scale: number;
  wetSheen: number;
}

/** Organic capillary-action spread curve for fountain-pen ink soaking into rag paper. */
export function evaluateBlotSpread(ageSec: number, spreadDurationSec = 0.22): BlotSpreadSample {
  if (ageSec <= 0) return { scale: 0.18, wetSheen: 1 };
  const u = Math.min(1, ageSec / Math.max(0.01, spreadDurationSec));
  const easeOut = 1 - Math.pow(1 - u, 3);
  const settle = u >= 1 ? 1 : 0.18 + 0.82 * easeOut;
  const wetSheen = Math.max(0, 1 - ageSec / 0.95);
  return { scale: settle, wetSheen };
}

export interface PagePeelSample {
  liftZ: number;
  shiftX: number;
  shiftY: number;
  opacity: number;
  swept: boolean;
}

/**
 * Evaluate a diagonal bottom-right -> top-left page peel at normalized coordinates `u` (0..1 left->right)
 * and `v` (0..1 bottom->top) for peel `progress` (0..1).
 */
export function evaluatePagePeel(u: number, v: number, progress: number): PagePeelSample {
  const p = Math.max(0, Math.min(1, progress));
  const fadeIn = Math.min(1, p / 0.08);
  const fadeOut = p > 0.72 ? Math.max(0, 1 - (p - 0.72) / 0.28) : 1;
  const opacity = fadeIn * fadeOut;

  // Bottom-right (u=1, v=0) has diag=0; top-left (u=0, v=1) has diag=1.
  const diag = (1 - u) * 0.56 + v * 0.44;
  const front = -0.2 + p * 1.65;
  const behind = front - diag;

  if (behind <= 0) {
    return { liftZ: 0, shiftX: 0, shiftY: 0, opacity, swept: false };
  }

  const curlPhase = Math.min(1, behind / 0.44);
  const liftZ = Math.sin(curlPhase * Math.PI * 0.74) * 0.52 + Math.max(0, behind - 0.44) * 0.34;
  const drift = Math.pow(behind, 1.32);
  const shiftX = -drift * 0.88;
  const shiftY = drift * 0.72;

  return {
    liftZ,
    shiftX,
    shiftY,
    opacity,
    swept: behind > 0.14,
  };
}

export interface GlassesGlintSample {
  active: boolean;
  sweepX: number;
  opacity: number;
  liftY: number;
}

/** Scholarly "glasses push-up + diagonal golden lens glint" animation profile. */
export function evaluateGlassesGlint(ageSec: number, durationSec = PAPER_GLASSES_GLINT_DURATION_S): GlassesGlintSample {
  if (ageSec < 0 || ageSec >= durationSec) {
    return { active: false, sweepX: 0, opacity: 0, liftY: 0 };
  }
  const u = ageSec / durationSec;
  // Brief downward dip (0..0.22), crisp upward push (0.22..0.55), settle back (0.55..1).
  let liftY: number;
  if (u < 0.22) {
    liftY = -0.022 * Math.sin((u / 0.22) * Math.PI);
  } else {
    const pushU = (u - 0.22) / 0.78;
    liftY = 0.048 * Math.sin(pushU * Math.PI) * Math.exp(-pushU * 1.4);
  }
  // Golden glare sweeps left-to-right across the lens between u=0.18 and u=0.86.
  const sweepU = Math.max(0, Math.min(1, (u - 0.18) / 0.68));
  const sweepX = -0.22 + sweepU * 0.44;
  const opacity = u >= 0.18 && u <= 0.86 ? Math.sin(sweepU * Math.PI) : 0;
  return { active: true, sweepX, opacity, liftY };
}

export interface AirplanePose {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  bankRad: number;
  scale: number;
  opacity: number;
}

/** Swooping 3D banked flight arc for a folded origami paper airplane gliding around the mascot. */
export function samplePaperAirplanePose(progress: number, laneIndex: number): AirplanePose {
  const p = Math.max(0, Math.min(1, progress));
  const side = laneIndex % 2 === 0 ? 1 : -1;
  const tier = Math.floor(laneIndex / 2);
  const startAngle = side * (0.25 + tier * 0.42);

  const evalPos = (t: number) => {
    const ang = startAngle + side * t * (2.55 + tier * 0.28);
    const r = 0.42 + Math.pow(t, 0.72) * (1.42 + (tier % 3) * 0.18);
    const x = Math.sin(ang) * r;
    const z = 0.34 + Math.cos(ang) * r * 0.68;
    const y = -0.1 + t * (1.28 + (tier % 3) * 0.24) + Math.sin(t * Math.PI * 1.5 + tier) * 0.26;
    return { x, y, z };
  };

  const pos = evalPos(p);
  const ahead = evalPos(Math.min(1, p + 0.02));
  const vx = ahead.x - pos.x;
  const vy = ahead.y - pos.y;
  const vz = ahead.z - pos.z;

  const unfold = Math.min(1, p / 0.14);
  const scale = 0.2 + 0.8 * (1 - Math.pow(1 - unfold, 3));
  const opacity = p >= 1 ? 0 : p > 0.78 ? Math.max(0, 1 - (p - 0.78) / 0.22) : Math.min(1, p / 0.08);
  const bankRad = -side * (0.38 + 0.22 * Math.sin(p * Math.PI));

  return {
    x: pos.x,
    y: pos.y,
    z: pos.z,
    vx,
    vy,
    vz,
    bankRad,
    scale: scale * (0.88 + (tier % 3) * 0.09),
    opacity,
  };
}
