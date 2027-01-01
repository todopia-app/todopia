import type { FlowerId } from "../../../../life/domain/types";

/** The seven things a village by a fjord is made of, in plain planes. 0,0 is the middle of the foot; the light comes from the left. */
export type BuildingKind = "rorbu" | "boat" | "boathouse" | "turf" | "church" | "sauna" | "lighthouse";
export const KINDS: Readonly<Record<FlowerId, BuildingKind>> = { daisy: "rorbu", tulip: "boat", cosmos: "boathouse", pansy: "turf", bell: "church", poppy: "sauna", spire: "lighthouse" };
/** Where it stands: afloat, with its feet in the water, or on the snow. */
export type Lane = "water" | "edge" | "snow";
export const LANES: Readonly<Record<BuildingKind, Lane>> = { boat: "water", rorbu: "edge", boathouse: "edge", turf: "snow", church: "snow", sauna: "snow", lighthouse: "snow" };

export interface Building {
  /** Stone, piles and planks: what is never painted. */
  foot: string;
  /** Painted walls in the light and in the shade. */
  front: string;
  side: string;
  /** The roof, and its boards along the gable. */
  roof: string;
  trim: string;
  /** The lines between the boards. */
  boards: string;
  windows: string;
  /** Thick snow while nobody is there; a little of it stays. */
  snow: string;
  /** The side of that snow which the light does not reach. */
  drift: string;
  rest: string;
  /** Where the light and the smoke come from. */
  glow: readonly [x: number, y: number, radius: number];
  chimney?: readonly [x: number, y: number];
  height: number;
}

type Point = readonly [x: number, y: number];
const n = (value: number) => Math.round(value * 10) / 10;
export const shape = (...points: Point[]): string => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`;
const box = (x: number, y: number, width: number, height: number, lift = 0): string => shape([x, y], [x + width, y - lift], [x + width, y + height - lift], [x, y + height]);
const strokes = (xs: readonly number[], from: number, to: number): string => xs.map((x) => `M${n(x)} ${n(from)}V${n(to)}`).join("");

interface House {
  x: number;
  width: number;
  /** The foot of its walls. */
  y: number;
  wall: number;
  gable: number;
  depth: number;
}
/** How much the far end of a side stands higher. */
const RISE = 0.1;
function house({ x, width, y, wall, gable, depth }: House) {
  const [right, middle, eave, top, lift] = [x + width, x + width / 2, y - wall, y - wall - gable, depth * RISE];
  const roof = shape([middle, top - 2], [middle + depth + 2, top - 2 - lift], [right + depth + 3, eave + 3 - lift], [right + 3, eave + 3]);
  return {
    front: shape([x, y], [x, eave], [middle, top], [right, eave], [right, y]),
    side: shape([right, y], [right, eave], [right + depth, eave - lift], [right + depth, y - lift]),
    roof,
    trim: shape([x - 3.5, eave + 3], [middle, top - 2.6], [right + 3.5, eave + 3], [right + 2, eave + 5], [middle, top + 1.6], [x - 2, eave + 5]),
    snow: shape([x - 6, eave + 3], [x - 5, eave - 1], [middle - 2, top - 8], [middle + 2, top - 9], [middle + depth, top - 9 - lift], [middle + depth + 5, top - 5 - lift], [right + depth + 5, eave + 3 - lift], [right + depth + 1, eave + 5 - lift], [right + 5, eave + 5], [middle + 0.5, top + 1], [x - 3, eave + 5.5]),
    drift: shape([middle + 2, top - 9], [middle + depth, top - 9 - lift], [middle + depth + 5, top - 5 - lift], [right + depth + 5, eave + 3 - lift], [right + depth + 1, eave + 5 - lift], [right + 5, eave + 5]),
    rest: shape([middle + 1, top - 2], [middle + depth + 2, top - 2 - lift], [middle + depth + 3.4, top - lift], [middle + depth * 0.6, top + 1 - lift * 0.6], [middle + 2.6, top + 0.6]) + shape([right + depth * 0.3, eave + 3 - lift * 0.3], [right + depth * 0.36, eave - 1.6 - lift * 0.3], [right + depth * 0.7, eave - 0.6 - lift * 0.7], [right + depth * 0.82, eave + 3 - lift * 0.8]),
    /** A window in the side, `at` of its length. */
    pane: (at: number, up: number, w: number, h: number) => box(right + depth * at, y - up - h - lift * at, w, h, w * RISE),
    boards: strokes(Array.from({ length: Math.floor(width / 5) - 1 }, (_, i) => x + 5 * (i + 1)), y, eave - 1) + Array.from({ length: Math.floor(depth / 5) - 1 }, (_, i) => `M${n(right + 5 * (i + 1))} ${n(y - (i + 1) * 5 * RISE)}V${n(eave + 3 - (i + 1) * 5 * RISE)}`).join(""),
    corners: `M${x + 0.8} ${y}V${eave + 2}M${right} ${y}V${eave + 2}M${right + depth - 0.8} ${n(y - lift)}V${n(eave + 3 - lift)}`,
  };
}

const RORBU = house({ x: -37, width: 33, y: -13, wall: 23, gable: 18, depth: 39 });
const NAUST = house({ x: -31, width: 46, y: -3, wall: 17, gable: 27, depth: 19 });
const TURF = house({ x: -36, width: 31, y: -4, wall: 18, gable: 13, depth: 41 });

export interface Frames {
  /** White frames and corners, drawn as lines. */
  frames?: string;
}
export const BUILDINGS: Readonly<Record<Exclude<BuildingKind, "boat">, Building & Frames>> = {
  rorbu: {
    ...RORBU,
    foot: strokes([-35, -24, -12, 0, 12, 24, 33], -12, 6) + "M-24 -10L-12 3M12 -10L0 3",
    windows: box(-32, -30, 8, 9) + box(-17, -30, 8, 9) + box(-24, -44, 7, 6) + RORBU.pane(0.12, 7, 8, 9) + RORBU.pane(0.44, 7, 8, 9) + RORBU.pane(0.74, 7, 7, 9),
    frames: RORBU.corners,
    glow: [-6, -26, 58],
    chimney: [6, -61],
    height: 64,
  },
  boathouse: {
    ...NAUST,
    foot: "M-22 -2L-27 9M8 -2L11 9M-18 2H8M-20 6H9",
    windows: box(-12, -38, 8, 6),
    frames: NAUST.corners,
    glow: [-8, -14, 52],
    height: 50,
  },
  turf: {
    ...TURF,
    foot: shape([-38, 0], [-38, -5], [-5, -5], [38, -9], [38, -4], [-5, 0]),
    windows: box(-32, -17, 7, 8) + TURF.pane(0.12, 6, 8, 8) + TURF.pane(0.44, 6, 8, 8) + TURF.pane(0.76, 6, 7, 8),
    frames: TURF.corners,
    glow: [-2, -14, 54],
    chimney: [12, -46],
    height: 48,
  },
  // Steep roofs over each other, each narrower than the one below.
  church: {
    front: shape([-25, 0], [-25, -17], [0, -17], [0, 0]) + shape([-16, -29], [-16, -40], [0, -62], [0, -29]) + shape([-6.5, -56], [-6.5, -73], [0, -73], [0, -56]),
    side: shape([0, 0], [0, -17], [25, -17], [25, 0]) + shape([0, -29], [0, -62], [16, -40], [16, -29]) + shape([0, -56], [0, -73], [6.5, -73], [6.5, -56]),
    foot: shape([-28, 0], [-27, -3], [27, -3], [28, 0]),
    roof: shape([-31, -14], [-18, -31], [18, -31], [31, -14]) + shape([-21.500, -36], [0, -66], [21.500, -36], [17.500, -36], [0, -59], [-17.500, -36]) + shape([-10.500, -70], [0, -86], [10.500, -70]) + shape([-2.600, -82], [0, -106], [2.600, -82]) + shape([-9.500, -13], [0, -27], [9.500, -13], [7, -13], [0, -22.500], [-7, -13]),
    // Dragons' heads on the ridges, as on the old ones, and the cross.
    trim: "M-21 -36L-25.500 -40.500L-24 -42.500L-19 -39ZM21 -36L25.500 -40.500L24 -42.500L19 -39ZM-.8 -114H.8V-104H-.8ZM-3.600 -111.400H3.600V-109.800H-3.600Z",
    boards: strokes([-20, -15, -10, 10, 15, 20], 0, -14) + strokes([-12, -8, 8, 12], -31, -42),
    windows: "M-19.500 -5V-10.500L-17.500 -12.500L-15.500 -10.500V-5ZM15.500 -5V-10.500L17.500 -12.500L19.500 -10.500V-5ZM-3.600 0V-11L0 -16L3.600 -11V0ZM-8.500 -34V-40L-6.500 -42.500L-4.500 -40V-34ZM4.500 -34V-40L6.500 -42.500L8.500 -40V-34ZM-2.200 -61V-67L0 -69.500L2.200 -67V-61Z",
    snow: shape([-34, -12], [-20, -35], [20, -35], [34, -12], [29, -13], [18, -28], [-18, -28], [-29, -13]) + shape([-24, -34], [-1.500, -71], [1.500, -71], [24, -34], [18, -36.500], [0, -62], [-18, -36.500]) + shape([-12.500, -68], [-2, -88], [2, -88], [12.500, -68], [7, -71], [0, -79], [-7, -71]),
    drift: shape([0, -35], [20, -35], [34, -12], [29, -13], [18, -28], [0, -28]) + shape([0, -71], [1.500, -71], [24, -34], [18, -36.500], [0, -62]) + shape([0, -88], [2, -88], [12.500, -68], [7, -71], [0, -79]),
    rest: shape([-29, -16.600], [-22, -25.700], [-12, -26.500], [-20, -18]) + shape([6, -57.600], [14, -46.500], [13, -44], [4, -56]),
    glow: [0, -20, 60],
    height: 112,
  },
  sauna: {
    foot: "M-34 0V-3M-20 0V-3M-4 0V-3M12 0V-3M30 -1V-4M-37 -3.600H14L35 -5.600",
    front: shape([-29, -4], [-29, -25], [13, -36], [13, -4]),
    side: shape([13, -4], [13, -36], [31, -38], [31, -6]),
    roof: shape([-34, -24.500], [-33, -28], [14, -40.500], [36, -42.800], [36, -39], [14, -36.500]),
    trim: "",
    boards: Array.from({ length: 5 }, (_, i) => `M-29 ${-8 - i * 4}H13L31 ${-10 - i * 4}`).join("") + "M-15 -29H13L31 -31M0 -33H13L31 -35",
    windows: box(-23, -22, 19, 13) + shape([18, -7], [18, -29], [26, -30], [26, -8]),
    frames: "",
    snow: shape([-36, -24], [-35, -31], [-31, -34], [12, -46], [35, -48.500], [38, -45], [37, -39], [14, -37], [-33, -24.600]),
    drift: shape([12, -46], [35, -48.500], [38, -45], [37, -39], [14, -37]),
    rest: shape([-30, -28.800], [-24, -32], [-8, -35.500], [2, -37.300]),
    glow: [-10, -16, 52],
    chimney: [4, -58],
    height: 60,
  },
  lighthouse: {
    foot: shape([-20, 0], [-16, -7], [15, -7], [19, 0]),
    front: shape([-11.700, -22], [-10.600, -37], [1, -37], [1, -22]) + shape([-9.600, -52], [-8.600, -66], [1, -66], [1, -52]) + shape([-9, -84], [0, -97], [0, -84]) + shape([14, 0], [14, -12], [21, -19], [28, -12], [28, 0]),
    side: shape([1, -22], [1, -37], [10.600, -37], [11.700, -22]) + shape([1, -52], [1, -66], [8.600, -66], [9.600, -52]) + shape([0, -84], [0, -97], [9, -84]) + shape([28, 0], [28, -12], [40, -13], [40, -1]),
    roof: shape([-13, -69], [13, -69], [12, -65.500], [-12, -65.500]) + shape([21, -21], [34, -22.300], [43, -11], [30.500, -10]),
    trim: "",
    boards: "M-11.500 -69V-75H11.500V-69M-6 -75V-69M6 -75V-69M0 -97V-102",
    windows: "M-3 -40H2V-48H-3ZM-3.500 -12H1.500V-19H-3.500ZM18.500 -5V-11H23.500V-5Z",
    snow: shape([-11, -83], [-1, -100], [1, -100], [11, -83], [0, -88]) + shape([-15, -68], [-14, -72], [14, -72], [15, -68]) + shape([11, -9], [20.500, -26], [35, -27], [45, -10], [41, -9], [31, -8.500], [21, -18.500], [13, -9]),
    drift: shape([0, -100], [1, -100], [11, -83], [0, -88]) + shape([20.500, -26], [35, -27], [45, -10], [41, -9], [31, -8.500]),
    rest: shape([22.500, -20.500], [34, -21.700], [37, -18], [26, -17]),
    glow: [0, -79, 46],
    height: 102,
  },
};

/** The lighthouse's white body, which no habit paints. */
export const TOWER = { light: shape([-13, -7], [-8.600, -66], [1, -66], [1, -7]), shade: shape([1, -7], [1, -66], [8.600, -66], [13, -7]), lantern: shape([-6, -69], [-6, -84], [6, -84], [6, -69]) } as const;
/** The turf on a roof: thick, with grass along its edge. */
export const SOD = shape([-22, -38.500], [-20.500, -42.500], [22, -46.700], [37, -29], [40, -24.500], [-4, -19.500], [-20.500, -34], [-37, -19.500], [-40, -22]) + "M-18 -42L-17 -47L-15 -42.500M-8 -43L-9 -47.500L-5.500 -43.500M3 -44.500L5 -49L6 -45M15 -45.500L14 -50L18 -46";
/** The two leaves of the boathouse's door, and what stands behind it. */
export const DOOR = { left: shape([-22, -3], [-22, -25], [-8, -25], [-8, -3]), right: shape([-8, -3], [-8, -25], [6, -25], [6, -3]), hole: shape([-22, -3], [-22, -25], [6, -25], [6, -3]), bow: "M-8 -18Q-2 -10 -3 -3H-13Q-14 -10 -8 -18Z" } as const;
/** A Nordland boat: high at both ends, one mast, one square sail. */
export const BOAT = {
  hull: "M-41 -21Q-38 -3 -24 4H20Q35 -2 43 -23Q33 -10 16 -8.500H-17Q-32 -9.500 -41 -21Z",
  shade: "M-37.500 -11Q-33 -1 -24 4H20Q32 -1 39 -13Q30 -3 16 -2H-18Q-31 -3 -37.500 -11Z",
  strakes: "M-39.500 -15.500Q-31 -6 -17 -5.200H16Q32 -6.500 41.500 -17.500M-36 -8.500Q-29 -2 -18 -1.500H16Q29 -2.500 37.500 -10",
  snow: "M-41 -23Q-33 -12.500 -17 -12Q0 -14.500 16 -12Q33 -13.500 43 -25Q35 -9 16 -7.500H-17Q-33 -8 -41 -23Z",
  mast: "M-1.200 -8V-80H1.200V-8ZM-23 -71L23 -73V-71.200L-23 -69.200Z",
  ropes: "M0 -79L-37 -16M0 -79L38 -18",
  sail: "M-21.500 -69.500L21.500 -71.500Q25 -43 22 -17Q0 -11 -24.500 -15.500Q-20 -42 -21.500 -69.500Z",
  belly: "M4 -70.700L21.500 -71.500Q25 -43 22 -17Q13 -14 5 -13.500Q12 -42 4 -70.700Z",
  stripe: "M-20.900 -52L23.300 -54L23.500 -39L-21.400 -36.500Z",
  furled: "M-22 -71.500Q0 -67 22 -73.500L22 -69Q0 -62 -22 -67Z",
} as const;
