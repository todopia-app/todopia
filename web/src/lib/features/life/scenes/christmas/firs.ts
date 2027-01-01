import type { FlowerId } from "../../../../life/domain/types";

/** The paths of one fir that stands on 0,0. */
export interface FirShape {
  height: number;
  body: string;
  /** The side away from the light. */
  shade: string;
  snow: string;
  /** A string of lights and the places of the baubles. */
  garlands: string;
  lights: { x: number; y: number }[];
  baubles: { x: number; y: number }[];
}

const TRUNK = 9;
const n = (value: number) => Math.round(value * 10) / 10;

export function fir(tiers: number, width: number, height: number): FirShape {
  const crown = height - TRUNK;
  const step = crown / (tiers + 0.55);
  const shape: FirShape = { height, body: "", shade: "", snow: "", garlands: "", lights: [], baubles: [] };
  // From the lowest tier up, so that every tier lies over the one under it.
  for (let i = tiers - 1; i >= 0; i--) {
    const top = n(-height + i * step);
    const end = n(top + step * 1.55);
    const half = n(width * (0.36 + (0.64 * (i + 1)) / tiers));
    const middle = n(top + step * 0.95);
    shape.body += `M0 ${top}Q${n(half * 0.34)} ${middle} ${half} ${end}Q${n(half * 0.72)} ${n(end + 5)} ${n(half * 0.42)} ${n(end + 1)}Q${n(half * 0.2)} ${n(end + 7)} 0 ${n(end + 2)}Q${n(-half * 0.2)} ${n(end + 7)} ${n(-half * 0.42)} ${n(end + 1)}Q${n(-half * 0.72)} ${n(end + 5)} ${-half} ${end}Q${n(-half * 0.34)} ${middle} 0 ${top}Z`;
    shape.shade += `M0 ${top}Q${n(half * 0.34)} ${middle} ${half} ${end}Q${n(half * 0.72)} ${n(end + 5)} ${n(half * 0.42)} ${n(end + 1)}Q${n(half * 0.3)} ${n(end + 5)} ${n(half * 0.12)} ${n(end + 3)}Q${n(half * 0.3)} ${middle} 0 ${top}Z`;
    const edge = n(top + step * 1.08);
    const reach = n(half * 0.56);
    shape.snow += `M0 ${n(top - 2)}Q${n(half * 0.24)} ${n(top + step * 0.62)} ${reach} ${edge}Q${n(reach * 0.72)} ${n(edge + 5)} ${n(reach * 0.45)} ${n(edge - 3)}Q${n(reach * 0.2)} ${n(edge + 6)} ${n(-reach * 0.1)} ${n(edge - 4)}Q${n(-reach * 0.45)} ${n(edge + 7)} ${n(-reach * 0.66)} ${n(edge - 1)}Q${n(-reach * 0.9)} ${n(edge + 5)} ${-reach} ${edge}Q${n(-half * 0.24)} ${n(top + step * 0.62)} 0 ${n(top - 2)}Z`;
    shape.snow += `M${half} ${n(end - 1)}q${n(-half * 0.14)} ${n(-step * 0.24)} ${n(-half * 0.3)} ${n(-step * 0.3)}q${n(half * 0.02)} ${n(step * 0.2)} ${n(half * 0.3)} ${n(step * 0.3)}ZM${-half} ${n(end - 1)}q${n(half * 0.14)} ${n(-step * 0.24)} ${n(half * 0.3)} ${n(-step * 0.3)}q${n(-half * 0.02)} ${n(step * 0.2)} ${n(-half * 0.3)} ${n(step * 0.3)}Z`;

    const slope = i % 2 ? -1 : 1;
    const from = { x: n(-half * 0.66), y: n(top + step * (1.1 + 0.1 * slope)) };
    const to = { x: n(half * 0.66), y: n(top + step * (1.1 - 0.1 * slope)) };
    const sag = n((from.y + to.y) / 2 + step * 0.42);
    shape.garlands += `M${from.x} ${from.y}Q0 ${sag} ${to.x} ${to.y}`;
    const count = 3 + i;
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count;
      shape.lights.push({ x: n(from.x * (1 - t) ** 2 + to.x * t ** 2), y: n(from.y * (1 - t) ** 2 + 2 * sag * t * (1 - t) + to.y * t ** 2) });
    }
    if (i === 0) shape.baubles.push({ x: 0, y: n(top + step * 1.42) });
    else shape.baubles.push({ x: n(-half * 0.52), y: n(end - 1) }, { x: n(half * 0.5), y: n(end) }, ...(i > 1 ? [{ x: n(half * 0.02), y: n(end + 1) }] : []));
  }
  return shape;
}

/** Each flower of the lake is a fir of its own build with its own ornaments. An ornament hangs from the point its path is moved to. */
export interface FirKind {
  shape: FirShape;
  ornament: string;
  star: string;
}

const star = (points: number, outer: number, inner: number): string =>
  Array.from({ length: points * 2 }, (_, i) => {
    const angle = (Math.PI * i) / points - Math.PI / 2;
    const radius = i % 2 ? inner : outer;
    return `${i ? "L" : "M"}${n(Math.cos(angle) * radius)} ${n(Math.sin(angle) * radius)}`;
  }).join("") + "Z";

const BALL = "m0 .6a4.7 4.7 0 1 1 0 9.4a4.7 4.7 0 1 1 0 -9.4z";
const DROP = "c1.4 3 4.4 5.2 4.4 8.4a4.4 4.4 0 0 1-8.8 0c0-3.2 3-5.4 4.4-8.4z";
const HEART = "m0 11c-6.6-4.6-6-9.6-2.8-9.8c1.6-.1 2.5 1 2.8 2c.3-1 1.2-2.1 2.8-2c3.2 .2 3.8 5.2-2.8 9.8z";
const BELL = "c3.4 .6 3.4 4.6 4 7l1.4 1.8h-10.8l1.4-1.8c.6-2.4 .6-6.4 4-7zm-1.7 9.4h3.4a1.7 1.7 0 0 1-3.4 0z";
const DIAMOND = "l4.2 5.6l-4.2 6.4l-4.2-6.4z";

export const FIRS: Readonly<Record<FlowerId, FirKind>> = {
  daisy: { shape: fir(3, 37, 100), ornament: BALL, star: star(5, 9.5, 4) },
  tulip: { shape: fir(4, 34, 108), ornament: DROP, star: star(4, 11, 3.2) },
  cosmos: { shape: fir(3, 40, 96), ornament: DIAMOND, star: star(6, 9.5, 4.2) },
  pansy: { shape: fir(4, 40, 104), ornament: HEART, star: star(5, 9.5, 4.6) },
  bell: { shape: fir(3, 34, 98), ornament: BELL, star: star(4, 11, 3.6) },
  poppy: { shape: fir(4, 37, 100), ornament: BALL, star: star(8, 10, 4.6) },
  spire: { shape: fir(5, 28, 116), ornament: DROP, star: star(5, 9, 3.4) },
};
