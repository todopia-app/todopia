import type { HourLook } from '../../art/day.svelte';
import { seeded } from '../../../../life/domain/misc';

type Part = 's1' | 's2' | 'gap' | 't1' | 't2' | 't3' | 'bark' | 'rim' | 'leaf1' | 'leaf2' | 'g1' | 'g2' | 'g3' | 'g4' | 'w1' | 'w2' | 'mist';

/** The clearing by the hour. The canopy keeps it dark overhead at any time; what changes is the light in the gap and the mist under it. */
export const LOOKS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.62, colours: { s1: '#14262a', s2: '#6f7f86', gap: '#f2b9a6', t1: '#475e64', t2: '#263c40', t3: '#122225', bark: '#1d2c2b', rim: '#8f7f78', leaf1: '#1b3432', leaf2: '#0f2022', g1: '#3b5a50', g2: '#29463d', g3: '#1d362e', g4: '#10211d', w1: '#c9a9a6', w2: '#3f5b63', mist: '#a9a7ae', ink: '#f1f5ec' } },
  { hour: 8, night: 0.12, colours: { s1: '#1f4238', s2: '#93b899', gap: '#ffedb4', t1: '#5f8a76', t2: '#345a4b', t3: '#1a332b', bark: '#3a4536', rim: '#d9c98a', leaf1: '#2c5a43', leaf2: '#173529', g1: '#6b9a62', g2: '#4c7f51', g3: '#376644', g4: '#1f4231', w1: '#dcefd2', w2: '#5b9290', mist: '#d5e6cf', ink: '#f4f8ec' } },
  { hour: 12.5, night: 0, colours: { s1: '#275443', s2: '#a9d09a', gap: '#fbffcf', t1: '#6b9c7e', t2: '#3b6a52', t3: '#1f3f32', bark: '#46513a', rim: '#e9e6a0', leaf1: '#3a7350', leaf2: '#1d4633', g1: '#83b364', g2: '#5b9553', g3: '#417846', g4: '#275038', w1: '#e6f8e0', w2: '#5fa3a4', mist: '#dff0d2', ink: '#f6faee' } },
  { hour: 16.8, night: 0.08, colours: { s1: '#33472c', s2: '#d3b264', gap: '#ffe09a', t1: '#94864c', t2: '#54592f', t3: '#28321f', bark: '#4a4229', rim: '#ffcf78', leaf1: '#5c6b30', leaf2: '#2b3c21', g1: '#a59b4a', g2: '#6f8142', g3: '#4d6a3a', g4: '#2b4229', w1: '#ffe6a6', w2: '#7f9270', mist: '#f0d693', ink: '#fbf7e6' } },
  { hour: 19.2, night: 0.5, colours: { s1: '#22272d', s2: '#a8644e', gap: '#ffab72', t1: '#7a4f4b', t2: '#43333a', t3: '#1d1f24', bark: '#2f2a28', rim: '#ff9d68', leaf1: '#3b3b35', leaf2: '#1b2423', g1: '#6b5a4a', g2: '#44524a', g3: '#2f433c', g4: '#1a2926', w1: '#ffb285', w2: '#5d5661', mist: '#c98a75', ink: '#fbf3e8' } },
  { hour: 21.3, night: 0.92, colours: { s1: '#0b181b', s2: '#22474c', gap: '#8fc7c0', t1: '#1f4044', t2: '#13292c', t3: '#0a1719', bark: '#152322', rim: '#5f9c94', leaf1: '#122a2a', leaf2: '#08161a', g1: '#1f4640', g2: '#173831', g3: '#112b26', g4: '#0a1b18', w1: '#7fb8b4', w2: '#17383f', mist: '#3f6d6d', ink: '#eaf3e8' } },
  { hour: 24, night: 1, colours: { s1: '#050d0f', s2: '#14333a', gap: '#bfe6e6', t1: '#14303a', t2: '#0c1e24', t3: '#060f12', bark: '#0f1a1b', rim: '#5a8f98', leaf1: '#0c1f22', leaf2: '#050f12', g1: '#15363a', g2: '#102b2b', g3: '#0b2120', g4: '#061413', w1: '#7db4bf', w2: '#0f2b35', mist: '#2f5862', ink: '#e8f2ea' } }
];

const SUNSET = 19.7;
/** Where the sun or the moon stands behind the trees, seen through the gap in the leaves. */
export function lightAt(time: number): { x: number; y: number; isSun: boolean } {
  const isSun = time < SUNSET;
  const way = isSun ? (time - 4.6) / (SUNSET - 4.6) : (time - SUNSET) / 5.6;
  return isSun ? { isSun, x: 830 + way * 190, y: 250 - Math.sin(Math.PI * way) * 170 } : { isSun, x: 880 + way * 90, y: 240 - Math.sin((Math.PI / 2) * way) * 150 };
}

const near = (value: number) => Math.round(value * 10) / 10;

export interface Trunk {
  x: number;
  width: number;
  /** How far its top stands to the side of its foot. */
  lean: number;
  base: number;
}
/** Trunks that reach out of the picture and widen into roots: a whole layer is one path. */
export const trunksPath = (trunks: readonly Trunk[]): string =>
  trunks
    .map(({ x, width, lean, base }) => {
      const half = width / 2;
      const top = half * 0.72;
      return `M${near(x - half * 1.9)} ${base}C${near(x - half * 1.1)} ${base - 14} ${near(x - half)} ${base - 50} ${near(x - half + lean * 0.4)} ${near(base * 0.5)}L${near(x + lean - top)} -6H${near(x + lean + top)}L${near(x + half + lean * 0.4)} ${near(base * 0.5)}C${near(x + half)} ${base - 50} ${near(x + half * 1.1)} ${base - 14} ${near(x + half * 1.9)} ${base}Z`;
    })
    .join('');

export function farTrunks(count: number, from: number, to: number, seed: number, widest: number, base: number): Trunk[] {
  const random = seeded(seed);
  const step = (to - from) / count;
  return Array.from({ length: count }, (_, i) => ({ x: near(from + (i + 0.15 + random() * 0.7) * step), width: near(widest * (0.45 + random() * 0.55)), lean: near((random() - 0.5) * 26), base: Math.round(base + random() * 12) }));
}
/** The trunks of the middle; none in front of the light. */
export const MIDDLE: readonly Trunk[] = [
  { x: 84, width: 44, lean: -14, base: 368 },
  { x: 232, width: 24, lean: 8, base: 356 },
  { x: 396, width: 36, lean: -10, base: 362 },
  { x: 548, width: 22, lean: 14, base: 352 },
  { x: 702, width: 40, lean: -24, base: 362 },
  { x: 1112, width: 30, lean: 22, base: 358 },
  { x: 1372, width: 46, lean: -8, base: 372 },
];
export const NEAREST: readonly Trunk[] = [{ x: -6, width: 58, lean: -18, base: 420 }];

/** The edge of light down the side of each trunk that faces the gap at `towards`. */
export const rimsPath = (trunks: readonly Trunk[], towards: number): string =>
  trunks
    .map(({ x, width, lean, base }) => {
      const side = x < towards ? 1 : -1;
      const half = (width / 2) * side;
      const line = (inner: number) => [near(x + lean + half * 0.72 * inner), near(x + half * inner + lean * 0.4), near(x + half * inner)] as const;
      const [topA, middleA, footA] = line(1);
      const [topB, middleB, footB] = line(0.66);
      return `M${topA} -6L${middleA} ${near(base * 0.5)}C${footA} ${base - 50} ${near(x + half * 1.1)} ${base - 14} ${near(x + half * 1.9)} ${base}C${near(x + half * 1.1)} ${base - 20} ${footB} ${base - 60} ${middleB} ${near(base * 0.5)}L${topB} -6Z`;
    })
    .join('');
/** Furrows of bark that run up the trunks. */
export function barkPath(trunks: readonly Trunk[], seed: number): string {
  const random = seeded(seed);
  return trunks
    .map(({ x, width, lean, base }) =>
      Array.from({ length: Math.round(width / 4.4) }, () => {
        const across = (random() - 0.5) * width * 0.78;
        const from = 20 + random() * (base - 90);
        const long = 34 + random() * 70;
        const at = (y: number) => near(x + across * (0.76 + (0.24 * y) / base) + lean * (1 - y / base));
        return `M${at(from)} ${near(from)}Q${near(at(from + long / 2) + (random() - 0.5) * 5)} ${near(from + long / 2)} ${at(from + long)} ${near(from + long)}`;
      }).join('')
    )
    .join('');
}

/** Leaves along the top edge that hang `deep` at a place: a dark mass whose edge is made of single leaves, in one path. */
export function canopy(deep: (x: number) => number, size: number, seed: number): string {
  const random = seeded(seed);
  let d = 'M-20 -20H1460V0';
  for (let x = 1460; x >= -20; x -= size * 0.5) d += `L${near(x)} ${near(Math.max(-8, deep(x) - size * (0.5 + random() * 0.5)))}`;
  d += 'Z';
  for (let x = -20; x < 1460; x += size * 0.2) {
    const reach = deep(x);
    if (reach < 2) continue;
    for (let i = 0; i < 3; i++) {
      const long = size * (0.5 + random() * 0.45);
      const angle = Math.PI / 2 + (random() - 0.5) * 2.1;
      const cx = x + (random() - 0.5) * size * 0.8;
      const cy = reach - size * (0.95 - i * 0.36) - random() * size * 0.3;
      const dx = Math.cos(angle) * long;
      const dy = Math.sin(angle) * long;
      d += `M${near(cx)} ${near(cy)}q${near(dx * 0.5 + dy * 0.36)} ${near(dy * 0.5 - dx * 0.36)} ${near(dx)} ${near(dy)}q${near(-dx * 0.5 - dy * 0.36)} ${near(-dy * 0.5 + dx * 0.36)} ${near(-dx)} ${near(-dy)}Z`;
    }
  }
  return d;
}
/** Single leaves that catch the light along the lower edge of a canopy; none over the greeting. */
const PAST_GREETING = 640;
export function flecks(deep: (x: number) => number, count: number, seed: number): string {
  const random = seeded(seed);
  return Array.from({ length: count }, () => {
    const x = PAST_GREETING + random() * (1440 - PAST_GREETING);
    const y = Math.max(2, deep(x) - 4 - random() * 30);
    const long = 5 + random() * 5;
    const turn = random() * Math.PI;
    const dx = Math.cos(turn) * long;
    const dy = Math.sin(turn) * long;
    return `M${near(x)} ${near(y)}q${near(dx / 2 - dy * 0.4)} ${near(dy / 2 + dx * 0.4)} ${near(dx)} ${near(dy)}q${near(-dx / 2 + dy * 0.4)} ${near(-dy / 2 - dx * 0.4)} ${near(-dx)} ${near(-dy)}Z`;
  }).join('');
}
/** Low over the greeting and over the big tree, open where the light falls in. */
export const highLeaves = (x: number): number => 24 + 74 * Math.exp(-(((x - 1290) / 210) ** 2)) + 44 * Math.exp(-(((x - 690) / 90) ** 2)) - 40 * Math.exp(-(((x - 930) / 130) ** 2));
export const lowLeaves = (x: number): number => 4 + 66 * Math.exp(-(((x - 1400) / 130) ** 2)) + 30 * Math.exp(-(((x + 10) / 90) ** 2)) - 24 * Math.exp(-(((x - 930) / 190) ** 2));

/** One fern frond that rises from 0,0 and bends over to the right: a stalk with leaflets that get shorter towards the tip. */
export function frond(long: number, bend: number, pairs = 11): string {
  const at = (share: number) => ({ x: bend * share * share, y: -long * (share - 0.28 * share * share * (bend / long)) });
  let d = '';
  for (let i = 1; i <= pairs; i++) {
    const share = i / (pairs + 0.6);
    const { x, y } = at(share);
    const reach = long * 0.26 * Math.sin(Math.PI * (0.16 + share * 0.8));
    const lift = reach * 0.5;
    const width = reach * 0.2 + 1;
    for (const side of [-1, 1]) {
      const tipX = x + side * reach;
      const tipY = y - lift + (side > 0 ? bend * share * 0.22 : -bend * share * 0.12);
      d += `M${near(x)} ${near(y + width)}Q${near((x + tipX) / 2)} ${near(tipY + width * 0.4)} ${near(tipX)} ${near(tipY)}Q${near((x + tipX) / 2)} ${near(y - lift * 0.1 + width)} ${near(x)} ${near(y - width)}Z`;
    }
  }
  const tip = at(1);
  const middle = at(0.55);
  return `${d}M-1.6 0Q${near(middle.x - 3)} ${near(middle.y)} ${near(tip.x)} ${near(tip.y)}Q${near(middle.x + 1)} ${near(middle.y + 4)} 1.6 0Z`;
}
