import { clamp } from '../../../life/domain/misc';

/** The glass in its own drawing: 360 wide, the water between y = 86 (full) and y = 262 (empty). */
const EMPTY_Y = 262;
const WATER_HEIGHT = 176;
const MIDDLE = 180;
const POINTS = 24;
export const BUBBLES = 30;
export const JUG_X = 196;

const CALM = 1.1;
const STIRRED = 4.2;

/** Half the width of the glass at a height: it narrows towards the bottom. */
const halfWidth = (y: number): number => 92 - ((y - 62) / 206) * 26;

export const surfaceAt = (share: number): number => EMPTY_Y - clamp(share, 0, 1) * WATER_HEIGHT;

/** One line per glass, on the right side; they lie at the heights the water reaches. */
export function marksFor(goal: number): { d: string; y: number }[] {
  return Array.from({ length: goal }, (_, i) => {
    const y = surfaceAt((i + 1) / goal);
    const x = 276 - ((y - 62) / 206) * 26 - 6;
    return { y, d: `M${x.toFixed(1)} ${(y - 2).toFixed(1)}l${i % 2 ? -10 : -17} 3` };
  });
}

interface Bubble {
  x: number;
  y: number;
  r: number;
  speed: number;
}
export interface Surface {
  y: number;
  /** The outline of the water. */
  body: string;
  top: { y: number; width: number; height: number };
  /** Empty places are null. */
  bubbles: ({ x: number; y: number; r: number } | null)[];
}

/** Water that rises slowly, sways, and bubbles more while it is poured. */
export class GlassWater {
  #level = 0;
  #sway = CALM;
  #time = 0;
  #bubbles: (Bubble | null)[] = Array<null>(BUBBLES).fill(null);
  #random: () => number;

  constructor(random: () => number = Math.random) {
    this.#random = random;
  }

  /** `level` is 0 to 1. Nothing but a gentle sway is going on when it is calm. */
  isCalm(level: number): boolean {
    return Math.abs(level - this.#level) < 0.002 && this.#sway < CALM * 1.2;
  }

  /** Without waves: for people who asked for less motion. */
  still(level: number): Surface {
    this.#level = level;
    this.#sway = 0;
    return this.#draw();
  }

  step(seconds: number, level: number, isPouring: boolean): Surface {
    const frames = seconds * 60;
    this.#time += seconds;
    this.#level += (level - this.#level) * Math.min(1, 0.028 * frames);
    this.#sway += ((isPouring ? STIRRED : CALM) - this.#sway) * Math.min(1, 0.04 * frames);
    this.#rise(frames, isPouring);
    return this.#draw();
  }

  #rise(frames: number, isPouring: boolean): void {
    const surface = surfaceAt(this.#level);
    this.#bubbles = this.#bubbles.map((bubble) => {
      if (bubble && bubble.y >= surface + 5) return { ...bubble, y: bubble.y - bubble.speed * frames };
      const chance = (isPouring ? 0.12 : 0.0016) * frames;
      if (this.#level < 0.03 || this.#random() > chance) return null;
      return {
        x: isPouring ? JUG_X + (this.#random() - 0.5) * 34 : 130 + this.#random() * 100,
        y: isPouring ? Math.min(EMPTY_Y, surface + 60 + this.#random() * 70) : EMPTY_Y,
        r: 1 + this.#random() * 2.7,
        speed: 0.4 + this.#random() * 0.9
      };
    });
  }

  #draw(): Surface {
    const y = surfaceAt(this.#level);
    const half = halfWidth(y);
    const time = this.#time * 2.4;
    const sway = this.#sway;
    const line = Array.from({ length: POINTS + 1 }, (_, i) => {
      const share = i / POINTS;
      const wave = Math.sin(share * 7 + time) * sway + Math.sin(share * 13 - time * 1.6) * sway * 0.35;
      return `${(MIDDLE - half + 2 * half * share).toFixed(1)} ${(y + wave).toFixed(2)}`;
    });
    return {
      y,
      body: `M${line.join('L')}L243 252Q241.5 267 226 268H134Q118.5 267 117 252Z`,
      top: { y: y + Math.sin(time) * sway * 0.3, width: half, height: 11.5 + Math.sin(time * 0.8) * sway * 0.22 },
      bubbles: this.#bubbles.map((bubble, i) => bubble && { x: bubble.x + Math.sin(bubble.y / 9 + i) * 2, y: bubble.y, r: bubble.r })
    };
  }
}
