import type { FlowerId } from "../../../../life/domain/types";
import { seeded } from "../../../../life/domain/misc";
import { limb } from "../limb";

/** What a part of a mushroom is painted with; `Mushroom.svelte` mixes the colours for the habit and the hour. */
export type Paint = "cap" | "crown" | "under" | "stem" | "pale" | "dark" | "shine";
export interface Part {
  d: string;
  fill?: Paint;
  line?: Paint;
  /** Width of the line, and how much of it shows. */
  width?: number;
  opacity?: number;
}
export interface Species {
  /** The cap where the light falls on it, its middle tone and its shaded edge, as they are in the wood. */
  cap: readonly [light: string, middle: string, deep: string];
  /** The very middle of the cap, where it is darkest or lightest. */
  crown: string;
  under: string;
  stem: readonly [light: string, shaded: string];
  /** How far its cap may take on the habit's colour without becoming another species. */
  tint: number;
  /** Full-grown, about 100 high, and just out of the moss. The foot is at 0,0. */
  grown: readonly Part[];
  young: readonly Part[];
  /** The middle of the cap: where the spores come from. */
  top: number;
}

const round = (value: number) => Math.round(value * 10) / 10;

/** Seen from a little below: a dome from rim to rim, closed by the near edge of the rim. */
const dome = (x: number, y: number, rx: number, ry: number, high: number, flat = 0.56): string =>
  `M${round(x - rx)} ${y}C${round(x - rx * 1.02)} ${round(y - high * 0.62)} ${round(x - rx * flat)} ${round(y - high)} ${x} ${round(y - high)}S${round(x + rx * 1.03)} ${round(y - high * 0.6)} ${round(x + rx)} ${y}A${rx} ${ry} 0 0 0 ${round(x - rx)} ${y}Z`;
const oval = (x: number, y: number, rx: number, ry: number): string => `M${round(x - rx)} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
/** Gills from the stem to the rim. */
const gills = (x: number, y: number, rx: number, ry: number, count: number): string =>
  Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * 2 * Math.PI;
    const from = i % 2 ? 0.5 : 0.2;
    return `M${round(x + Math.cos(angle) * rx * from)} ${round(y + Math.sin(angle) * ry * from)}L${round(x + Math.cos(angle) * rx * 0.97)} ${round(y + Math.sin(angle) * ry * 0.95)}`;
  }).join("");
/** Patches that lie on a dome: flatter and narrower towards its edge. `at` is across (-1..1), up (0..1), size. */
const patches = (x: number, y: number, rx: number, high: number, at: readonly (readonly [across: number, up: number, size: number])[], seed: number): string => {
  const random = seeded(seed);
  return at
    .map(([across, up, size]) => {
      const middleX = x + across * rx * Math.sqrt(1 - up * up * 0.86);
      const middleY = y - up * high;
      const wide = size * (1 - 0.55 * across * across);
      const tall = size * (0.5 + 0.3 * up) * (1 - 0.2 * Math.abs(across));
      const corners = Array.from({ length: 6 }, (_, i) => {
        const angle = (i / 6) * 2 * Math.PI + 0.3;
        const reach = 0.78 + random() * 0.44;
        return [middleX + Math.cos(angle) * wide * reach, middleY + Math.sin(angle) * tall * reach + across * across * 1.6] as const;
      });
      const between = (i: number) => {
        const a = corners[i % 6]!;
        const b = corners[(i + 1) % 6]!;
        return `${round((a[0] + b[0]) / 2)} ${round((a[1] + b[1]) / 2)}`;
      };
      return `M${between(5)}${corners.map((corner, i) => `Q${round(corner[0])} ${round(corner[1])} ${between(i)}`).join("")}Z`;
    })
    .join("");
};
/** Dots or dashes strewn over an oval: pores, fibres. */
const strewn = (x: number, y: number, rx: number, ry: number, count: number, seed: number, long = 0): string => {
  const random = seeded(seed);
  return Array.from({ length: count }, () => {
    const angle = random() * 2 * Math.PI;
    const reach = Math.sqrt(random()) * 0.94;
    return `M${round(x + Math.cos(angle) * rx * reach)} ${round(y + Math.sin(angle) * ry * reach)}v${long}`;
  }).join("");
};

/** The fine net over the upper half of a porcini's stem: its meshes are longer than wide. */
const NET = Array.from({ length: 17 }, (_, i) => {
  const from = -20 + i * 2.5;
  const half = (y: number) => 9.6 + Math.max(0, y + 48) * 0.13;
  const line = (lean: number) => {
    const points = [-50, -44, -38, -32, -26].map((y) => [from + lean * (y + 50) * 0.42, y] as const).filter(([x, y]) => Math.abs(x) < half(y) - 0.8);
    return points.length > 1 ? `M${points.map(([x, y]) => `${round(x)} ${y}`).join("L")}` : "";
  };
  return line(1) + line(-1);
}).join("");
/** Torn brown bands round a slender stem. */
const snakeskin = (x: number, half: number, foot: number, top: number, bands: number, seed: number): string => {
  const random = seeded(seed);
  return Array.from({ length: bands }, (_, i) => {
    const y = foot + ((top - foot) * (i + random() * 0.5)) / bands;
    const from = random() < 0.5 ? -1 : -0.3;
    const to = from < -0.5 && random() < 0.6 ? 0.4 : 1;
    const middle = (from + to) / 2;
    return `M${round(x + from * half)} ${round(y)}L${round(x + (from + middle) * 0.5 * half)} ${round(y + 1.4)}L${round(x + middle * half)} ${round(y - 0.4)}L${round(x + to * half)} ${round(y + 1)}`;
  }).join("");
};

const WARTS = [
  [0.02, 0.93, 6.4], [-0.32, 0.86, 4.6], [0.36, 0.84, 5], [-0.12, 0.66, 5.4], [0.2, 0.6, 4], [-0.58, 0.6, 5.2], [0.58, 0.55, 5.4], [-0.36, 0.42, 4.8], [0.04, 0.38, 4.6], [0.4, 0.34, 4.4], [-0.78, 0.32, 5], [0.82, 0.28, 4.8], [-0.56, 0.2, 3.4], [-0.16, 0.2, 3.2], [0.22, 0.17, 3.4], [0.62, 0.16, 3.2],
] as const;
const SCALES = [
  [-0.18, 0.72, 4], [0.2, 0.7, 4.2], [-0.42, 0.58, 4.2], [0, 0.55, 4.4], [0.44, 0.54, 4.2], [-0.62, 0.4, 4], [-0.24, 0.38, 3.8], [0.18, 0.36, 4], [0.62, 0.38, 3.8], [-0.8, 0.24, 3.6], [-0.46, 0.22, 3.4], [-0.08, 0.2, 3.4], [0.34, 0.2, 3.4], [0.78, 0.22, 3.6], [-0.66, 0.1, 2.6], [-0.28, 0.08, 2.6], [0.14, 0.07, 2.6], [0.56, 0.09, 2.6],
] as const;

/** Honey fungus: every one of the tuft bends out from the same root. Back to front: x, height of the rim, half width, lean. */
const TUFT = [
  [-19, -56, 12, -9], [15, -62, 13, 7], [-3, -74, 14, -2], [30, -40, 11, 15], [-31, -36, 11, -16], [8, -44, 13.5, 4], [-12, -30, 12, -7], [21, -20, 8.5, 10],
] as const;
const tuft = (heads: typeof TUFT | readonly (readonly [number, number, number, number])[], high: number): Part[] =>
  heads.flatMap(([x, y, rx, lean], i) => [
    { d: limb([x * 0.16, 3, 6.4], [x * 0.42 + lean * 0.18, y * 0.42, 4.6], [x - lean * 0.1, y * 0.82, 4], [x, y - 1, 4.6]), fill: "stem" as const },
    { d: oval(x, y, rx, rx * 0.24), fill: "under" as const },
    { d: gills(x, y, rx, rx * 0.24, 22), line: "dark" as const, width: 0.5, opacity: 0.4 },
    { d: limb([x - lean * 0.2, y * 0.74, 3.8], [x, y - 0.5, 4.2]), fill: "stem" as const },
    { d: `M${round(x - lean * 0.12 - 3.6)} ${round(y * 0.8)}q3.6 2.600 7.200 0l-.8 -2.400h-5.600Z`, fill: "pale" as const },
    { d: dome(x, y, rx, rx * 0.24, rx * high, 0.6), fill: "cap" as const },
    { d: patches(x, y, rx, rx * high, [[0, 0.92, 2.2], [-0.3, 0.76, 1.3], [0.3, 0.74, 1.3], [-0.12, 0.58, 1.1], [0.2, 0.52, 1.1], [-0.5, 0.5, 1], [0.52, 0.46, 1]], 3 + i), fill: "crown" as const, opacity: 0.75 },
    { d: `M${round(x - rx * 0.5)} ${round(y - rx * high * 0.72)}q${round(rx * 0.3)} ${round(-rx * 0.18)} ${round(rx * 0.62)} ${round(-rx * 0.14)}`, line: "shine" as const, width: 1.4, opacity: 0.4 },
  ]);

/** Amethyst deceivers: slender, a little bent, a dip in the middle of the cap. */
const deceiver = (x: number, foot: number, y: number, rx: number, bend: number): Part[] => {
  const stem = limb([foot, 3, rx * 0.26], [foot + bend, y * 0.35, rx * 0.19], [x - bend * 0.6, y * 0.72, rx * 0.17], [x, y, rx * 0.24]);
  const wave = rx * 0.1;
  return [
    { d: stem, fill: "stem" },
    { d: oval(x, y, rx, rx * 0.26), fill: "under" },
    { d: gills(x, y, rx, rx * 0.26, 26), line: "dark", width: 0.9, opacity: 0.55 },
    { d: limb([x - bend * 0.3, y * 0.86, rx * 0.17], [x, y - 0.5, rx * 0.26]), fill: "stem" },
    { d: `M${round(x - rx)} ${y}C${round(x - rx * 0.98)} ${round(y - rx * 0.42)} ${round(x - rx * 0.56)} ${round(y - rx * 0.64)} ${round(x - rx * 0.2)} ${round(y - rx * 0.62)}Q${x} ${round(y - rx * 0.5)} ${round(x + rx * 0.22)} ${round(y - rx * 0.63)}C${round(x + rx * 0.6)} ${round(y - rx * 0.62)} ${round(x + rx * 0.98)} ${round(y - rx * 0.4)} ${round(x + rx)} ${y}Q${round(x + rx * 0.72)} ${round(y - rx * 0.2 - wave)} ${round(x + rx * 0.4)} ${round(y - rx * 0.2)}T${round(x - rx * 0.24)} ${round(y - rx * 0.24)}T${round(x - rx)} ${y}Z`, fill: "cap" },
    { d: `M${round(x - rx * 0.24)} ${round(y - rx * 0.58)}Q${x} ${round(y - rx * 0.4)} ${round(x + rx * 0.26)} ${round(y - rx * 0.59)}Q${x} ${round(y - rx * 0.5)} ${round(x - rx * 0.24)} ${round(y - rx * 0.58)}Z`, fill: "crown", opacity: 0.8 },
    { d: `M${round(x - rx * 0.78)} ${round(y - rx * 0.24)}Q${round(x - rx * 0.66)} ${round(y - rx * 0.48)} ${round(x - rx * 0.36)} ${round(y - rx * 0.55)}M${round(x + rx * 0.4)} ${round(y - rx * 0.54)}Q${round(x + rx * 0.62)} ${round(y - rx * 0.48)} ${round(x + rx * 0.74)} ${round(y - rx * 0.32)}`, line: "shine", width: 1.4, opacity: 0.42 },
  ];
};

/** The honeycomb of a morel: rows of pits, narrower towards the edges, inside an egg of the given size. */
const pits = (x: number, foot: number, high: number, wide: number, rows: number, seed: number): { deep: string; lit: string } => {
  const random = seeded(seed);
  let deep = "";
  let lit = "";
  for (let row = 0; row < rows; row++) {
    const up = (row + 0.55) / rows;
    const y = foot - up * high;
    const half = wide * Math.sin(Math.PI * Math.min(0.97, 0.2 + up * 0.76)) ** 0.62;
    const tall = (high / rows) * 0.44;
    const count = Math.max(2, Math.round((half / wide) * 5));
    for (let i = 0; i < count; i++) {
      const across = ((i + 0.5 + (row % 2 ? 0.18 : -0.18)) / count) * 2 - 1;
      const cx = x + Math.sin(across * 1.32) * half * 0.96;
      const w = (half / count) * 0.8 * Math.cos(across * 1.16) * (0.85 + random() * 0.3);
      const h = tall * (0.85 + random() * 0.35);
      const cy = y + across * across * 1.6 + (random() - 0.5) * 1.4;
      const lean = (random() - 0.5) * w * 0.5;
      const cell = (dy: number, s: number) =>
        `M${round(cx - w * s)} ${round(cy + dy)}Q${round(cx - w * 0.8 * s + lean)} ${round(cy - h * s + dy)} ${round(cx + lean)} ${round(cy - h * s + dy)}Q${round(cx + w * s)} ${round(cy - h * 0.8 * s + dy)} ${round(cx + w * s)} ${round(cy + dy)}Q${round(cx + w * 0.7 * s)} ${round(cy + h * s + dy)} ${round(cx - lean)} ${round(cy + h * s + dy)}Q${round(cx - w * s)} ${round(cy + h * 0.8 * s + dy)} ${round(cx - w * s)} ${round(cy + dy)}Z`;
      deep += cell(0, 1);
      lit += cell(h * 0.34, 0.62);
    }
  }
  return { deep, lit };
};
const MOREL = pits(1, -34, 62, 20, 8, 7);
const MORELLO = pits(0, -14, 27, 11, 5, 9);

export const SPECIES: Readonly<Record<FlowerId, Species>> = {
  // Fly agaric
  daisy: {
    cap: ["#f0693f", "#cf2f1d", "#8d1712"],
    crown: "#e4552f",
    under: "#efe6cf",
    stem: ["#fbf6e6", "#b9b196"],
    tint: 0.3,
    top: -80,
    grown: [
      { d: limb([1, 4, 21], [0, -7, 20], [-1, -16, 12.5], [0, -40, 10.5], [1, -62, 11.5]), fill: "stem" },
      { d: "M-10 -8Q0 -4 11 -9M-9.500 -12Q0 -8.500 9.500 -13M-7.500 -16Q0 -13 7 -17", line: "dark", width: 1.5, opacity: 0.34 },
      { d: oval(0, -61, 36, 8), fill: "under" },
      { d: gills(0, -61, 36, 8, 76), line: "dark", width: 0.7, opacity: 0.42 },
      { d: limb([0, -44, 10.4], [1, -62, 11.6]), fill: "stem" },
      { d: "M-6 -53Q0 -57 7 -53.500Q12 -45 13.500 -40Q9 -38.500 7 -40.500Q4 -37 .5 -38.500Q-4 -36.500 -7 -39.500Q-10 -38 -12.500 -40.500Q-10 -47 -6 -53Z", fill: "pale" },
      { d: "M-7 -41Q-6 -47 -4 -52M0 -39.500V-53M7 -41.500Q6.500 -47 4.500 -52", line: "dark", width: 0.8, opacity: 0.32 },
      { d: dome(0, -61, 36, 8, 34), fill: "cap" },
      { d: patches(0, -61.500, 36, 34, WARTS, 4), fill: "dark", opacity: 0.36 },
      { d: patches(0, -63, 36, 34, WARTS, 4), fill: "pale" },
      { d: "M-26 -81Q-18 -90 -6 -93", line: "shine", width: 2.4, opacity: 0.4 },
    ],
    young: [
      { d: limb([0, 4, 22], [0, -8, 21], [0, -17, 15]), fill: "stem" },
      { d: "M-10 -4Q0 0 10 -5M-10 -9Q0 -5 10 -10", line: "dark", width: 1.4, opacity: 0.3 },
      { d: "M-16 -20C-18 -36 -9 -43 0 -43S18 -36 16 -20Q8 -13 0 -13T-16 -20Z", fill: "cap" },
      { d: patches(0, -18, 16, 25, [[0, 0.9, 4.2], [-0.5, 0.74, 3.4], [0.5, 0.7, 3.6], [-0.14, 0.56, 3.8], [0.3, 0.42, 3.2], [-0.66, 0.38, 3.4], [-0.24, 0.22, 3], [0.7, 0.26, 3.2], [0.14, 0.08, 2.8]], 6), fill: "pale" },
    ],
  },
  // Porcini
  tulip: {
    cap: ["#c48a50", "#8c5227", "#4f2a14"],
    crown: "#a8693a",
    under: "#e6d9a2",
    stem: ["#f6ecd2", "#b79b6c"],
    tint: 0.26,
    top: -72,
    grown: [
      { d: limb([1, 5, 25], [0, -8, 32], [-1, -24, 28], [0, -42, 20], [1, -54, 18]), fill: "stem" },
      { d: oval(1, -52, 34, 8.500), fill: "under" },
      { d: strewn(1, -51.500, 32, 7, 90, 12), line: "dark", width: 1.1, opacity: 0.4 },
      { d: limb([0, -36, 22], [1, -52.500, 18.500]), fill: "stem" },
      { d: NET, line: "pale", width: 0.7, opacity: 0.75 },
      { d: "M-35 -51C-39 -60 -34 -76 -20 -83C-8 -88 12 -88 22 -82C35 -75 40 -61 37 -51C35 -48 32 -50 28 -53C14 -60 -12 -60 -27 -53C-31 -50 -34 -48 -35 -51Z", fill: "cap" },
      { d: "M-35 -51.500C-34 -49 -31 -50.500 -27 -53C-12 -60 14 -60 28 -53C32 -50.500 35 -49 36.500 -51.500", line: "pale", width: 1.4, opacity: 0.6 },
      { d: "M-24 -73Q-15 -82 -1 -83M7 -83Q12 -82.500 15 -81", line: "shine", width: 3.6, opacity: 0.36 },
      { d: "M-4 -76Q6 -80 18 -74Q28 -68 30 -60Q20 -70 -4 -76Z", fill: "crown", opacity: 0.35 },
    ],
    young: [
      { d: limb([0, 5, 20], [0, -6, 27], [0, -18, 19]), fill: "stem" },
      { d: "M-17 -18C-19 -32 -11 -39 0 -39S19 -32 17 -18Q14 -15 9 -17.500Q0 -20 -9 -17.500Q-14 -15 -17 -18Z", fill: "cap" },
      { d: "M-17 -18Q-14 -15 -9 -17.500Q0 -20 9 -17.500Q14 -15 17 -18", line: "pale", width: 1.2, opacity: 0.6 },
      { d: "M-10 -31Q-6 -36 1 -36", line: "shine", width: 2.6, opacity: 0.36 },
    ],
  },
  // Chanterelle
  cosmos: {
    cap: ["#ffd169", "#efa42c", "#b9701a"],
    crown: "#c98222",
    under: "#f2b445",
    stem: ["#fbd37c", "#c98a2e"],
    tint: 0.3,
    top: -72,
    grown: [
      { d: "M14 3C13 -10 16 -20 23 -28C28 -33 34 -32 37 -37C33 -42 25 -40 20 -43C14 -40 7 -42 3 -37C6 -31 10 -26 9 -14L6 3Z", fill: "cap" },
      { d: "M11 1C10 -14 14 -26 8 -35M12 0C12 -14 17 -24 17 -37M13 0C14 -12 20 -24 27 -35", line: "dark", width: 0.9, opacity: 0.4 },
      { d: "M-37 -70C-33 -80 -23 -83 -13 -79C-6 -86 7 -86 14 -80C23 -84 34 -80 36 -70C22 -60 -22 -60 -37 -70Z", fill: "crown" },
      { d: "M-7 4C-5 -14 -8 -30 -15 -43C-21 -54 -33 -58 -37.500 -70C-33 -64 -28 -66 -23 -70C-17 -75 -12 -66 -6 -65C1 -64 4 -73 11 -71C17 -69 19 -63 25 -66C30 -68 33 -65 36.500 -70.500C34 -58 23 -54 16 -42C9 -29 7 -12 8 4Q0 8 -7 4Z", fill: "cap" },
      { d: "M-3 -8C-4 -28 -12 -46 -31 -64M-2 -14C-3 -32 -10 -48 -23 -66M-1 -10C-1 -32 -7 -50 -15 -68M0 -12C1 -34 -3 -50 -7 -63M1 -8C2 -34 1 -50 2 -65M2 -12C4 -34 6 -50 10 -69M3 -10C6 -32 11 -48 19 -64M4 -14C7 -32 15 -48 28 -64M-14 -44Q-20 -52 -27 -60M12 -40Q18 -50 24 -57M-8 -42Q-10 -52 -11 -60M7 -42Q9 -52 14 -61", line: "dark", width: 1.1, opacity: 0.44 },
      { d: "M-37 -70C-33 -64 -28 -66 -23 -70C-17 -75 -12 -66 -6 -65C1 -64 4 -73 11 -71C17 -69 19 -63 25 -66C30 -68 33 -65 36.500 -70.500", line: "shine", width: 1.6, opacity: 0.6 },
    ],
    young: [
      { d: "M-6 4C-5 -8 -7 -18 -13 -26C-15 -31 -10 -34 0 -34S16 -31 13 -26C8 -18 6 -8 6 4Q0 7 -6 4Z", fill: "cap" },
      { d: "M-13 -27Q-14 -34 0 -34.500T13.500 -27Q7 -31 0 -30.500T-13 -27Z", fill: "crown", opacity: 0.7 },
      { d: "M-2 -6Q-3 -18 -9 -26M0 -5V-27M2 -6Q3 -18 9 -26M-1 -8Q-2 -20 -5 -27M1 -8Q2 -20 5 -27", line: "dark", width: 0.9, opacity: 0.4 },
    ],
  },
  // Parasol
  pansy: {
    cap: ["#f3e4c6", "#d8bb8e", "#9c7650"],
    crown: "#7a5030",
    under: "#f4ead2",
    stem: ["#e9d8b8", "#a4835c"],
    tint: 0.22,
    top: -98,
    grown: [
      { d: limb([0, 4, 15], [0, -5, 14], [-1, -14, 7], [-1, -48, 6], [1, -86, 6.500]), fill: "stem" },
      { d: snakeskin(0, 3.3, -16, -64, 13, 21), line: "crown", width: 1.3, opacity: 0.62 },
      { d: oval(0, -86, 41, 8), fill: "under" },
      { d: gills(0, -86, 41, 8, 90), line: "dark", width: 0.6, opacity: 0.36 },
      { d: limb([0, -70, 6.200], [1, -87, 7]), fill: "stem" },
      { d: "M-4 -73Q0 -75 4.500 -73L8 -68Q0 -64.500 -8 -68Z", fill: "pale" },
      { d: "M-8 -68Q0 -64.500 8 -68L7 -66Q0 -62.500 -7 -66Z", fill: "dark", opacity: 0.55 },
      { d: "M-41 -86C-38 -96 -22 -103 -10 -105Q-6 -110 0 -110T10 -105C22 -103 38 -96 41 -86A41 8 0 0 0 -41 -86Z", fill: "cap" },
      { d: patches(0, -86, 41, 24, SCALES, 8), fill: "crown", opacity: 0.72 },
      { d: "M-10.500 -103.500Q-7 -110.500 0 -110.500T10.500 -103.500Q0 -99.500 -10.500 -103.500Z", fill: "crown" },
      { d: "M-41 -86A41 8 0 0 1 41 -86", line: "pale", width: 1.2, opacity: 0.7 },
    ],
    young: [
      { d: limb([0, 4, 14], [0, -5, 13], [0, -13, 7], [0, -26, 6.500]), fill: "stem" },
      { d: snakeskin(0, 3, -10, -21, 4, 3), line: "crown", width: 1.2, opacity: 0.6 },
      { d: "M-11 -24C-13 -36 -7 -48 0 -48S13 -36 11 -24Q0 -19 -11 -24Z", fill: "cap" },
      { d: patches(0, -23, 12, 24, [[0, 0.5, 3], [-0.5, 0.42, 2.6], [0.5, 0.4, 2.8], [-0.2, 0.22, 2.4], [0.3, 0.2, 2.4], [-0.7, 0.18, 2.2], [0.75, 0.2, 2.2]], 5), fill: "crown", opacity: 0.7 },
      { d: "M-7.500 -40Q-5 -48.500 0 -48.500T7.500 -40Q0 -36.500 -7.500 -40Z", fill: "crown" },
    ],
  },
  // Honey fungus
  bell: {
    cap: ["#e8b45f", "#c07f33", "#7d4a1d"],
    crown: "#6d3d18",
    under: "#f0dfb6",
    stem: ["#f1dfb8", "#9a6f42"],
    tint: 0.3,
    top: -66,
    grown: tuft(TUFT, 0.92),
    young: tuft([[-9, -21, 6.500, -5], [8, -24, 7, 5], [-1, -14, 7.500, -1], [15, -11, 5.500, 8]], 1.25),
  },
  // Amethyst deceiver
  poppy: {
    cap: ["#b48ad0", "#80519f", "#4b2a66"],
    crown: "#432459",
    under: "#8b5aae",
    stem: ["#b594cf", "#5e3a78"],
    tint: 0.26,
    top: -78,
    grown: [...deceiver(23, 12, -48, 15, 4), ...deceiver(-26, -12, -35, 12, -4), ...deceiver(-3, -1, -73, 26, -3)],
    young: [...deceiver(9, 5, -19, 7, 1), ...deceiver(-3, -2, -30, 11, -1)],
  },
  // Morel
  spire: {
    cap: ["#d9b67c", "#a97c45", "#65431f"],
    crown: "#2e1c0e",
    under: "#8a6233",
    stem: ["#f6ecd4", "#b6a177"],
    tint: 0.26,
    top: -70,
    grown: [
      { d: limb([1, 5, 22], [0, -6, 19], [0, -20, 15], [1, -38, 17]), fill: "stem" },
      { d: "M-6 0Q-4 -12 -5 -26M1 2Q0 -14 2 -28M7 0Q5 -12 6 -26", line: "dark", width: 1, opacity: 0.26 },
      { d: "M-17 -36C-23 -44 -23 -60 -17 -74C-12 -87 -6 -98 1 -98S14 -88 19 -74C24 -60 24 -44 18 -36C12 -30 -11 -30 -17 -36Z", fill: "cap" },
      { d: MOREL.deep, fill: "crown", opacity: 0.86 },
      { d: MOREL.lit, fill: "under", opacity: 0.7 },
      { d: "M-19 -52C-20 -66 -14 -82 -8 -91", line: "shine", width: 1.6, opacity: 0.4 },
    ],
    young: [
      { d: limb([0, 5, 14], [0, -4, 12], [0, -16, 11]), fill: "stem" },
      { d: "M-9.500 -14C-13 -20 -11 -30 -6 -37Q-3 -42 0 -42T6 -37C11 -30 13 -20 9.500 -14Q0 -10 -9.500 -14Z", fill: "cap" },
      { d: MORELLO.deep, fill: "crown", opacity: 0.86 },
      { d: MORELLO.lit, fill: "under", opacity: 0.7 },
    ],
  },
};
