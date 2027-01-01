import type { HourLook } from '../../art/day.svelte';
import { seeded } from '../../../../life/domain/misc';

type Part = 's1' | 's2' | 's3' | 's4' | 'sun1' | 'sun2' | 'sea1' | 'sea2' | 'far' | 'near' | 'edge' | 'ground1' | 'ground2' | 'grid';

/** The bay by the hour: ultraviolet by day, magenta and orange towards sunset, black and cyan at night. */
export const LOOKS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.6, colours: { s1: '#06051c', s2: '#1a1252', s3: '#5a2794', s4: '#ff78b4', sun1: '#ffe08a', sun2: '#ff4f9f', sea1: '#8a3a9e', sea2: '#170c42', far: '#2c1662', near: '#0a0620', edge: '#b04cff', ground1: '#1c0d46', ground2: '#070316', grid: '#c04dff', ink: '#fff4fb' } },
  { hour: 8, night: 0.1, colours: { s1: '#0b1650', s2: '#2b2f9e', s3: '#8b4ad2', s4: '#ffa3cf', sun1: '#fff0a0', sun2: '#ff6aa8', sea1: '#a85fd0', sea2: '#24208a', far: '#4a2f9c', near: '#150c44', edge: '#ff6fd0', ground1: '#2f1c86', ground2: '#0d0734', grid: '#ff63cf', ink: '#ffffff' } },
  { hour: 12.5, night: 0, colours: { s1: '#0a2072', s2: '#2743bd', s3: '#8264e8', s4: '#ffb7e2', sun1: '#fff6ae', sun2: '#ff7fb4', sea1: '#9d7af0', sea2: '#2136ad', far: '#4d44b8', near: '#170f55', edge: '#4ff0ff', ground1: '#33289c', ground2: '#0e0a40', grid: '#ff6ad8', ink: '#ffffff' } },
  { hour: 17, night: 0.15, colours: { s1: '#160a48', s2: '#571a86', s3: '#d43a92', s4: '#ffb067', sun1: '#ffec7a', sun2: '#ff3d86', sea1: '#e0558e', sea2: '#3a1470', far: '#5a1c78', near: '#160838', edge: '#ff9a4d', ground1: '#3d126c', ground2: '#0d0526', grid: '#ff4fb8', ink: '#fff6fb' } },
  { hour: 19.3, night: 0.6, colours: { s1: '#0a0526', s2: '#340f63', s3: '#a81f80', s4: '#ff6d5c', sun1: '#ffd257', sun2: '#ff2c7c', sea1: '#b52c78', sea2: '#1f0a48', far: '#380f58', near: '#0b0420', edge: '#ff4fa8', ground1: '#270b4e', ground2: '#080318', grid: '#ff3fae', ink: '#fff4fb' } },
  { hour: 21.5, night: 0.95, colours: { s1: '#010109', s2: '#090827', s3: '#22135c', s4: '#6a27a4', sun1: '#ffd257', sun2: '#ff2c7c', sea1: '#3f2188', sea2: '#080720', far: '#170c40', near: '#04030f', edge: '#2fe6ff', ground1: '#120a36', ground2: '#03020b', grid: '#7a4dff', ink: '#f2fbff' } },
  { hour: 24, night: 1, colours: { s1: '#000004', s2: '#030414', s3: '#0a1138', s4: '#123f78', sun1: '#ffd257', sun2: '#ff2c7c', sea1: '#134878', sea2: '#030614', far: '#0a1236', near: '#02030b', edge: '#2fe6ff', ground1: '#071026', ground2: '#010207', grid: '#22c7e8', ink: '#f2fbff' } }
];

export const HORIZON = 316;
/** Two low capes, so that neither shore ends in a wall. */
export const CAPES = `M-10 ${HORIZON + 4}V296H470Q560 300 640 ${HORIZON + 4}ZM900 ${HORIZON + 4}Q960 298 1040 296H1450V${HORIZON + 4}Z`;
/** Where all lines of the ground meet, under the sun. */
export const VANISH = 966;
const SUNSET = 19.9;
const SUN_RADIUS = 96;

/** The sun comes up out of the bay and sinks into it; the moon takes its place. */
export function lightAt(time: number): { y: number; isSun: boolean } {
  const isSun = time < SUNSET;
  const way = isSun ? (time - 4.4) / (SUNSET - 4.4) : (time - SUNSET) / 4.1;
  return { isSun, y: isSun ? HORIZON + 84 - Math.sin(Math.PI * way) * 238 : HORIZON + 60 - Math.sin((Math.PI / 2) * way) * 216 };
}

/** A disc cut into slices that get thinner towards its foot: one path. */
export const STRIPED_DISC = (() => {
  const cuts: [number, number][] = [[-1, 0.02], [0.08, 0.24], [0.31, 0.44], [0.52, 0.62], [0.71, 0.79], [0.88, 0.94]];
  const half = (y: number) => Math.sqrt(Math.max(0, 1 - y * y));
  const at = (value: number) => (value * SUN_RADIUS).toFixed(1);
  return cuts
    .map(([from, to]) => `M${at(-half(from))} ${at(from)}H${at(half(from))}A${SUN_RADIUS} ${SUN_RADIUS} 0 0 1 ${at(half(to))} ${at(to)}H${at(-half(to))}A${SUN_RADIUS} ${SUN_RADIUS} 0 0 1 ${at(-half(from))} ${at(from)}Z`)
    .join('');
})();

export interface Tower {
  x: number;
  width: number;
  top: number;
  /** The colour of most of its windows. */
  light: string;
  roof: 'mast' | 'step' | 'slope' | 'flat';
}
export const FOOT = 374;
export const TOWERS: readonly Tower[] = [
  { x: 1090, width: 54, top: 226, light: '#ffd98a', roof: 'flat' },
  { x: 1376, width: 84, top: 142, light: '#ff8fd2', roof: 'slope' },
  { x: 1152, width: 72, top: 132, light: '#7df3ff', roof: 'mast' },
  { x: 1294, width: 74, top: 188, light: '#ffd98a', roof: 'step' },
  { x: 1232, width: 54, top: 250, light: '#ff8fd2', roof: 'flat' }
];

export function outlineOf({ x, width, top, roof }: Tower): string {
  const right = x + width;
  if (roof === 'step') return `M${x} ${FOOT}V${top}H${x + 14}V${top - 16}H${x + 28}V${top - 30}H${right - 20}V${top - 12}H${right}V${FOOT}Z`;
  if (roof === 'slope') return `M${x} ${FOOT}V${top + 18}L${right} ${top}V${FOOT}Z`;
  return `M${x} ${FOOT}V${top}H${right}V${FOOT}Z`;
}

/** The line of a roof, where snow lies. */
export const roofOf = (tower: Tower): string => outlineOf(tower).replace(/^M(\S+) \S+?V/, "M$1 ").replace(/V[^V]*Z$/, "");

/** Windows as short strokes, so that a whole tower is two paths: those that stay lit and the few that go on and off. */
export function windowsOf({ x, width, top, roof }: Tower, seed: number): { steady: string; restless: string } {
  const random = seeded(seed);
  let steady = '';
  let restless = '';
  const across = Math.floor((width - 12) / 10);
  const from = x + (width - across * 10 + 4) / 2;
  for (let y = top + (roof === 'slope' ? 30 : 14); y < FOOT - 12; y += 10) {
    for (let i = 0; i < across; i++) {
      const luck = random();
      if (luck < 0.44) continue;
      const mark = `M${from + i * 10} ${y}h6`;
      if (luck > 0.94) restless += mark;
      else steady += mark;
    }
  }
  return { steady, restless };
}

/** The far shore: blocks along the horizon and the lights in them. */
export function farShore(from: number, to: number, tallest: number, seed: number): { blocks: string; lights: string } {
  const random = seeded(seed);
  let blocks = `M${from} ${HORIZON + 4}`;
  let lights = '';
  for (let x = from; x < to; ) {
    const width = 14 + Math.round(random() * 22);
    // Highest in the middle of its stretch.
    const swell = Math.sin(((x - from) / (to - from)) * Math.PI);
    const top = Math.round(HORIZON - 8 - tallest * (0.25 + 0.75 * swell) * (0.35 + 0.65 * random()));
    blocks += `V${top}h${width}`;
    for (let y = top + 6; y < HORIZON - 4; y += 7) for (let i = x + 4; i < x + width - 3; i += 6) if (random() > 0.55) lights += `M${i} ${y}h2.4`;
    x += width;
  }
  return { blocks: `${blocks}V${HORIZON + 4}Z`, lights };
}

/** Lines across the ground, each a fixed share further away than the one before, so that scaling by `STEP` closes the loop. */
export const STEP = 1.3;
export const RUNGS = Array.from({ length: 9 }, (_, i) => 40 * STEP ** i).map((y) => `M-2400 ${y.toFixed(1)}H2400`).join('');
/** Lines towards the vanishing point, over the whole foreground. */
export const RAILS = Array.from({ length: 41 }, (_, i) => (i - 20) * 190).map((x) => `M0 0L${x} 250`).join('');

/** What the wet ground keeps of the lights over it: the signs and the towers, each straight under itself. */
export const MIRRORED = [
  { x: 1117, width: 20, colour: "#ffb13d" },
  { x: 1188, width: 30, colour: "#7df3ff" },
  { x: 1262, width: 20, colour: "#ff8fd2" },
  { x: 1331, width: 28, colour: "#ff5fb8" },
  { x: 628, width: 26, colour: "#5ff2ff" }
];
/** Where drops fall on it. */
export const SPLASHES = (() => {
  const random = seeded(17);
  return Array.from({ length: 24 }, (_, i) => {
    const near = random();
    return { x: Math.round(((i * 0.382 + 0.06) % 1) * 1440), y: Math.round(408 + near * 96), r: Math.round(7 + near * 11), late: -Math.round(random() * 17) / 10 };
  });
})();

export interface Palm {
  x: number;
  y: number;
  scale: number;
  lean: number;
}
export const PALMS: readonly Palm[] = [
  { x: 48, y: 400, scale: 0.86, lean: 16 },
  { x: 112, y: 398, scale: 0.62, lean: -12 },
  { x: 726, y: 398, scale: 0.86, lean: 14 },
  { x: 1062, y: 402, scale: 1.24, lean: -20 },
  { x: 1424, y: 404, scale: 1.1, lean: -20 }
];
export const FRONDS = [-168, -142, -112, -80, -48, -20, 6].map((turn, i) => ({ turn, long: 52 + (i % 3) * 6 }));
