import { seeded } from '../../../../life/domain/misc';
import { grove, wall, type Tree } from './draw';

/** The land between the old tree and the sea. */

const near = (value: number) => Math.round(value * 10) / 10;

/** The edge of the terrace the habits stand on, and how high its wall is. */
const edge = (x: number) => 457 + Math.sin(x / 190) * 2.4;
export const WALL = wall(-10, 1450, edge, () => 23, 34, 6);
/** The far side of that terrace: lower on the left, where the hillside falls to the sea. */
export const EDGE = 'M-10 428C140 420 300 432 460 430S760 424 900 412S1180 392 1450 388V470H-10Z';

export interface Terrace {
  ground: string;
  stones: ReturnType<typeof wall>;
  trees: ReturnType<typeof grove>;
}
/** A step of the hillside: its wall follows `top`, its trees stand on the ground above it. */
function terrace(from: number, to: number, top: (x: number) => number, high: number, stone: number, trees: readonly Tree[], seed: number): { stones: ReturnType<typeof wall>; trees: ReturnType<typeof grove> } {
  // The wall runs out where the hillside is level.
  return { stones: wall(from, to, top, (x) => high * Math.min(1, (x - from) / 60 + 0.3), stone, seed), trees: grove(trees, seed) };
}
export const UPPER = terrace(900, 1180, (x) => 310 - (x - 900) * 0.12, 11, 15, [{ x: 968, y: 297, scale: 0.6, kind: 0 }, { x: 1052, y: 285, scale: 0.66, kind: 1 }], 21);
export const MIDDLE = terrace(850, 1180, (x) => 364 - (x - 850) * 0.12, 15, 20, [{ x: 1040, y: 338, scale: 0.98, kind: 0 }], 33);
/** Below the edge on the left only the crowns are seen. */
export const LOWER = grove([{ x: 40, y: 420, scale: 1.25, kind: 0 }, { x: 158, y: 432, scale: 1.05, kind: 1 }, { x: 274, y: 438, scale: 0.95, kind: 0 }, { x: 590, y: 446, scale: 0.9, kind: 1 }], 51);

/** Short strokes of light on the water: a road that widens towards the shore. */
export function glints(count: number, seed: number, spread: number): string {
  const random = seeded(seed);
  let d = '';
  for (let i = 0; i < count; i++) {
    const deep = random() ** 1.4;
    const y = 266 + deep * 150;
    const wide = (3 + deep * 20) * (0.6 + random() * 0.8);
    const x = (random() + random() - 1) * (10 + deep * spread);
    const thick = 0.7 + deep * 1.7;
    d += `M${near(x - wide)} ${near(y)}q${near(wide)} ${near(-thick)} ${near(wide * 2)} 0q${near(-wide)} ${near(thick)} ${near(-wide * 2)} 0Z`;
  }
  return d;
}
