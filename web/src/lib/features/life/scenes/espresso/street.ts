import { seeded } from '../../../../life/domain/misc';

/** The street behind the glass runs to one point; everything out of focus is a disc of light on the way there. */
export const END = { x: 905, y: 292 };

export type Glow = 'amber' | 'gold' | 'white' | 'red' | 'teal' | 'rose';
export const GLOWS: Readonly<Record<Glow, string>> = { amber: '#ffb257', gold: '#ffd188', white: '#fff1d6', red: '#ff6a4d', teal: '#74d3c2', rose: '#ff9c93' };

export interface Light {
  x: number;
  y: number;
  r: number;
  glow: Glow;
  strength: number;
}

/** Lamps on both sides: the nearer, the bigger, softer and higher. */
const lamps = (side: 1 | -1, rise: number): Light[] =>
  [0.1, 0.18, 0.29, 0.44, 0.64, 0.92].map((near) => ({ x: END.x + side * near * 540, y: 270 - near * rise, r: 4.5 + near * 33, glow: near === 0.29 ? 'gold' : 'amber', strength: 0.95 - near * 0.42 }));

const random = seeded(23);
/** Far cars and shop lights, small, where the street ends. */
const far: Light[] = Array.from({ length: 27 }, (_, i) => {
  const near = 0.04 + random() ** 1.6 * 0.5;
  return { x: END.x + (random() < 0.5 ? -1 : 1) * near * 520, y: 290 + near * (random() * 80 - 34), r: 3.5 + near * 30, glow: (['gold', 'white', 'red', 'amber', 'gold', 'teal'] as const)[i % 6]!, strength: 0.85 - near * 0.7 + random() * 0.1 };
});

export const LIGHTS: readonly Light[] = [
  ...lamps(-1, 66),
  ...lamps(1, 128),
  ...far,
  // Shop windows and signs on the way.
  { x: 330, y: 300, r: 34, glow: 'gold', strength: 0.42 },
  { x: 236, y: 322, r: 25, glow: 'rose', strength: 0.4 },
  { x: 118, y: 304, r: 42, glow: 'amber', strength: 0.36 },
  { x: 470, y: 306, r: 24, glow: 'teal', strength: 0.36 },
  { x: 1204, y: 274, r: 26, glow: 'rose', strength: 0.46 },
  { x: 1262, y: 308, r: 34, glow: 'gold', strength: 0.42 },
  { x: 1392, y: 288, r: 42, glow: 'amber', strength: 0.42 },
  { x: 1020, y: 226, r: 9, glow: 'teal', strength: 0.8 },
  { x: 1132, y: 206, r: 12, glow: 'gold', strength: 0.4 },
  { x: 1306, y: 206, r: 17, glow: 'gold', strength: 0.32 },
  { x: 1172, y: 296, r: 21, glow: 'amber', strength: 0.5 },
  { x: 1330, y: 322, r: 30, glow: 'red', strength: 0.26 },
  { x: 604, y: 288, r: 27, glow: 'gold', strength: 0.36 },
  { x: 402, y: 316, r: 40, glow: 'amber', strength: 0.26 }
].map((light) => ({ ...light, x: Math.round(light.x), y: Math.round(light.y), r: Math.round(light.r * 10) / 10 }) as Light);

export const SHOPS = [
  { x: 120, y: 316, rx: 230, ry: 62 },
  { x: 430, y: 312, rx: 210, ry: 48 },
  { x: 690, y: 304, rx: 150, ry: 32 },
  { x: 1090, y: 306, rx: 130, ry: 34 },
  { x: 1300, y: 314, rx: 220, ry: 66 }
];

export interface House {
  tone: 'b1' | 'b2' | 'b3';
  d: string;
}
/** From far to near. The roofs run to `END`. */
export const HOUSES: readonly House[] = [
  { tone: 'b1', d: 'M780 320V252L812 236L846 250L868 246L880 236L894 248H934V222Q934 208 945 198L948 178L951 198Q962 208 962 222V250L990 238L1030 252V320Z' },
  { tone: 'b2', d: 'M620 330V124L652 110V96H666V122L706 158L722 190L798 236V250L850 268V300Z' },
  { tone: 'b2', d: 'M968 300V268L1040 236V218L1058 206L1110 186V166H1124V180L1212 142V330Z' },
  { tone: 'b3', d: 'M-40 400V-40H536L610 26V8H630V46L684 96V318Z' },
  { tone: 'b3', d: 'M1160 326V168L1196 128L1246 104V74H1266V94L1330 62L1480 -10V400Z' }
];

export interface Drop {
  x: number;
  y: number;
  size: number;
}
const wet = seeded(41);
/** Drops that hang on the glass: none behind the greeting, only fine ones where it stands on a phone. */
export const DROPS: readonly Drop[] = Array.from({ length: 100 }, () => ({ x: Math.round(wet() * 1440), y: Math.round(10 + wet() * 360), size: Math.round((0.35 + wet() ** 3 * 1.15) * 100) / 100 })).filter(({ x, y, size }) => y > (x > 1000 ? 0 : x > 660 ? 196 : 236) || (x > 660 && size < 0.5));

export interface Runner extends Drop {
  /** How far it runs. */
  run: number;
  seconds: number;
  isLate: boolean;
}
export const RUNNERS: readonly Runner[] = [
  { x: 688, y: 62, size: 1.2, run: 268, seconds: 17.3, isLate: false },
  { x: 806, y: 26, size: 1, run: 312, seconds: 23.9, isLate: true },
  { x: 968, y: 96, size: 1.35, run: 246, seconds: 14.7, isLate: false },
  { x: 1046, y: 18, size: 1.05, run: 330, seconds: 26.3, isLate: true },
  { x: 1180, y: 150, size: 1.2, run: 196, seconds: 19.1, isLate: false },
  { x: 1236, y: 40, size: 1, run: 300, seconds: 21.7, isLate: true },
  { x: 1408, y: 88, size: 1.3, run: 262, seconds: 16.1, isLate: false },
  { x: 398, y: 246, size: 1, run: 116, seconds: 29.3, isLate: true }
];
