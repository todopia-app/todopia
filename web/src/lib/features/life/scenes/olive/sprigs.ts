import type { FlowerId } from '../../../../life/domain/types';
import { seeded } from '../../../../life/domain/misc';
import { foliage, leaf, strand, type Clump, type Joint } from './draw';

/** The small olives of the terrace, one for each kind of habit: what they stand in, and boughs with leaves and fruit. */

export interface Bough {
  twig: string;
  leaves: string;
  light: string;
  olives: readonly (readonly [x: number, y: number])[];
}
export type Stand = 'none' | 'gnarled' | 'amphora' | 'stone' | 'pot' | 'stake' | 'jug';
export interface Kind {
  stand: Stand;
  /** Where the green part moves from. */
  foot: number;
  wood: string;
  woodLight: string;
  mass: string;
  massLight: string;
  boughs: readonly Bough[];
  /** The middle of the light behind the ripe fruit. */
  middle: number;
}

type Way = readonly [x: number, y: number, bendX: number, bendY: number, endX: number, endY: number];
/** A bough from x, y over a bend to its end, leaves in pairs, olives at the places given along it (0 to 1) on either side. */
function bough([x, y, bx, by, ex, ey]: Way, pairs: number, size: number, fruit: readonly number[], seed: number): Bough {
  const random = seeded(seed);
  const found = { twig: `M${x} ${y}Q${bx} ${by} ${ex} ${ey}`, leaves: '', light: '' };
  const on = (t: number) => [(1 - t) ** 2 * x + 2 * t * (1 - t) * bx + t * t * ex, (1 - t) ** 2 * y + 2 * t * (1 - t) * by + t * t * ey] as const;
  const way = (t: number) => Math.atan2((1 - t) * (by - y) + t * (ey - by), (1 - t) * (bx - x) + t * (ex - bx));
  for (let i = 1; i <= pairs; i++) {
    const t = 0.16 + (i / pairs) * 0.76;
    const [px, py] = on(t);
    const long = size * (1.08 - t * 0.3);
    const [one, other] = [leaf(px, py, long * (0.88 + random() * 0.24), way(t) + 0.72 + random() * 0.25, 0.14), leaf(px, py, long * (0.88 + random() * 0.24), way(t) - 0.72 - random() * 0.25, 0.14)];
    // The side towards the sun, which stands on the left.
    const isLeftLit = Math.sin(way(t) - 0.72) < Math.sin(way(t) + 0.72);
    found.light += isLeftLit ? other : one;
    found.leaves += isLeftLit ? one : other;
  }
  found.light += leaf(ex, ey, size * 0.72, way(1), 0.14);
  const olives = fruit.map((t, i) => {
    const [px, py] = on(t);
    const side = way(t) + (i % 2 ? 1 : -1) * (Math.PI / 2);
    return [Math.round((px + Math.cos(side) * 5) * 10) / 10, Math.round((py + Math.sin(side) * 3 + 6) * 10) / 10] as const;
  });
  return { ...found, olives };
}

const wood = (...strands: (readonly Joint[])[]) => ({ wood: strands.map((one) => strand(one)).join(''), woodLight: strands.map((one) => strand(one, -0.4, -0.1)).join('') });
const crown = (clumps: readonly Clump[], seed: number) => {
  const { mass, lit, shade } = foliage(clumps, seed, { size: 11, density: 0.55 });
  return { mass: mass + shade, massLight: lit };
};
const BARE = { mass: '', massLight: '' };

/** A wreath: leaves along a ring that is open at its top, the fruit between them. */
function wreath(cy: number, r: number): Bough[] {
  const random = seeded(4);
  const half = (side: 1 | -1): Bough => {
    const found = { twig: `M0 ${cy + r}A${r} ${r} 0 0 ${side > 0 ? 0 : 1} ${side * r * 0.5} ${cy - r * 0.866}`, leaves: '', light: '', olives: [] as [number, number][] };
    for (let i = 0; i < 10; i++) {
      const turn = Math.PI / 2 - side * (0.1 + i * 0.262);
      const [px, py] = [Math.cos(turn) * r, cy + Math.sin(turn) * r];
      const along = turn - side * (Math.PI / 2);
      const long = 14 + random() * 3;
      // The outer leaves are longer; between the inner ones the ring stays open.
      found[side < 0 ? 'light' : 'leaves'] += leaf(px, py, long, along + side * 0.62, 0.15);
      if (i % 2) found[side < 0 ? 'leaves' : 'light'] += leaf(px, py, long * 0.72, along + side * -0.6, 0.15);
      if (i % 3 === 1) found.olives.push([Math.round(px * 10) / 10, Math.round((py + 2) * 10) / 10]);
    }
    return found;
  };
  return [half(-1), half(1)];
}

export const KINDS: Readonly<Record<FlowerId, Kind>> = {
  // A young tree.
  daisy: {
    stand: 'none', foot: 0, middle: -66,
    ...wood([[1, 3, 10], [-2, -18, 7], [2, -40, 5.4], [0, -66, 3]]),
    ...crown([{ x: -13, y: -62, rx: 17, ry: 13 }, { x: 13, y: -64, rx: 18, ry: 14 }, { x: 0, y: -80, rx: 17, ry: 14 }], 5),
    boughs: [bough([0, -40, -12, -50, -29, -52], 4, 14, [0.5, 0.95], 1), bough([1, -46, -12, -66, -25, -78], 4, 14, [0.52, 0.98], 2), bough([1, -56, 0, -80, 4, -98], 4, 14, [0.4, 0.86], 3), bough([1, -46, 14, -64, 27, -76], 4, 14, [0.5, 0.98], 4), bough([1, -40, 14, -48, 30, -50], 4, 14, [0.5, 0.95], 5)]
  },
  // An old, gnarled little one.
  tulip: {
    stand: 'gnarled', foot: 0, middle: -56,
    ...wood([[-2, 4, 31], [-1, -8, 25], [2, -22, 23], [9, -34, 14], [20, -48, 5]], [[-4, -14, 16], [-6, -26, 16], [-12, -36, 11], [-22, -47, 5]], [[1, -24, 11], [-1, -40, 8], [-1, -58, 4]]),
    ...crown([{ x: -22, y: -54, rx: 17, ry: 11 }, { x: 20, y: -56, rx: 18, ry: 12 }, { x: 0, y: -68, rx: 20, ry: 13 }], 9),
    boughs: [bough([-16, -40, -24, -50, -31, -46], 3, 14, [0.55, 1], 6), bough([-12, -44, -22, -62, -30, -68], 3, 14, [0.5, 1], 7), bough([-2, -52, -4, -72, 2, -86], 4, 14, [0.3, 0.8], 8), bough([10, -44, 20, -62, 29, -70], 3, 14, [0.5, 1], 9), bough([15, -40, 24, -48, 31, -44], 3, 14, [0.55, 1], 10)]
  },
  // A branch in a tall amphora.
  cosmos: {
    stand: 'amphora', foot: -52, middle: -76,
    ...wood([[0, -46, 4], [-2, -62, 3.6], [3, -78, 2.6]]), ...BARE,
    boughs: [bough([-1, -58, -14, -80, -32, -78], 4, 15, [0.42, 0.7, 1], 11), bough([0, -64, -8, -90, -10, -106], 4, 14, [0.45, 0.85], 12), bough([1, -68, 10, -96, 24, -100], 4, 14, [0.4, 0.68, 1], 13), bough([0, -58, 18, -76, 33, -66], 4, 15, [0.42, 0.72, 1], 14)]
  },
  // A wreath that leans on a stone.
  pansy: { stand: 'stone', foot: -16, middle: -48, wood: '', woodLight: '', ...BARE, boughs: wreath(-48, 25) },
  // A clipped one in terracotta.
  bell: {
    stand: 'pot', foot: -30, middle: -72,
    ...wood([[1, -28, 7], [-1, -42, 5.4], [1, -58, 4]]),
    ...crown([{ x: -12, y: -68, rx: 17, ry: 17 }, { x: 12, y: -70, rx: 17, ry: 17 }, { x: 0, y: -82, rx: 18, ry: 14 }], 15),
    boughs: [bough([0, -56, -14, -56, -26, -60], 3, 13, [0.6, 1], 15), bough([0, -60, -14, -76, -23, -84], 3, 13, [0.5, 0.96], 16), bough([0, -64, 0, -84, 2, -98], 3, 13, [0.3, 0.8], 17), bough([0, -60, 14, -76, 24, -84], 3, 13, [0.5, 0.96], 18), bough([0, -56, 14, -56, 27, -60], 3, 13, [0.6, 1], 19)]
  },
  // A sapling tied to its stake.
  poppy: {
    stand: 'stake', foot: 0, middle: -66,
    ...wood([[-6, 3, 6], [-3, -24, 4.8], [2, -52, 3.8], [0, -80, 2.4]]), ...BARE,
    boughs: [bough([-1, -34, -14, -46, -28, -40], 3, 14, [0.5, 1], 20), bough([1, -46, 16, -56, 30, -48], 3, 14, [0.5, 1], 21), bough([1, -56, -14, -72, -27, -70], 4, 14, [0.4, 0.72, 1], 22), bough([1, -64, 14, -82, 27, -82], 4, 14, [0.4, 0.72, 1], 23), bough([0, -74, -3, -92, 0, -106], 3, 13, [0.4, 0.9], 24)]
  },
  // Sprigs in a jug.
  spire: {
    stand: 'jug', foot: -40, middle: -66, wood: '', woodLight: '', ...BARE,
    boughs: [bough([-3, -38, -12, -62, -32, -66], 5, 15, [0.45, 0.72, 1], 25), bough([-1, -38, -8, -72, -12, -96], 5, 14, [0.4, 0.66, 0.94], 26), bough([1, -38, 8, -74, 18, -94], 5, 14, [0.4, 0.66, 0.94], 27), bough([3, -38, 16, -58, 33, -60], 5, 15, [0.45, 0.72, 1], 28)]
  }
};
