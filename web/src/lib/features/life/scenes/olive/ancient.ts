import { foliage, gnarled, grain, leaf, strand, type Clump, type Foliage, type Joint } from './draw';
import { seeded } from '../../../../life/domain/misc';

/** The tree of a thousand years: a trunk as wide as it is high, its boughs, and a crown in clumps with sky between them. */

interface Wood {
  body: string;
  light: string;
  shade: string;
  furrows: string;
  ridges: string;
}
function wood(joints: readonly Joint[], seed: number, lines: number, rough = 0.05): Wood {
  return {
    body: gnarled(joints, seed, rough),
    light: strand(joints, -0.47, -0.24),
    shade: strand(joints, 0.2, 0.5),
    furrows: grain(joints, lines, seed + 1),
    ridges: grain(joints, Math.ceil(lines * 0.7), seed + 2, { from: -0.45, to: 0.2, thick: 0.028 })
  };
}

const CORE: readonly Joint[] = [[1244, 490, 120], [1244, 462, 176], [1244, 430, 184], [1243, 400, 176], [1243, 340, 172], [1246, 296, 150], [1248, 270, 90]];
/** Each strand comes out of a root and goes up into a bough. The first are behind. */
const STRANDS: readonly { joints: readonly Joint[]; isShaded: boolean }[] = [
  { isShaded: false, joints: [[1132, 505, 8], [1170, 488, 34], [1202, 444, 52], [1214, 386, 58], [1216, 326, 62], [1214, 268, 58], [1202, 200, 44], [1190, 120, 32], [1182, 30, 18]] },
  { isShaded: true, joints: [[1368, 505, 8], [1322, 490, 34], [1288, 448, 54], [1276, 390, 60], [1268, 330, 64], [1268, 272, 60], [1284, 204, 46], [1304, 130, 32], [1318, 40, 18]] },
  { isShaded: true, joints: [[1486, 498, 8], [1412, 482, 32], [1356, 452, 54], [1324, 402, 66], [1312, 346, 72], [1322, 288, 74], [1356, 224, 60], [1406, 162, 44], [1454, 110, 30], [1494, 70, 18]] },
  { isShaded: false, joints: [[1012, 499, 7], [1082, 480, 30], [1136, 450, 54], [1168, 402, 68], [1178, 346, 74], [1168, 290, 76], [1130, 230, 62], [1078, 184, 46], [1022, 150, 32], [962, 118, 18], [914, 104, 8]] }
];
export const TRUNK = { core: gnarled(CORE, 7, 0.04), strands: STRANDS.map(({ joints, isShaded }, i) => ({ isShaded, ...wood(joints, 60 + i * 5, 11, 0.035) })) };

/** Behind the boughs, and before them: each part is moved by the wind for itself. */
const CROWN: readonly (readonly Clump[])[] = [
  [{ x: 1120, y: 40, rx: 100, ry: 56 }, { x: 1262, y: 76, rx: 84, ry: 50 }, { x: 1376, y: 54, rx: 96, ry: 60 }, { x: 1010, y: 56, rx: 62, ry: 34 }],
  [{ x: 904, y: 110, rx: 42, ry: 24 }, { x: 954, y: 78, rx: 54, ry: 34 }, { x: 984, y: 134, rx: 48, ry: 26 }, { x: 1044, y: 104, rx: 58, ry: 36 }, { x: 1078, y: 150, rx: 44, ry: 22 }],
  [{ x: 1036, y: 12, rx: 78, ry: 42 }, { x: 1106, y: 82, rx: 64, ry: 40 }, { x: 1186, y: 24, rx: 80, ry: 48 }, { x: 1166, y: 112, rx: 56, ry: 30 }],
  [{ x: 1284, y: 8, rx: 86, ry: 50 }, { x: 1334, y: 92, rx: 60, ry: 36 }, { x: 1404, y: 88, rx: 64, ry: 42 }, { x: 1436, y: 14, rx: 66, ry: 50 }, { x: 1424, y: 160, rx: 48, ry: 30 }]
];
export const CROWNS: readonly Foliage[] = CROWN.map((clumps, i) => foliage(clumps, 40 + i, { size: 13, density: 1.25 }));

interface Spray {
  x: number;
  y: number;
  twig: string;
  leaves: string;
  light: string;
  olives: readonly { x: number; y: number }[];
}
/** A twig that arches out of the crown with its leaves in pairs and a few olives. */
function spray(x: number, y: number, [cx, cy]: readonly [number, number], [ex, ey]: readonly [number, number], seed: number): Spray {
  const random = seeded(seed);
  const found = { x, y, twig: `M${x} ${y}q${cx} ${cy} ${ex} ${ey}`, leaves: '', light: '', olives: [] as { x: number; y: number }[] };
  const pairs = 6;
  for (let i = 1; i <= pairs; i++) {
    const t = i / (pairs + 0.6);
    const [px, py] = [x + 2 * t * (1 - t) * cx + t * t * ex, y + 2 * t * (1 - t) * cy + t * t * ey];
    const way = Math.atan2(2 * (1 - t) * cy + 2 * t * (ey - cy), 2 * (1 - t) * cx + 2 * t * (ex - cx));
    const size = 25 - t * 7;
    found.light += leaf(px, py, size * (0.85 + random() * 0.3), way + 0.62 + random() * 0.3, 0.12);
    found.leaves += leaf(px, py, size * (0.85 + random() * 0.3), way - 0.62 - random() * 0.3, 0.12);
    if (i % 2 === seed % 2) found.olives.push({ x: Math.round(px + 2), y: Math.round(py + 9) });
  }
  found.leaves += leaf(x + ex, y + ey, 18, Math.atan2(ey - cy, ex - cx), 0.12);
  return found;
}
export const SPRAYS: readonly Spray[] = [spray(906, 118, [-34, 2], [-46, 46], 3), spray(972, 148, [-24, 14], [-30, 62], 8), spray(1060, 126, [-10, 26], [-26, 56], 5)];
