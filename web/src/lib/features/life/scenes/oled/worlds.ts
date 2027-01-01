import { seeded } from "../../../../life/domain/misc";
import type { FlowerId, Habit } from "../../../../life/domain/types";

/** The seven worlds a habit can be. Everything is drawn on a ball of this radius with its middle on 0,0. */
export const R = 30;
export type WorldKind = "rock" | "ocean" | "bands" | "rings" | "ice" | "lava" | "star";
export const KINDS: Readonly<Record<FlowerId, WorldKind>> = { daisy: "rock", tulip: "ocean", cosmos: "bands", pansy: "rings", bell: "ice", poppy: "lava", spire: "star" };

const round = (value: number) => Math.round(value * 10) / 10;
type Point = readonly [x: number, y: number];
/** A place on the ball as it is seen, in degrees from its middle. */
const onBall = (east: number, north: number): Point => {
  const [a, b] = [(east * Math.PI) / 180, (north * Math.PI) / 180];
  return [R * Math.sin(a) * Math.cos(b), -R * Math.sin(b)];
};
const line = (points: readonly Point[]): string => `M${points.map(([x, y]) => `${round(x)} ${round(y)}`).join("L")}`;
/** A smooth closed line through the points. */
const smooth = (points: readonly Point[]): string => {
  const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const [first] = [middle(points.at(-1)!, points[0]!)];
  return `M${round(first[0])} ${round(first[1])}${points.map((point, i) => {
    const to = middle(point, points[(i + 1) % points.length]!);
    return `Q${round(point[0])} ${round(point[1])} ${round(to[0])} ${round(to[1])}`;
  }).join("")}Z`;
};
/** A ragged patch of ground: its shore goes in and out, and each stretch of it again. */
const patch = (random: () => number, east: number, north: number, size: number, stretch = 1): string => {
  const waves = [2, 3, 5, 8, 13].map((count) => ({ count, turn: random() * 7, high: 0.62 / count ** 0.72 }));
  return smooth(Array.from({ length: 34 }, (_, i) => {
    const angle = (i / 34) * 2 * Math.PI;
    const far = size * (1 + waves.reduce((sum, { count, turn, high }) => sum + Math.sin(angle * count + turn) * high, 0));
    return onBall(Math.max(-88, Math.min(88, east + (Math.cos(angle) * far * stretch) / Math.max(0.3, Math.cos((north * Math.PI) / 180)))), Math.max(-86, Math.min(86, north + Math.sin(angle) * far)));
  }));
};

/** All that lies south of a parallel; painted from north to south these are the bands of a ball seen a little from above. */
export function below(latitude: number, r: number, tilt: number): string {
  const [sin, cos] = [Math.sin((latitude * Math.PI) / 180), Math.cos((latitude * Math.PI) / 180)];
  const y = round(-r * sin * Math.cos(tilt));
  return `M${-r * 1.1} ${y}H${round(-r * cos)}A${round(r * cos)} ${round(r * cos * Math.sin(tilt))} 0 0 0 ${round(r * cos)} ${y}H${r * 1.1}V${r * 1.1}H${-r * 1.1}Z`;
}

/** Craters, `share` of their full size, as one path. Seen from the side a crater is narrow. */
export const craters = (share: number): string => HOLES.map(({ x, y, r }) => {
  const [rx, ry] = [r * share * Math.max(0.35, Math.sqrt(1 - (x * x + y * y) / (R * R))), r * share];
  const turn = Math.atan2(y, x);
  const [dx, dy] = [rx * Math.cos(turn), rx * Math.sin(turn)];
  return `M${round(x - dx)} ${round(y - dy)}A${round(rx)} ${round(ry)} ${Math.round((turn * 180) / Math.PI)} 1 0 ${round(x + dx)} ${round(y + dy)}A${round(rx)} ${round(ry)} ${Math.round((turn * 180) / Math.PI)} 1 0 ${round(x - dx)} ${round(y - dy)}Z`;
}).join("");
const HOLES = (() => {
  const random = seeded(8);
  const placed: { x: number; y: number; r: number }[] = [];
  for (let k = 0; k < 46; k++) {
    // Small ones are far more common.
    const r = Math.max(0.6, 5.6 / (1 + k * 0.42));
    for (let i = 0; i < 30; i++) {
      const [x, y] = onBall((random() - 0.5) * 156, (random() - 0.5) * 150);
      if (placed.some((other) => Math.hypot(other.x - x, other.y - y) < (other.r + r) * 0.9)) continue;
      placed.push({ x, y, r });
      break;
    }
  }
  return placed;
})();
export const [WALLS, PITS, FLOORS] = [craters(1.1), craters(1), craters(0.8)];
/** Bright dust thrown out of the youngest crater. */
export const RAYS = (() => {
  const random = seeded(4);
  const { x, y } = HOLES[2]!;
  return Array.from({ length: 13 }, (_, i) => {
    const angle = (i / 13) * 2 * Math.PI + random() * 0.3;
    const far = 7 + random() * 13;
    return line([[x + Math.cos(angle - 0.1) * 3, y + Math.sin(angle - 0.1) * 3], [x + Math.cos(angle) * far, y + Math.sin(angle) * far], [x + Math.cos(angle + 0.1) * 3, y + Math.sin(angle + 0.1) * 3]]) + "Z";
  }).join("");
})();
export const MARIA = (() => {
  const random = seeded(3);
  return patch(random, -26, 22, 20, 1.2) + patch(random, 14, 32, 13) + patch(random, 30, 2, 14, 0.8);
})();

export const LANDS = (() => {
  const random = seeded(21);
  return patch(random, -30, 26, 21, 0.9) + patch(random, -10, -26, 16, 0.6) + patch(random, 44, 20, 17, 0.9) + patch(random, 50, -36, 8);
})();
export const POLE = (() => {
  const random = seeded(6);
  return patch(random, 0, 84, 17, 1.4) + patch(random, 0, -88, 13, 1.4);
})();
/** Cloud: thin streaks along the parallels, thicker in the two belts of storms, and one storm that turns. */
export const [VEILS, WEATHER] = (() => {
  const random = seeded(14);
  const streak = (points: readonly Point[], thick: number): string => {
    const [from, middle, to] = [points[0]!, points[1]!, points[2]!];
    return `M${round(from[0])} ${round(from[1])}Q${round(middle[0])} ${round(middle[1] - thick)} ${round(to[0])} ${round(to[1])}Q${round(middle[0])} ${round(middle[1] + thick)} ${round(from[0])} ${round(from[1])}Z`;
  };
  const inside = (value: number) => Math.max(-88, Math.min(88, value));
  let veils = "";
  let path = "";
  for (let i = 0; i < 330; i++) {
    const belt = [36, -40, 2][i % 3]!;
    const north = inside(belt + (random() + random() - 1) * 24);
    const east = (random() - 0.5) * 176;
    const wave = Math.sin(east * 0.075 + belt) * 10;
    // Clear sky between the fronts.
    if (Math.sin(east * 0.11 + north * 0.09 + belt) < -0.15) continue;
    const long = 5 + random() ** 2 * 15;
    const slope = Math.cos(east * 0.075 + belt) * 0.75;
    const at = [-0.5, 0, 0.5].map((share) => onBall(inside(east + share * long), inside(north + wave + share * long * slope)));
    if (i % 2) veils += streak(at, 1.6 + random() * 2.4);
    else path += streak(at, 0.6 + random() ** 2 * 1.7);
  }
  const STORM = [16, -8] as const;
  for (let arm = 0; arm < 3; arm++) {
    for (let i = 1; i < 16; i++) {
      const at = (step: number) => {
        const angle = (arm / 3) * 2 * Math.PI + step * 0.3;
        return onBall(STORM[0] + Math.cos(angle) * (1 + step * 0.92), STORM[1] + Math.sin(angle) * (1 + step * 0.82));
      };
      path += streak([at(i - 0.9), at(i), at(i + 0.9)], 1.7 - i * 0.085);
    }
  }
  return [veils, path];
})();

/** Long cracks across the ice, arcs of great circles, wide ones and hair-thin ones. */
export const [CRACKS, HAIRS] = (() => {
  const random = seeded(37);
  const crack = () => {
    const [lean, roll] = [random() * Math.PI, (random() - 0.5) * 2.2];
    // A circle round the ball, tipped by `roll` and turned by `lean`; only its near half is seen.
    const [from, to] = [0.12 + random() * 0.5, 0.55 + random() * 0.4];
    return line(Array.from({ length: 12 }, (_, i) => {
      const angle = Math.PI * (from + ((to - from) * i) / 11);
      const [x, y] = [R * Math.cos(angle), R * Math.sin(angle) * Math.sin(roll) + (random() - 0.5) * 0.7];
      return [x * Math.cos(lean) - y * Math.sin(lean), x * Math.sin(lean) + y * Math.cos(lean)] as const;
    }));
  };
  return [Array.from({ length: 7 }, crack).join(""), Array.from({ length: 16 }, crack).join("")];
})();

/** Plates of black crust: the glow is what shows between them. */
export const PLATES = (() => {
  const random = seeded(52);
  const seeds: [number, number][] = [];
  while (seeds.length < 58) {
    const seed: [number, number] = [(random() - 0.5) * 200, (random() - 0.5) * 190];
    const room = 11 + random() * 17;
    if (seeds.every(([x, y]) => Math.hypot(seed[0] - x, seed[1] - y) > room)) seeds.push(seed);
  }
  const gap = 1.5;
  let path = "";
  for (const [i, [x, y]] of seeds.entries()) {
    // The cell of a seed: what is nearer to it than to any other.
    let cell: [number, number][] = [[-110, -110], [110, -110], [110, 110], [-110, 110]];
    for (const [k, [ox, oy]] of seeds.entries()) {
      if (k === i) continue;
      const [nx, ny] = [ox - x, oy - y];
      const far = Math.hypot(nx, ny);
      if (far > 80) continue;
      const side = ([px, py]: [number, number]) => ((px - x) * nx + (py - y) * ny) / far - far / 2 + gap * (((i * k + i + k) % 7) * 0.36 - 0.42);
      const kept: [number, number][] = [];
      for (const [at, corner] of cell.entries()) {
        const before = cell.at(at - 1)!;
        const [a, b] = [side(before), side(corner)];
        if (a < 0 !== b < 0) kept.push([before[0] + ((corner[0] - before[0]) * a) / (a - b), before[1] + ((corner[1] - before[1]) * a) / (a - b)]);
        if (b < 0) kept.push(corner);
      }
      cell = kept;
    }
    if (cell.length > 2) path += line(cell.map(([px, py]) => onBall(Math.max(-90, Math.min(90, px)), Math.max(-90, Math.min(90, py))))) + "Z";
  }
  return path;
})();

export interface Place {
  habit: Habit;
  x: number;
  y: number;
  scale: number;
  delay: number;
}
export const MOST_WORLDS = 40;
/** Neighbours are never equally large: what is small is further away. */
const SIZES = [1.12, 0.78, 1, 1.2, 0.84, 0.94, 1.16, 0.76, 1.04, 0.9, 1.14, 0.8, 0.98];
/** Rows go back into space: the nearest is the lowest and largest. */
export function placeWorlds(habits: readonly Habit[]): Place[] {
  const shown = habits.slice(0, MOST_WORLDS);
  const rows = shown.length <= 14 ? 1 : shown.length <= 27 ? 2 : 3;
  const perRow = Math.ceil(shown.length / rows);
  const gap = Math.min(190, 1296 / Math.max(1, perRow - 1));
  const first = rows === 1 ? 720 - (gap * (perRow - 1)) / 2 : 72;
  return shown.map((habit, i) => {
    const row = i % rows;
    const at = Math.floor(i / rows);
    const x = first + at * gap + (rows > 1 ? (row - 1) * gap * 0.32 : 0);
    // The arc hangs over the limb and falls with it to the left.
    const arc = 350 + ((x - 880) / 1000) ** 2 * 66;
    const near = rows === 1 ? SIZES[i % SIZES.length]! : [0.7, 0.54, 0.42][row]! * (0.7 + SIZES[(i * 5) % SIZES.length]! * 0.3);
    const lift = rows === 1 ? (near - 1) * 78 + ((i * 37) % 5) * 7 - 14 : -row * 46 + ((i * 7) % 3) * 6;
    return { habit, x: round(x), y: round(arc + lift), scale: near, delay: 0.2 + i * 0.04 };
  });
}
