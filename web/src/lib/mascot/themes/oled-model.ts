import { PAD_RX, PAD_RY, PAD_Y, superellipsoidNormal, superellipsoidZ } from "../math";

/** OLED digital signal colors (mirrors `oled.css` list inks + pure white). */
export const OLED_SIGNAL_PALETTE: ReadonlyArray<number> = [
  0x38e8ff, // cyan
  0xff38c7, // magenta
  0x3eff8b, // neon green
  0xffd238, // signal amber
  0xb266ff, // electric violet
  0xffffff, // pure white
];

export const OLED_SLEEP_DELAY_S = 5.0;
export const OLED_SCANLINE_DURATION_S = 1.15;
export const OLED_OVERCLOCK_CLICKS = 7;
export const OLED_OVERCLOCK_DURATION_S = 1.75;
export const OLED_GLITCH_DURATION_S = 0.32;

export interface SurfacePixelCell {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly rowFrac: number;
}

export interface GlitchSplitSample {
  readonly active: boolean;
  readonly step: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly opacity: number;
}

export interface ShockwaveSample {
  readonly ring: number;
  readonly coreFlash: number;
}

export interface ScanlineCellSample {
  readonly onBar: number;
  readonly keepPainted: number;
}

const GLITCH_STEPS: ReadonlyArray<readonly [number, number, number]> = [
  [1.0, 0.18, 0.56],
  [-0.84, -0.22, 0.48],
  [0.58, -0.14, 0.38],
  [-0.34, 0.12, 0.24],
];

/** Cycle deterministically through OLED's 6 digital signal colors. */
export function nextOledColor(clickIndex: number): number {
  const len = OLED_SIGNAL_PALETTE.length;
  const idx = ((clickIndex % len) + len) % len;
  return OLED_SIGNAL_PALETTE[idx]!;
}

/**
 * Build a curved 3D lattice of dormant OLED micro-pixels hugging the front superellipsoid,
 * keeping the central pixel-matrix face box and the top binder punch-hole band completely clear.
 */
export function buildOledSurfaceGrid(): SurfacePixelCell[] {
  const step = 0.072;
  const minCol = -11;
  const maxCol = 11;
  const minRow = -11;
  const maxRow = 7;

  const raw: Array<{ x: number; yLocal: number; z: number; nx: number; ny: number; nz: number }> = [];
  let minYLocal = Infinity;
  let maxYLocal = -Infinity;

  for (let row = minRow; row <= maxRow; row++) {
    const yLocal = row * step;
    if (yLocal > 0.54) continue;
    for (let col = minCol; col <= maxCol; col++) {
      const x = col * step;
      // Leave clean margin around the 3D micro-LED face so expressions never collide with painted pixels.
      if (Math.abs(x) < 0.44 && yLocal > -0.44 && yLocal < 0.3) continue;

      // Stay comfortably inside the front squircle bevel so pixels never hang past the hairline edge.
      const rXY = Math.pow(Math.pow(Math.abs(x) / PAD_RX, 5) + Math.pow(Math.abs(yLocal) / PAD_RY, 5), 0.2);
      if (rXY > 0.91) continue;

      const z = superellipsoidZ(x, yLocal);
      if (z < 0.09) continue;

      const n = superellipsoidNormal(x, yLocal, z);
      raw.push({
        x: x + n.x * 0.009,
        yLocal: yLocal + n.y * 0.009,
        z: z + n.z * 0.009,
        nx: n.x,
        ny: n.y,
        nz: n.z,
      });
      if (yLocal < minYLocal) minYLocal = yLocal;
      if (yLocal > maxYLocal) maxYLocal = yLocal;
    }
  }

  const ySpan = Math.max(1e-4, maxYLocal - minYLocal);
  return raw.map((c) => ({
    x: c.x,
    y: c.yLocal + PAD_Y,
    z: c.z,
    nx: c.nx,
    ny: c.ny,
    nz: c.nz,
    rowFrac: Math.max(0, Math.min(1, (maxYLocal - c.yLocal) / ySpan)),
  }));
}

/**
 * Sample OLED's 4-step quantized RGB chromatic split (spatial ghost displacement,
 * smooth stepped opacity — never high-frequency luminance strobing).
 */
export function sampleGlitchSplit(elapsedS: number, durationS: number, strength: number): GlitchSplitSample {
  if (elapsedS < 0 || durationS <= 0 || elapsedS >= durationS || strength <= 0) {
    return { active: false, step: -1, offsetX: 0, offsetY: 0, opacity: 0 };
  }
  const step = Math.min(3, Math.floor((elapsedS / durationS) * 4));
  const [dx, dy, op] = GLITCH_STEPS[step]!;
  const amp = 0.185 * strength;
  return {
    active: true,
    step,
    offsetX: dx * amp,
    offsetY: dy * amp,
    opacity: Math.min(0.82, op * Math.min(1.35, 0.85 + strength * 0.35)),
  };
}

/** Evaluate an expanding circular OLED shockwave at surface distance `dist`. */
export function evaluateShockwave(
  dist: number,
  elapsedS: number,
  speed: number,
  width: number,
  maxAgeS: number,
): ShockwaveSample {
  if (elapsedS < 0 || elapsedS >= maxAgeS || width <= 0) {
    return { ring: 0, coreFlash: 0 };
  }
  const front = elapsedS * speed;
  const delta = dist - front;
  const fade = 1 - elapsedS / maxAgeS;
  const norm = delta / width;
  const ring = Math.exp(-(norm * norm)) * fade;
  const edgeNorm = delta / (width * 0.42);
  const coreFlash = Math.exp(-(edgeNorm * edgeNorm)) * fade;
  return { ring, coreFlash };
}

/**
 * Evaluate horizontal top-to-bottom OLED sleep scanline for a cell at `rowFrac` (0 top -> 1 bottom).
 */
export function evaluateScanlineCell(rowFrac: number, sweepProgress: number): ScanlineCellSample {
  const halfBar = 0.065;
  const dist = Math.abs(rowFrac - sweepProgress);
  const onBar = dist < halfBar ? 1 - dist / halfBar : 0;

  let keepPainted: number;
  if (rowFrac <= sweepProgress - 0.03) {
    keepPainted = 0;
  } else if (rowFrac >= sweepProgress + 0.03) {
    keepPainted = 1;
  } else {
    keepPainted = (rowFrac - (sweepProgress - 0.03)) / 0.06;
  }
  return { onBar, keepPainted };
}
