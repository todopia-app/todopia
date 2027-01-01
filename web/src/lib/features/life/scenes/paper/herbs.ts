import type { FlowerId } from '../../../../life/domain/types';
import { turned } from './ink';

/** A plate from a flora. Everything stands on 0,0 and is up to 122 high; the head is drawn around 0,0 and put on `top`. */
export interface Plate {
  top: number;
  stem: string;
  leaves: string[];
  /** Fine lines on the leaves and between them. */
  veins: string;
  /** The open head, from back to front. */
  petals: { d: string; tone: 'plain' | 'light' | 'deep' | 'core' }[];
  /** Fine lines on the petals. */
  lines: string;
}

const around = (count: number, path: string, from = 0): string[] => Array.from({ length: count }, (_, i) => turned(path, from + (360 / count) * i));
const all = (paths: string[], tone: Plate['petals'][number]['tone']) => paths.map((d) => ({ d, tone }));
const circle = (r: number, x = 0, y = 0) => `M${x - r} ${y}C${x - r} ${y - r * 1.34} ${x + r} ${y - r * 1.34} ${x + r} ${y}C${x + r} ${y + r * 1.34} ${x - r} ${y + r * 1.34} ${x - r} ${y}Z`;

const LANCE = 'M0 0C-9 -14 -9 -34 0 -50C9 -34 9 -14 0 0Z';
const OVAL = 'M0 0C-14 -8 -15 -26 0 -36C15 -26 14 -8 0 0Z';
const BLADE = 'M0 0C-10 -24 -8 -52 2 -76C8 -50 9 -22 0 0Z';
const BELL = 'M0 -4C7 -4 9 4 9 11L13 17L6 15L0 19L-6 15L-13 17L-9 11C-9 4 -7 -4 0 -4Z';

const bells = [
  { x: -13, y: 2, turn: 14 },
  { x: 14, y: -6, turn: -16 },
  { x: -11, y: -20, turn: 18 },
  { x: 11, y: -29, turn: -20 },
  { x: 1, y: -42, turn: 6 }
];
const SPIRE = Array.from({ length: 8 }, (_, i) => ({ y: 8 - i * 8.4, size: 1 - i * 0.095 }));

export const PLATES: Record<FlowerId, Plate> = {
  daisy: {
    top: -88,
    stem: 'M0 0C4 -26 -4 -58 0 -88',
    leaves: [turned(OVAL, -62, 0, -4), turned(OVAL, 58, 1, -8), turned('M0 0C-6 -8 -6 -18 0 -26C6 -18 6 -8 0 0Z', 48, -1, -46)],
    veins: `${turned('M0 0L0 -30', -62, 0, -4)}${turned('M0 0L0 -30', 58, 1, -8)}`,
    petals: [...all(around(13, 'M0 -5C-6 -13 -5 -26 0 -30C5 -26 6 -13 0 -5Z'), 'plain'), { d: circle(8), tone: 'core' }],
    lines: around(13, 'M0 -12L0 -23').join('')
  },
  tulip: {
    top: -84,
    stem: 'M0 0C-2 -30 3 -58 0 -84',
    leaves: [turned(BLADE, -17, -1, 0), turned(BLADE, 21, 1, -2)],
    veins: `${turned('M0 -4C-1 -28 0 -48 2 -68', -17, -1, 0)}${turned('M0 -4C-1 -28 0 -48 2 -68', 21, 1, -2)}`,
    petals: [
      { d: 'M-17 -30C-20 -8 -14 6 0 8C14 6 20 -8 17 -30C12 -26 8 -20 6 -14C5 -24 3 -32 0 -37C-3 -32 -5 -24 -6 -14C-8 -20 -12 -26 -17 -30Z', tone: 'plain' },
      { d: 'M0 -36C-11 -24 -12 -2 0 8C12 -2 11 -24 0 -36Z', tone: 'light' }
    ],
    lines: 'M0 -28L0 -2M-4 -20L-4 -4M4 -20L4 -4M-13 -20C-14 -10 -12 -4 -8 0M13 -20C14 -10 12 -4 8 0'
  },
  cosmos: {
    top: -92,
    stem: 'M0 0C-3 -30 4 -60 0 -92M0 -40C8 -52 14 -56 17 -66',
    leaves: [],
    veins:
      'M0 -14C-10 -20 -22 -22 -32 -30M-10 -19L-14 -30M-17 -22L-23 -32M-12 -20L-24 -17M-20 -24L-34 -22M0 -24C10 -30 20 -34 28 -44M9 -29L10 -41M16 -33L18 -46M10 -30L24 -28M18 -35L32 -36M17 -66C14 -72 16 -78 20 -78C24 -76 22 -69 17 -66',
    petals: [...all(around(8, 'M0 -4C-10 -12 -12 -24 -8 -30L-3 -27L0 -31L3 -27L8 -30C12 -24 10 -12 0 -4Z'), 'plain'), { d: circle(6.5), tone: 'core' }],
    lines: around(8, 'M0 -9L0 -24M-3 -12L-4 -22M3 -12L4 -22').join('')
  },
  pansy: {
    top: -80,
    stem: 'M0 0C5 -24 -5 -54 0 -80',
    leaves: [turned(OVAL, -50, 0, -10), turned(OVAL, 54, 0, -22), turned(OVAL, -70, 0, -34)],
    veins: `${turned('M0 0L0 -30M0 -12L-7 -19M0 -12L7 -19', -50, 0, -10)}${turned('M0 0L0 -30M0 -12L-7 -19M0 -12L7 -19', 54, 0, -22)}${turned('M0 0L0 -28', -70, 0, -34)}`,
    petals: [
      { d: circle(13, -10, -15), tone: 'deep' },
      { d: circle(13, 10, -15), tone: 'deep' },
      { d: circle(12.5, -14, 1), tone: 'plain' },
      { d: circle(12.5, 14, 1), tone: 'plain' },
      { d: 'M0 -4C-12 0 -18 12 -9 20C-5 23 -2 20 0 19C2 20 5 23 9 20C18 12 12 0 0 -4Z', tone: 'light' },
      { d: circle(3.4, 0, -2), tone: 'core' }
    ],
    lines: 'M-4 0L-15 -1M-4 2L-14 6M4 0L15 -1M4 2L14 6M0 3L0 14M-3 3L-6 13M3 3L6 13'
  },
  bell: {
    top: -76,
    stem: 'M0 0C-3 -26 3 -52 0 -76C-1 -92 1 -106 1 -118',
    leaves: [turned(LANCE, -42, 0, -6), turned(LANCE, 38, 0, -14), turned('M0 0C-6 -9 -6 -22 0 -32C6 -22 6 -9 0 0Z', -46, 0, -40)],
    veins: `${turned('M0 0L0 -44', -42, 0, -6)}${turned('M0 0L0 -44', 38, 0, -14)}M0 -72L-12 -76M0 -78L13 -84M0 -92L-10 -98M0 -102L10 -107`,
    petals: bells.map(({ x, y, turn }, i) => ({ d: turned(BELL, turn, x, y), tone: i % 2 ? 'light' : 'plain' })),
    lines: bells.map(({ x, y, turn }) => turned('M0 0L0 13M-4 1L-5 11M4 1L5 11', turn, x, y)).join('')
  },
  poppy: {
    top: -88,
    stem: 'M0 0C6 -28 -6 -60 0 -88M1 -34C-10 -46 -20 -52 -22 -64',
    leaves: [
      turned('M0 0C-4 -8 -14 -8 -12 -16C-6 -14 -14 -24 -9 -28C-6 -24 -6 -36 0 -44C6 -36 6 -24 9 -28C14 -24 6 -14 12 -16C14 -8 4 -8 0 0Z', -56, 0, -6),
      turned('M0 0C-4 -8 -14 -8 -12 -16C-6 -14 -14 -24 -9 -28C-6 -24 -6 -36 0 -44C6 -36 6 -24 9 -28C14 -24 6 -14 12 -16C14 -8 4 -8 0 0Z', 52, 1, -12)
    ],
    veins: `${turned('M0 0L0 -38', -56, 0, -6)}${turned('M0 0L0 -38', 52, 1, -12)}M-22 -64C-29 -68 -28 -78 -22 -79C-16 -78 -15 -68 -22 -64`,
    petals: [
      { d: 'M0 2C-14 -2 -26 -14 -21 -27C-14 -35 -5 -30 0 -33C5 -30 14 -35 21 -27C26 -14 14 -2 0 2Z', tone: 'deep' },
      { d: 'M-2 6C-14 14 -29 10 -31 -4C-32 -14 -24 -19 -15 -16C-7 -12 -2 -4 -2 6Z', tone: 'plain' },
      { d: 'M2 6C14 14 29 10 31 -4C32 -14 24 -19 15 -16C7 -12 2 -4 2 6Z', tone: 'plain' },
      { d: 'M0 -7C-12 -4 -19 8 -11 17C-6 21 -3 18 0 20C3 18 6 21 11 17C19 8 12 -4 0 -7Z', tone: 'light' },
      { d: circle(5, 0, -6), tone: 'core' }
    ],
    lines: 'M0 -13L0 -20M-5 -11L-9 -17M5 -11L9 -17M-7 -7L-14 -8M7 -7L14 -8M-6 -2L-11 2M6 -2L11 2M-4 6L-6 14M4 6L6 14M0 5L0 15'
  },
  spire: {
    top: -68,
    stem: 'M0 0C3 -22 -3 -46 0 -68C0 -88 0 -104 0 -120',
    leaves: [-74, -38, 6, 44, 78].map((turn) => turned('M0 0C-5 -8 -6 -22 0 -32C6 -22 5 -8 0 0Z', turn, 0, -18)),
    veins: [-74, -38, 6, 44, 78].map((turn) => turned('M0 0L0 -26', turn, 0, -18)).join(''),
    petals: SPIRE.flatMap(({ y, size }, i) => [
      { d: turned(`M0 0C${-6 * size} ${-9 * size} ${-3 * size} ${-17 * size} ${4 * size} ${-17 * size}C${9 * size} ${-12 * size} ${7 * size} ${-3 * size} 0 0Z`, -64, 0, y), tone: i % 2 ? ('light' as const) : ('plain' as const) },
      { d: turned(`M0 0C${6 * size} ${-9 * size} ${3 * size} ${-17 * size} ${-4 * size} ${-17 * size}C${-9 * size} ${-12 * size} ${-7 * size} ${-3 * size} 0 0Z`, 64, 0, y), tone: i % 2 ? ('plain' as const) : ('deep' as const) }
    ]),
    lines: 'M-3 -60C-3 -66 0 -70 0 -70C0 -70 3 -66 3 -60'
  }
};
/** What stands on every stem until the plant is finished. */
export const BUD = 'M0 4C-9 -1 -9 -13 0 -22C9 -13 9 -1 0 4Z';
export const BUD_LINES = 'M0 3L0 -14M-7 -3C-3 -5 -1 -8 0 -12M7 -3C3 -5 1 -8 0 -12';
