import { seeded } from '../../../../life/domain/misc';

/** How the grove is drawn: gnarled wood as ribbons of changing width, leaves one by one, dry walls stone by stone. */

export type Joint = readonly [x: number, y: number, width: number];
type Point = readonly [x: number, y: number];

const near = (value: number) => Math.round(value * 10) / 10;
const at = ([x, y]: Point) => `${near(x)} ${near(y)}`;

/** A closed curve through the middles of its points. */
function round(points: readonly Point[]): string {
  const middle = (i: number): Point => {
    const [a, b] = [points[i % points.length]!, points[(i + 1) % points.length]!];
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  };
  return `M${at(middle(0))}${points.map((_, i) => `Q${at(points[(i + 1) % points.length]!)} ${at(middle(i + 1))}`).join('')}Z`;
}

/** Points along a Catmull-Rom curve through the joints. */
function along(joints: readonly Joint[], steps: number): Joint[] {
  const found: Joint[] = [];
  for (let i = 0; i < joints.length - 1; i++) {
    const four = [joints[Math.max(0, i - 1)]!, joints[i]!, joints[i + 1]!, joints[Math.min(joints.length - 1, i + 2)]!] as const;
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      const value = (k: 0 | 1 | 2) => {
        const [a, b, c, d] = [four[0][k], four[1][k], four[2][k], four[3][k]];
        return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3);
      };
      found.push([value(0), value(1), value(2)]);
    }
  }
  return [...found, joints.at(-1)!];
}

/** A strand of wood along its joints; `from` and `to` say which part of its width, -0.5 is its left side on the way up. */
export function strand(joints: readonly Joint[], from = -0.5, to = 0.5, steps = 3): string {
  const line = along(joints, steps);
  const side = (share: number): Point[] =>
    line.map(([x, y, width], i) => {
      const [before, after] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
      const [dx, dy] = [after[0] - before[0], after[1] - before[1]];
      const long = Math.hypot(dx, dy) || 1;
      return [x - (dy / long) * width * share, y + (dx / long) * width * share];
    });
  return round([...side(from), ...side(to).reverse()]);
}

/** Old wood: the outline of a strand with knots and hollows in it. */
export function gnarled(joints: readonly Joint[], seed: number, rough = 0.05): string {
  const random = seeded(seed);
  return strand(along(joints, 3).map(([x, y, width]): Joint => [x + (random() - 0.5) * width * rough, y, width * (1 + (random() - 0.5) * 2 * rough)]), -0.5, 0.5, 2);
}

/** The grain of old wood: `count` tapering furrows that follow a strand between two shares of its width and wind by `twist`. */
export function grain(joints: readonly Joint[], count: number, seed: number, { from = -0.46, to = 0.46, twist = 0.3, thick = 0.05 } = {}): string {
  const random = seeded(seed);
  const line = along(joints, 5);
  let d = '';
  for (let i = 0; i < count; i++) {
    const start = Math.floor(random() * line.length * 0.7);
    const end = Math.min(line.length - 1, start + Math.round(line.length * (0.28 + random() * 0.5)));
    const share = from + ((i + random() * 0.8) / count) * (to - from);
    const furrow: Joint[] = [];
    for (let k = start; k <= end; k += 2) {
      const [x, y, width] = line[k]!;
      const [a, b] = [line[Math.max(0, k - 1)]!, line[Math.min(line.length - 1, k + 1)]!];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const long = Math.hypot(dx, dy) || 1;
      const t = (k - start) / Math.max(1, end - start);
      const off = Math.max(-0.47, Math.min(0.47, share + twist * (k / line.length - 0.5) + Math.sin(k * 0.9 + i) * 0.012)) * width;
      furrow.push([x - (dy / long) * off, y + (dx / long) * off, Math.max(0.5, width * thick * Math.sin(Math.PI * (0.06 + t * 0.9)) * (0.6 + random() * 0.8))]);
    }
    if (furrow.length > 2) d += strand(furrow, -0.5, 0.5, 2);
  }
  return d;
}

/** One narrow leaf from its stalk. */
export function leaf(x: number, y: number, long: number, turn: number, wide = 0.15): string {
  const [dx, dy] = [Math.cos(turn) * long, Math.sin(turn) * long];
  const [px, py] = [-dy * wide * 2, dx * wide * 2];
  return `M${near(x)} ${near(y)}q${near(dx * 0.42 + px)} ${near(dy * 0.42 + py)} ${near(dx)} ${near(dy)}q${near(-dx * 0.58 - px)} ${near(-dy * 0.58 - py)} ${near(-dx)} ${near(-dy)}Z`;
}

export interface Clump {
  x: number;
  y: number;
  rx: number;
  ry: number;
}
export interface Foliage {
  mass: string;
  /** Where the light falls on the mass. */
  lit: string;
  shade: string;
  leaves: string;
  light: string;
  silver: string;
}
/** Clumps of leaves lit from the upper left: a soft mass and the single leaves in and around it, in four tones. */
export function foliage(clumps: readonly Clump[], seed: number, { size = 16, density = 1 } = {}): Foliage {
  const random = seeded(seed);
  const tones: Foliage = { mass: '', lit: '', shade: '', leaves: '', light: '', silver: '' };
  for (const { x, y, rx, ry } of clumps) {
    const lump = (cx: number, cy: number, share: number) => {
      const corners = 15;
      return round(
        Array.from({ length: corners }, (_, i): Point => {
          const turn = (i / corners) * Math.PI * 2;
          const reach = (0.76 + random() * 0.32) * share;
          return [cx + Math.cos(turn) * rx * reach, cy + Math.sin(turn) * ry * reach];
        })
      );
    };
    tones.mass += lump(x, y, 1);
    tones.lit += lump(x - rx * 0.36, y - ry * 0.22, 0.44) + lump(x + rx * 0.14, y - ry * 0.4, 0.42) + lump(x + rx * 0.42, y + ry * 0.02, 0.3);
    const count = Math.round(((rx * ry) / (size * size)) * 5.4 * density);
    for (let i = 0; i < count; i++) {
      const turn = random() * Math.PI * 2;
      const reach = Math.sqrt(random()) * 1.04;
      const [dx, dy] = [Math.cos(turn) * reach, Math.sin(turn) * reach];
      // Outwards, and drooping with their own weight.
      const way = Math.atan2(Math.sin(turn) * 0.8 + 0.42, Math.cos(turn)) + (random() - 0.5) * 1.5;
      const one = leaf(x + dx * rx, y + dy * ry, size * (0.7 + random() * 0.6), way);
      const lit = -dx * 0.55 - dy * 0.8 + (random() - 0.5) * 0.9;
      if (random() < 0.13) tones.silver += one;
      else if (lit > 0.42) tones.light += one;
      else if (lit > -0.3) tones.leaves += one;
      else tones.shade += one;
    }
  }
  return tones;
}

export interface Tree {
  x: number;
  y: number;
  scale: number;
  /** Which of the shapes. */
  kind: number;
}
const SHAPES: readonly { wood: readonly (readonly Joint[])[]; clumps: readonly Clump[] }[] = [
  {
    wood: [
      [[-6, 3, 16], [-3, -12, 11], [-8, -26, 8], [-20, -40, 4]],
      [[7, 3, 13], [2, -13, 11], [8, -28, 7], [19, -44, 3]]
    ],
    clumps: [{ x: -20, y: -46, rx: 21, ry: 13 }, { x: 18, y: -48, rx: 23, ry: 14 }, { x: -2, y: -60, rx: 23, ry: 14 }, { x: 36, y: -38, rx: 13, ry: 8 }]
  },
  {
    wood: [
      [[-8, 3, 18], [-1, -10, 13], [6, -24, 10], [2, -40, 5]],
      [[9, 3, 12], [4, -12, 10], [-6, -26, 7], [-20, -36, 3]]
    ],
    clumps: [{ x: -26, y: -40, rx: 17, ry: 10 }, { x: 4, y: -50, rx: 28, ry: 16 }, { x: 28, y: -42, rx: 16, ry: 10 }]
  }
];
/** Many small olive trees in one tone each of wood, mass, light and silver. */
export function grove(trees: readonly Tree[], seed: number): { wood: string; mass: string; light: string; silver: string; ground: string } {
  const all = { wood: '', mass: '', light: '', silver: '', ground: '' };
  trees.forEach(({ x, y, scale, kind }, i) => {
    const { wood, clumps } = SHAPES[kind % SHAPES.length]!;
    const turned = i % 3 === 1 ? -1 : 1;
    const placed = clumps.map((one) => ({ x: x + one.x * scale * turned, y: y + one.y * scale, rx: one.rx * scale, ry: one.ry * scale }));
    all.wood += wood.map((joints) => strand(joints.map(([jx, jy, width]): Joint => [x + jx * scale * turned, y + jy * scale, width * scale]), -0.5, 0.5, 2)).join('');
    const leaves = foliage(placed, seed + i, { size: 10 * scale + 1, density: 0.62 });
    all.mass += leaves.mass + leaves.shade;
    all.light += leaves.light + leaves.leaves;
    all.silver += leaves.silver;
    all.ground += `M${near(x - 26 * scale)} ${near(y + 2)}a${near(38 * scale)} ${near(5 * scale)} 0 1 1 ${near(76 * scale)} 0a${near(38 * scale)} ${near(5 * scale)} 0 1 1 ${near(-76 * scale)} 0Z`;
  });
  return all;
}

/** A dry-stone wall that follows `top`: flat capstones, under them stones of every size, and shadow in the joints. */
export function wall(from: number, to: number, top: (x: number) => number, high: (x: number) => number, stone: number, seed: number): { stones: string; pale: string; dark: string } {
  const random = seeded(seed);
  const tones = { stones: '', pale: '', dark: '' };
  const lay = (x: number, wide: number, down: number, tall: number, isCap = false) => {
    const y = (px: number) => top(Math.min(to, Math.max(from, px))) + down;
    const [cut, rough] = [Math.min(tall, wide) * 0.26, tall * 0.16];
    const jut = () => (random() - 0.5) * rough;
    const [left, right] = [x + 0.6, x + wide - 0.6];
    const [upper, lower] = [0.4, tall - 0.8];
    const corners: Point[] = [
      [left + cut, y(left) + upper + jut()],
      [(left + right) / 2, y((left + right) / 2) + upper + jut()],
      [right - cut, y(right) + upper + jut()],
      [right + jut(), y(right) + upper + cut],
      [right + jut(), y(right) + lower - cut],
      [right - cut, y(right) + lower + jut()],
      [left + cut, y(left) + lower + jut()],
      [left + jut(), y(left) + lower - cut],
      [left + jut(), y(left) + upper + cut]
    ];
    const tone = random();
    tones[isCap ? (tone < 0.72 ? 'pale' : 'stones') : tone < 0.2 ? 'pale' : tone < 0.5 ? 'dark' : 'stones'] += `M${corners.map(at).join('L')}Z`;
  };
  for (let x = from; x < to; ) {
    const wide = stone * (0.8 + random() * 0.9);
    lay(x, wide, 0, high(x) * 0.27, true);
    x += wide;
  }
  for (let x = from - 4; x < to; ) {
    const wide = stone * (0.45 + random() * 0.6);
    const [begin, tall] = [high(x) * 0.27, high(x) * 0.73];
    const split = random();
    const parts = split < 0.24 ? [1] : split < 0.72 ? [0.4 + random() * 0.24] : [0.3 + random() * 0.08, 0.34];
    let down = begin;
    for (const part of [...parts, 1 - parts.reduce((sum, one) => sum + one, 0)]) {
      if (part < 0.05) continue;
      lay(x + (random() - 0.5) * 3, wide, down, tall * part);
      down += tall * part;
    }
    x += wide;
  }
  return tones;
}
