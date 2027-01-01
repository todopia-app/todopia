import { clamp } from "../../../../life/domain/misc";
import type { HourLook } from "../../art/day.svelte";

/** `hair`: the line of light on the limb · `air`: the thin air over it · `low`: what the low sun does to the air near the ground. */
type Part = "hair" | "air" | "low";

/** Space is black at every hour; `night` is how much of the faint sky and of the cities the eye is open for. */
export const HOURS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.72, colours: { hair: "#ffd9b0", air: "#3f7dff", low: "#ff7a3c", ink: "#f5f5f5" } },
  { hour: 6.2, night: 0.36, colours: { hair: "#fff0dc", air: "#4f94ff", low: "#ff9a4e", ink: "#f5f5f5" } },
  { hour: 8.5, night: 0.12, colours: { hair: "#f2f8ff", air: "#5aa2ff", low: "#a8ccff", ink: "#f5f5f5" } },
  { hour: 12, night: 0, colours: { hair: "#ffffff", air: "#5ea9ff", low: "#b8d8ff", ink: "#f5f5f5" } },
  { hour: 16, night: 0.08, colours: { hair: "#fff6e6", air: "#5b9bff", low: "#d8d2dc", ink: "#f5f5f5" } },
  { hour: 18.4, night: 0.42, colours: { hair: "#ffc896", air: "#4676f0", low: "#ff6434", ink: "#f5f5f5" } },
  { hour: 20, night: 0.86, colours: { hair: "#a9c6ff", air: "#2f5fd6", low: "#7a4a5e", ink: "#f5f5f5" } },
  { hour: 24, night: 1, colours: { hair: "#8fb2f2", air: "#2450b8", low: "#2b4a86", ink: "#f5f5f5" } },
];

/** The planet below: a circle so wide that only its limb is in the picture. Its left end is lost in the black. */
export const LIMB = { x: 880, y: 3022, r: 2600 } as const;
export const limbAt = (x: number): number => LIMB.y - Math.sqrt(LIMB.r ** 2 - (x - LIMB.x) ** 2);

/** Shooting stars of a shower: all from one side, as they do come, and none through the greeting. */
export const SHOWER = [
  { x: 900, y: 40, scale: 0.9, seconds: 7.3, delay: -1 },
  { x: 1180, y: 250, scale: 0.7, seconds: 6.1, delay: -4.2 },
  { x: 690, y: 210, scale: 0.8, seconds: 8.9, delay: -6.5 },
  { x: 600, y: 300, scale: 0.7, seconds: 9.7, delay: -3.1 },
  { x: 430, y: 300, scale: 0.6, seconds: 7.9, delay: -5.4 },
  { x: 1290, y: 30, scale: 0.75, seconds: 8.3, delay: -2.2 },
  { x: 770, y: 90, scale: 0.65, seconds: 5.7, delay: -0.6 },
  { x: 1110, y: 300, scale: 0.85, seconds: 10.3, delay: -7.7 },
] as const;

interface Station {
  hour: number;
  x: number;
  /** Over the limb; below 0 it is behind the planet. */
  up: number;
  /** How far along the limb its light reaches. */
  reach: number;
  /** How deep under the limb the ground lies in daylight. */
  deep: number;
}
/** It breaks over the limb at dawn, leaves the picture to the right and comes back down in the evening. */
const COURSE: readonly Station[] = [
  { hour: 5, x: 900, up: -13, reach: 520, deep: 3 },
  { hour: 6, x: 930, up: 3, reach: 620, deep: 16 },
  { hour: 7.5, x: 1090, up: 96, reach: 1000, deep: 74 },
  { hour: 9.5, x: 1520, up: 330, reach: 2100, deep: 240 },
  { hour: 12, x: 1780, up: 900, reach: 3400, deep: 420 },
  { hour: 15.5, x: 1640, up: 420, reach: 2300, deep: 260 },
  { hour: 17.4, x: 1240, up: 84, reach: 1100, deep: 84 },
  { hour: 18.6, x: 1010, up: 2, reach: 640, deep: 18 },
  { hour: 19.6, x: 1090, up: -34, reach: 560, deep: 3 },
  { hour: 24, x: 1420, up: -150, reach: 620, deep: 0 },
];

export interface Sun {
  x: number;
  y: number;
  up: number;
  reach: number;
  deep: number;
  /** 1 when it stands on the limb. */
  blaze: number;
}
export function sunAt(time: number): Sun {
  const hour = clamp(time, COURSE[0]!.hour, COURSE.at(-1)!.hour);
  const next = Math.max(1, COURSE.findIndex((station) => station.hour >= hour));
  const [a, b] = [COURSE[next - 1]!, COURSE[next]!];
  const share = (hour - a.hour) / (b.hour - a.hour);
  const between = (part: "x" | "up" | "reach" | "deep") => a[part] + (b[part] - a[part]) * share;
  const x = between("x");
  const up = between("up");
  return { x, y: limbAt(Math.min(1440, x)) - up, up, reach: between("reach"), deep: between("deep"), blaze: Math.max(0, 1 - Math.abs(up - 2) / (up < 2 ? 46 : 110)) };
}
