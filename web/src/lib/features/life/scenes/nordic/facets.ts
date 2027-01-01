/** Mountains cut like paper: a peak, its two flanks and the fold that runs down from the peak between light and shade. */
export type Corner = readonly [x: number, y: number];

export interface Peak {
  top: Corner;
  /** From the peak down to the foot, on the lit side, on the shaded side and along the fold. */
  lit: readonly Corner[];
  shaded: readonly Corner[];
  fold: readonly Corner[];
}

export interface Facets {
  lit: string;
  shaded: string;
  /** Smaller planes that turn half away from the light. */
  halfLit: string;
  halfShaded: string;
  snow: string;
  snowShade: string;
}

const plane = (...corners: Corner[]): string => `M${corners.map(([x, y]) => `${Math.round(x)} ${Math.round(y)}`).join("L")}Z`;
const between = (a: Corner, b: Corner, share: number): Corner => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];

export function facetsOf(peaks: readonly Peak[]): Facets {
  const all: Facets = { lit: "", shaded: "", halfLit: "", halfShaded: "", snow: "", snowShade: "" };
  for (const { top, lit, shaded, fold } of peaks) {
    all.lit += plane(top, ...lit, ...fold.toReversed());
    all.shaded += plane(top, ...shaded, ...fold.toReversed());
    for (let i = 0; i + 1 < fold.length; i++) {
      const left = lit[Math.min(i, lit.length - 1)]!;
      const right = shaded[Math.min(i, shaded.length - 1)]!;
      all.halfLit += plane(fold[i]!, fold[i + 1]!, between(left, fold[i + 1]!, i % 2 ? 0.52 : 0.34));
      all.halfShaded += plane(fold[i]!, fold[i + 1]!, between(right, fold[i + 1]!, i % 2 ? 0.36 : 0.5));
    }
    const edge = between(top, lit[0]!, 0.92);
    const back = between(top, shaded[0]!, 0.86);
    const tip = between(fold[0]!, fold[1] ?? fold[0]!, 0.42);
    all.snow += plane(top, edge, between(edge, tip, 0.34), between(top, between(edge, tip, 0.5), 0.72), tip, fold[0]!);
    all.snowShade += plane(top, fold[0]!, tip, between(top, between(tip, back, 0.5), 0.74), back);
  }
  return all;
}

export const FAR: Facets = facetsOf([
  { top: [566, 252], lit: [[528, 278], [470, 324]], shaded: [[600, 280], [640, 324]], fold: [[570, 276], [556, 298], [572, 324]] },
  { top: [668, 214], lit: [[626, 252], [560, 324]], shaded: [[704, 246], [756, 324]], fold: [[676, 246], [656, 282], [672, 324]] },
  { top: [778, 236], lit: [[742, 266], [690, 324]], shaded: [[812, 262], [868, 324]], fold: [[784, 262], [770, 292], [786, 324]] },
]);

export const LEFT: Facets = facetsOf([
  { top: [92, 250], lit: [[44, 274], [-60, 330]], shaded: [[132, 276], [220, 330]], fold: [[98, 276], [80, 300], [104, 330]] },
  { top: [404, 262], lit: [[368, 284], [310, 330]], shaded: [[440, 286], [528, 330]], fold: [[412, 284], [396, 306], [416, 330]] },
  { top: [262, 232], lit: [[214, 262], [110, 330]], shaded: [[308, 266], [392, 330]], fold: [[272, 264], [248, 294], [276, 330]] },
]);

export const RIGHT: Facets = facetsOf([
  { top: [1398, 84], lit: [[1344, 144], [1290, 206], [1200, 340]], shaded: [[1450, 150], [1500, 210], [1560, 340]], fold: [[1408, 146], [1380, 214], [1412, 276], [1390, 340]] },
  { top: [964, 206], lit: [[928, 244], [858, 332]], shaded: [[1000, 236], [1070, 332]], fold: [[972, 240], [950, 284], [974, 332]] },
  { top: [1148, 52], lit: [[1086, 122], [1030, 196], [900, 340]], shaded: [[1200, 116], [1262, 190], [1376, 340]], fold: [[1160, 122], [1124, 194], [1164, 262], [1130, 340]] },
]);
