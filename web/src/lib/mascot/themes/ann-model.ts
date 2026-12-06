import { PAD_Y } from "../math";

/** Ann's diamond & glam sparkle palette (mirrors `ann.css` pinks, pure white, champagne gold). */
export const ANN_GLAM_PALETTE: ReadonlyArray<number> = [
  0xffffff, // brilliant diamond white
  0xff6ee0, // vivid Ann pink
  0xffb3ef, // pastel crystal pink
  0xffe8b0, // champagne sparkle
  0xfff5fd, // pearl starlight
  0xd9b3ff, // soft lilac glint
];

export interface BowStyleSpec {
  readonly name: string;
  readonly bow: number;
  readonly bowEmissive: number;
  readonly tail: number;
  readonly tailEmissive: number;
}

/** Five couture satin-bow colorways cycled when clicking Ann's ribbon bow. */
export const ANN_BOW_STYLES: ReadonlyArray<BowStyleSpec> = [
  {
    name: "hot-magenta",
    bow: 0xc91e9c,
    bowEmissive: 0x6e0a54,
    tail: 0xb01586,
    tailEmissive: 0x570742,
  },
  {
    name: "strawberry-velvet",
    bow: 0xf0387c,
    bowEmissive: 0x80103c,
    tail: 0xd42668,
    tailEmissive: 0x690b30,
  },
  {
    name: "angel-pearl",
    bow: 0xff8ce6,
    bowEmissive: 0xb830a0,
    tail: 0xeb6cd2,
    tailEmissive: 0x992082,
  },
  {
    name: "lilac-silk",
    bow: 0xa663f7,
    bowEmissive: 0x4f1e99,
    tail: 0x8f4de6,
    tailEmissive: 0x3d147a,
  },
  {
    name: "champagne-rose",
    bow: 0xf2a679,
    bowEmissive: 0x994a28,
    tail: 0xde8d60,
    tailEmissive: 0x7d391c,
  },
];

export type MakeupStep = "blush" | "eyeliner" | "lashes" | "lips" | "highlighter";

export const MAKEUP_ORDER: ReadonlyArray<MakeupStep> = ["blush", "eyeliner", "lashes", "lips", "highlighter"];

export type FaceClickZone = "cheeks" | "eyes" | "lips" | "body";

export const ANN_TOOL_DURATION_S = 1.55;
export const ANN_ANGEL_FINALE_S = 2.6;
export const ANN_IDLE_RESET_DELAY_S = 11.0;
export const ANN_IDLE_RESET_DURATION_S = 1.6;

export function nextBowStyle(index: number): BowStyleSpec {
  const len = ANN_BOW_STYLES.length;
  const i = ((index % len) + len) % len;
  return ANN_BOW_STYLES[i]!;
}

/** Classify a front-surface hit in `spinPivot`-local coordinates into a makeup zone. */
export function classifyMakeupZone(localX: number, localY: number, localZ: number): FaceClickZone {
  if (localZ <= 0.05) return "body";
  const yLocal = localY - PAD_Y;
  if (Math.abs(localX) <= 0.28 && yLocal >= -0.48 && yLocal <= -0.18) {
    return "lips";
  }
  if (Math.abs(localX) <= 0.52 && yLocal > -0.08 && yLocal <= 0.38) {
    return "eyes";
  }
  if (Math.abs(localX) >= 0.26 && Math.abs(localX) <= 0.72 && yLocal >= -0.36 && yLocal <= 0.04) {
    return "cheeks";
  }
  return "body";
}

export interface AnnMakeupState {
  applied: Record<MakeupStep, boolean>;
  appliedCount: number;
  angelUnlocked: boolean;
  finaleRemainingS: number;
  idleResetS: number;
  activeTool: MakeupStep | null;
  toolElapsedS: number;
  toolDurationS: number;
  pendingAngelReveal: boolean;
  wingFlapCount: number;
}

export function createAnnMakeupState(): AnnMakeupState {
  return {
    applied: {
      blush: false,
      eyeliner: false,
      lashes: false,
      lips: false,
      highlighter: false,
    },
    appliedCount: 0,
    angelUnlocked: false,
    finaleRemainingS: 0,
    idleResetS: 0,
    activeTool: null,
    toolElapsedS: 0,
    toolDurationS: ANN_TOOL_DURATION_S,
    pendingAngelReveal: false,
    wingFlapCount: 0,
  };
}

/**
 * Pick which makeup step to apply for a click on `zone`.
 * Prefers an unapplied step matching the clicked face zone; falls back to `MAKEUP_ORDER`.
 */
export function pickNextMakeupStep(state: AnnMakeupState, zone: FaceClickZone): MakeupStep | null {
  if (state.angelUnlocked || state.pendingAngelReveal) return null;

  if (zone === "cheeks" && !state.applied.blush) return "blush";
  if (zone === "lips" && !state.applied.lips) return "lips";
  if (zone === "eyes") {
    if (!state.applied.eyeliner) return "eyeliner";
    if (!state.applied.lashes) return "lashes";
  }

  for (const step of MAKEUP_ORDER) {
    if (!state.applied[step]) return step;
  }
  return null;
}

export interface MakeupApplyResult {
  readonly appliedStep: MakeupStep | null;
  readonly completedMakeup: boolean;
  readonly progress: number;
}

/**
 * Apply the next makeup step with a clear, readable cosmetic tool animation.
 * On the 5th (final) makeup step, marks `pendingAngelReveal` so the Victoria's Secret
 * white-petal wings bloom gloriously right as the finishing highlighter sweep completes!
 */
export function applyMakeupInteraction(state: AnnMakeupState, zone: FaceClickZone): MakeupApplyResult {
  state.idleResetS = 0;

  if (state.angelUnlocked) {
    state.wingFlapCount += 1;
    return { appliedStep: null, completedMakeup: false, progress: 1 };
  }

  // If the user clicks while the final highlighter sweep is already finishing, trigger the wings immediately!
  if (state.pendingAngelReveal) {
    state.pendingAngelReveal = false;
    state.angelUnlocked = true;
    state.finaleRemainingS = ANN_ANGEL_FINALE_S;
    state.activeTool = null;
    state.toolElapsedS = 0;
    return { appliedStep: null, completedMakeup: true, progress: 1 };
  }

  const step = pickNextMakeupStep(state, zone);
  if (!step) {
    return { appliedStep: null, completedMakeup: false, progress: 1 };
  }

  state.applied[step] = true;
  state.appliedCount += 1;
  state.activeTool = step;
  state.toolElapsedS = 0;
  state.toolDurationS = ANN_TOOL_DURATION_S;

  const completedMakeup = state.appliedCount >= MAKEUP_ORDER.length;
  if (completedMakeup) {
    // Let the finishing fan-brush sweep play visibly (~72% of its stroke), then bloom the Angel Wings!
    state.pendingAngelReveal = true;
  }

  return {
    appliedStep: step,
    completedMakeup,
    progress: state.appliedCount / MAKEUP_ORDER.length,
  };
}

export function resetMakeupState(state: AnnMakeupState): void {
  for (const step of MAKEUP_ORDER) {
    state.applied[step] = false;
  }
  state.appliedCount = 0;
  state.angelUnlocked = false;
  state.finaleRemainingS = 0;
  state.idleResetS = 0;
  state.activeTool = null;
  state.toolElapsedS = 0;
  state.pendingAngelReveal = false;
  state.wingFlapCount = 0;
}

export interface MakeupStepTick {
  readonly idleFade: number;
  readonly triggeredAngelReveal: boolean;
}

/**
 * Advance tool choreography, delayed Angel Wings reveal on final stroke, and idle makeover reset.
 */
export function stepAnnMakeupState(state: AnnMakeupState, dt: number, isInteracting: boolean): MakeupStepTick {
  if (dt <= 0) return { idleFade: 0, triggeredAngelReveal: false };

  let triggeredAngelReveal = false;

  if (state.finaleRemainingS > 0) {
    state.finaleRemainingS = Math.max(0, state.finaleRemainingS - dt);
  }

  if (state.activeTool !== null) {
    state.toolElapsedS += dt;
    if (state.pendingAngelReveal && state.toolElapsedS >= state.toolDurationS * 0.68) {
      state.pendingAngelReveal = false;
      state.angelUnlocked = true;
      state.finaleRemainingS = ANN_ANGEL_FINALE_S;
      triggeredAngelReveal = true;
    }
    if (state.toolElapsedS >= state.toolDurationS) {
      state.activeTool = null;
      state.toolElapsedS = 0;
    }
  } else if (state.pendingAngelReveal) {
    state.pendingAngelReveal = false;
    state.angelUnlocked = true;
    state.finaleRemainingS = ANN_ANGEL_FINALE_S;
    triggeredAngelReveal = true;
  }

  if (isInteracting || state.finaleRemainingS > 0 || state.activeTool !== null || state.appliedCount === 0) {
    state.idleResetS = 0;
    return { idleFade: 0, triggeredAngelReveal };
  }

  state.idleResetS += dt;
  if (state.idleResetS <= ANN_IDLE_RESET_DELAY_S) {
    return { idleFade: 0, triggeredAngelReveal };
  }

  const fade = Math.min(1, (state.idleResetS - ANN_IDLE_RESET_DELAY_S) / ANN_IDLE_RESET_DURATION_S);
  if (fade >= 1) {
    resetMakeupState(state);
    return { idleFade: 1, triggeredAngelReveal };
  }
  return { idleFade: fade, triggeredAngelReveal };
}

/**
 * Compute progressive left/right reveal progress `0..1` for a makeup step synced cleanly
 * to the visible cosmetic tool stroke (left side paints during 0.18..0.48, right side during 0.50..0.80).
 */
export function evaluateStepReveal(
  state: AnnMakeupState,
  step: MakeupStep,
  keepMask: number,
): { left: number; right: number } {
  if (!state.applied[step]) return { left: 0, right: 0 };
  if (state.activeTool !== step) return { left: keepMask, right: keepMask };

  const u = Math.max(0, Math.min(1, state.toolElapsedS / Math.max(0.01, state.toolDurationS)));
  if (step === "lips") {
    const lipFill = Math.max(0, Math.min(1, (u - 0.2) / 0.54));
    return { left: lipFill * keepMask, right: lipFill * keepMask };
  }
  const left = Math.max(0, Math.min(1, (u - 0.18) / 0.3));
  const right = Math.max(0, Math.min(1, (u - 0.5) / 0.3));
  return { left: left * keepMask, right: right * keepMask };
}

export interface AnnPetState {
  energy: number;
  lastDx: number;
  lastDy: number;
  heartCooldownS: number;
}

export function createAnnPetState(): AnnPetState {
  return {
    energy: 0,
    lastDx: 0,
    lastDy: 0,
    heartCooldownS: 0,
  };
}

/** Detect gentle back-and-forth cheek brushing / petting sweeps while hovered. */
export function feedPetMotion(state: AnnPetState, dx: number, dy: number): boolean {
  const dist = Math.hypot(dx, dy);
  if (dist < 1.2 || dist > 90) return false;

  const prevLen = Math.hypot(state.lastDx, state.lastDy);
  let reversalBoost = 1.0;
  if (prevLen > 1.0) {
    const dot = (dx * state.lastDx + dy * state.lastDy) / (dist * prevLen);
    if (dot < 0.25) reversalBoost = 2.1;
  }
  state.lastDx = dx;
  state.lastDy = dy;

  const gain = Math.min(0.14, dist * 0.0042 * reversalBoost);
  state.energy = Math.min(1, state.energy + gain);
  return state.energy >= 0.42;
}

export function stepPetState(state: AnnPetState, dt: number, isHovered: boolean): { emitSparkle: boolean } {
  if (dt <= 0) return { emitSparkle: false };
  const decay = isHovered ? 0.32 : 1.2;
  state.energy = Math.max(0, state.energy - dt * decay);
  state.heartCooldownS = Math.max(0, state.heartCooldownS - dt);

  if (isHovered && state.energy >= 0.42 && state.heartCooldownS <= 0) {
    state.heartCooldownS = 0.26 - state.energy * 0.08;
    return { emitSparkle: true };
  }
  return { emitSparkle: false };
}

export interface FloralPetalInstance {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly scale: number;
  readonly spin: number;
  readonly tiltOut: number;
  /** `0` = recessed inner crease (soft pearl shadow), `1` = luminous outer ruffled crest (snow white). */
  readonly brightness: number;
}

function hash01(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Evaluate the iconic Victoria's Secret white floral-petal cloud wing silhouette
 * (tall lush rounded upper dome arching high above the shoulders, broad pillowy outer arc,
 * smoothly tapering downward beside the mascot — inspired directly by Bella Hadid's floral wings).
 * Coordinates are in right-wing local space (`x >= 0`), mirrored cleanly for the left wing.
 */
export function evaluateFloralWingContour(u: number, v: number): { x: number; y: number; depth: number } {
  // u in [0..1] goes from bottom tip (0) up along the lush curved wing to the tall upper dome (1)
  // v in [0..1] goes from inner shoulder edge (0) out to the ruffled floral outer edge (1)
  const yBase = -0.96 + u * 2.18;
  // Wide rounded cloud profile: fuller & higher in the upper half, gently tapering at bottom
  const archWidth = Math.pow(Math.sin(Math.pow(u, 0.72) * Math.PI * 0.94 + 0.08), 0.75);
  const outerX = 0.28 + archWidth * 1.18;
  const innerX = 0.04 + Math.sin(u * Math.PI) * 0.08;
  const x = innerX + v * (outerX - innerX);

  // Upper dome lift so the top of each wing forms a plush rounded floral cloud above the shoulders!
  const domeLift = Math.pow(u, 1.55) * Math.sin(v * Math.PI) * 0.34;
  const y = yBase + domeLift;

  // Pillowy 3D thickness (plumper in the middle of the wing, softly ruffled at edges)
  const pillow = Math.sqrt(Math.max(0.04, Math.sin(v * Math.PI) * Math.sin(Math.min(0.98, Math.max(0.02, u)) * Math.PI)));
  const depth = 0.1 + pillow * 0.22;

  return { x, y, depth };
}

/**
 * Generate a dense, lush cloud of ~220 sculpted white flower petals for one side of the
 * Victoria's Secret floral wings (front face, back face, AND ruffled outer floral perimeter!).
 */
export function buildFloralWingPetals(side: -1 | 1): FloralPetalInstance[] {
  const petals: FloralPetalInstance[] = [];
  let seed = 1;

  // 1. Lush front & back pillowy floral cloud faces (staggered botanical rosette packing)
  const rows = 13;
  for (let r = 0; r < rows; r++) {
    const uBase = (r + 0.5) / rows;
    const cols = Math.max(4, Math.round(4 + Math.sin(uBase * Math.PI) * 5));
    for (let c = 0; c < cols; c++) {
      const vBase = (c + 0.5) / cols;
      for (const faceSign of [1, -1] as const) {
        const jU = (hash01(seed++) - 0.5) * (0.65 / rows);
        const jV = (hash01(seed++) - 0.5) * (0.65 / cols);
        const u = Math.max(0.03, Math.min(0.97, uBase + jU));
        const v = Math.max(0.04, Math.min(0.98, vBase + jV));
        const pt = evaluateFloralWingContour(u, v);

        // Gentle forward-cupped wing camber around Ann's shoulders (matches reference photo!)
        const wingCupZ = -v * v * 0.14 + Math.sin(v * Math.PI) * 0.06;
        const z = wingCupZ + faceSign * pt.depth * (0.76 + hash01(seed++) * 0.24);

        // Outward botanical normal fanning slightly outward from the wing center
        const rawNx = side * (0.28 + v * 0.55);
        const rawNy = (u - 0.45) * 0.55;
        const rawNz = faceSign * (0.85 - v * 0.22);
        const nLen = Math.hypot(rawNx, rawNy, rawNz) || 1;

        // Higher & outer petals are crisp bright snow-white; inner lower recesses have soft pearl AO
        const brightness = Math.max(0.15, Math.min(1, 0.28 + u * 0.38 + v * 0.32 + (faceSign > 0 ? 0.08 : -0.04)));

        petals.push({
          x: side * pt.x,
          y: pt.y,
          z,
          nx: rawNx / nLen,
          ny: rawNy / nLen,
          nz: rawNz / nLen,
          scale: 0.78 + hash01(seed++) * 0.46 + (1 - v * 0.25) * 0.12,
          spin: hash01(seed++) * Math.PI * 2,
          tiltOut: 0.22 + hash01(seed++) * 0.34,
          brightness,
        });
      }
    }
  }

  // 2. Fluffy scalloped outer-rim floral petals so the silhouette looks 100% ruffled petals!
  const rimCount = 34;
  for (let i = 0; i < rimCount; i++) {
    const u = 0.03 + (i / (rimCount - 1)) * 0.94;
    const pt = evaluateFloralWingContour(u, 0.98);
    const wingCupZ = -0.13 + (hash01(seed++) - 0.5) * 0.14;
    const rawNx = side * 0.88;
    const rawNy = (u - 0.5) * 0.75;
    const rawNz = (hash01(seed++) - 0.5) * 0.5;
    const nLen = Math.hypot(rawNx, rawNy, rawNz) || 1;

    petals.push({
      x: side * (pt.x + 0.04),
      y: pt.y,
      z: wingCupZ,
      nx: rawNx / nLen,
      ny: rawNy / nLen,
      nz: rawNz / nLen,
      scale: 0.92 + hash01(seed++) * 0.42,
      spin: hash01(seed++) * Math.PI * 2,
      tiltOut: 0.35 + hash01(seed++) * 0.3,
      brightness: 0.84 + hash01(seed++) * 0.16,
    });
  }

  return petals;
}
