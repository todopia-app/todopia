import { seeded } from "../../../../life/domain/misc";
import { limbAt, LIMB } from "./sky";

/** What is seen on the night side from 400 km up: cities with their roads, and clouds. Placed on a real globe and seen through a real lens, so that they crowd towards the limb as they do in a photograph. */

const HEIGHT = 1 + 400 / 6371;
const HORIZON = Math.acos(1 / HEIGHT);
const [SIN, COS] = [Math.sin(HORIZON), Math.cos(HORIZON)];
const LENS = 935;
const round = (value: number) => Math.round(value * 10) / 10;

/** Smooth random hills between 0 and 1. */
function hills(seed: number): (x: number, y: number) => number {
  const random = seeded(seed);
  const SIZE = 64;
  const grid = Float32Array.from({ length: SIZE * SIZE }, random);
  const at = (x: number, y: number) => grid[(y & (SIZE - 1)) * SIZE + (x & (SIZE - 1))]!;
  const ease = (t: number) => t * t * (3 - 2 * t);
  const one = (x: number, y: number) => {
    const [left, top] = [Math.floor(x), Math.floor(y)];
    const [u, v] = [ease(x - left), ease(y - top)];
    const upper = at(left, top) + (at(left + 1, top) - at(left, top)) * u;
    const lower = at(left, top + 1) + (at(left + 1, top + 1) - at(left, top + 1)) * u;
    return upper + (lower - upper) * v;
  };
  return (x, y) => one(x, y) * 0.5 + one(x * 2.1 + 9, y * 2.1) * 0.27 + one(x * 4.3, y * 4.3 + 5) * 0.15 + one(x * 8.7 + 3, y * 8.7) * 0.08;
}

interface Seen {
  x: number;
  y: number;
  /** Units of the picture for one degree across and one along the line of sight. */
  across: number;
  along: number;
}
/** A place `east` and `ahead` degrees from the point under the ship. */
function see(east: number, ahead: number): Seen | undefined {
  const [a, b] = [(east * Math.PI) / 180, (ahead * Math.PI) / 180];
  const x = Math.sin(a);
  const forward = Math.cos(a) * Math.sin(b);
  const up = Math.cos(a) * Math.cos(b) - HEIGHT;
  // Over the edge of the globe.
  if (Math.cos(a) * Math.cos(b) < 1 / HEIGHT) return undefined;
  const depth = forward * COS - up * SIN;
  const height = forward * SIN + up * COS;
  const across = (LENS * x) / depth;
  // The lens bends the horizon a little differently from the picture's circle: what counts is how far under it a place is.
  const horizon = (LENS * SIN * COS - Math.sqrt((LENS * SIN * COS) ** 2 + (COS ** 2 - SIN ** 2) * (SIN * across) ** 2)) / (COS ** 2 - SIN ** 2);
  const down = horizon - (LENS * height) / depth;
  const px = LIMB.x + across;
  if (down < 0 || px < -20 || px > 1460) return undefined;
  const py = limbAt(px) + down;
  if (py > 516) return undefined;
  const scale = (LENS / depth) * (Math.PI / 180);
  return { x: px, y: py, across: scale, along: scale * Math.max(0.03, down / 260 + 0.02) };
}

const land = hills(16);
const isLand = (east: number, ahead: number) => land(east * 0.16 + 20, ahead * 0.16 + 8) > 0.44;

/** Points of light by brightness, faint to bright, each group one path. */
export const CITIES: readonly string[] = (() => {
  const random = seeded(77);
  const bell = () => random() + random() + random() - 1.5;
  const groups = ["", "", "", ""];
  const dot = (east: number, ahead: number, light: number) => {
    const seen = see(east, ahead);
    // Close to the limb the air swallows them.
    if (seen && seen.y - limbAt(seen.x) > 3 + random() * 7) groups[Math.min(3, Math.floor(light * 4))] += `M${round(seen.x)} ${round(seen.y)}h0`;
  };
  const towns: { east: number; ahead: number; size: number }[] = [];
  for (let i = 0; i < 1500 && towns.length < 420; i++) {
    const east = (random() - 0.5) * 34;
    const ahead = 8.5 + 10.4 * random() ** 0.8;
    if (isLand(east, ahead)) towns.push({ east, ahead, size: random() ** 6 });
  }
  for (const { east, ahead, size } of towns) {
    const count = 4 + Math.round(size * 70);
    for (let i = 0; i < count; i++) {
      const away = Math.abs(bell()) * (0.08 + size * 0.5);
      const turn = Math.floor(random() * 7) * 0.9 + bell() * 0.16;
      dot(east + Math.cos(turn) * away, ahead + Math.sin(turn) * away, Math.max(0, 0.86 - away * 1.5) * (0.35 + size * 0.75) + random() * 0.24);
    }
    // A road to the next two towns.
    const near = towns.map((town) => ({ town, far: Math.hypot(town.east - east, town.ahead - ahead) })).filter(({ far }) => far > 0.05 && far < 1.6).sort((a, b) => a.far - b.far).slice(0, 2);
    for (const { town, far } of near) {
      const steps = Math.round(far * 13);
      for (let i = 1; i < steps; i++) if (random() < 0.72) dot(east + ((town.east - east) * i) / steps + bell() * 0.03, ahead + ((town.ahead - ahead) * i) / steps + bell() * 0.03, random() * 0.3);
    }
  }
  return groups;
})();

const cover = hills(41);
/** How thick the clouds are over a place, drawn out along the wind; below 0 the sky is clear. */
const thickness = (east: number, ahead: number) => cover(east * 0.17 + ahead * 0.2 + 30, ahead * 0.5 - east * 0.09 + 12) - 0.5;

/** The grain of the clouds: thousands of flecks, from their veils to their thick middles. */
export const FLECKS: readonly string[] = (() => {
  const random = seeded(5);
  const groups = ["", "", ""];
  for (let i = 0; i < 10000; i++) {
    const east = (random() - 0.5) * 36;
    const ahead = 6 + random() * 13.8;
    const thick = thickness(east, ahead);
    if (thick < -0.02 || random() > 0.12 + thick * 4) continue;
    const seen = see(east, ahead);
    if (!seen) continue;
    const width = round(seen.across * (0.05 + random() ** 3 * 0.3));
    groups[thick < 0.05 ? 0 : thick < 0.11 ? 1 : 2] += `M${round(seen.x)} ${round(seen.y)}h${width}`;
  }
  return groups;
})();

export interface Cloud {
  x: number;
  y: number;
  rx: number;
  ry: number;
  turn: number;
  opacity: number;
}
/** Their soft bodies. */
export const CLOUDS: readonly Cloud[] = (() => {
  const random = seeded(29);
  const clouds: Cloud[] = [];
  for (let i = 0; i < 2600 && clouds.length < 74; i++) {
    const east = (random() - 0.5) * 34;
    const ahead = 6 + random() * 13.4;
    const thick = thickness(east, ahead);
    const seen = thick > 0.045 ? see(east, ahead) : undefined;
    if (!seen) continue;
    const rx = seen.across * (0.5 + random() * 1.3);
    clouds.push({ x: round(seen.x), y: round(seen.y), rx: round(rx), ry: round(Math.max(0.8, seen.along * (0.35 + random() * 0.6))), turn: Math.round(((seen.x - LIMB.x) / LIMB.r) * 57 + (random() - 0.5) * 7), opacity: round(Math.min(0.9, 0.3 + thick * 4)) });
  }
  return clouds;
})();
