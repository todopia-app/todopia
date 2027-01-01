import { clamp } from "../../../../life/domain/misc";
import type { HourLook } from "../../art/day.svelte";
import type { SceneWeather } from "../../art/weather";

/** Sky (top, middle, horizon) · cloud sea (light, middle, shade) · far peaks (far, near) · rock (light, shade) · snow · meadow (light, shade) · walls (light, shade). */
type Part = "s1" | "s2" | "s3" | "c1" | "c2" | "c3" | "p1" | "p2" | "r1" | "r2" | "sn" | "g1" | "g2" | "b1" | "b2";

/** What snow lies on. */
export const LAND: readonly Part[] = ["p1", "p2", "r1", "r2", "sn", "g1", "g2", "b1", "b2"];

/** The mountain at a few hours: thin blue air by day, a violet dawn, the deep navy of the theme at night. */
export const HOURS: readonly HourLook<Part>[] = [
  {
    hour: 5,
    night: 0.72,
    colours: { s1: "#151e4c", s2: "#36407f", s3: "#d29ab0", c1: "#a99bcf", c2: "#6d6fb0", c3: "#3a4585", p1: "#6d67a6", p2: "#464a8a", r1: "#4b5388", r2: "#272f5e", sn: "#c3b9e0", g1: "#33426f", g2: "#1c2650", b1: "#c4bfe2", b2: "#6f74ae", ink: "#f4f1ff" },
  },
  {
    hour: 7.5,
    night: 0.12,
    colours: { s1: "#2c4793", s2: "#4d69b3", s3: "#f3d3cf", c1: "#fff0ec", c2: "#c9cdf0", c3: "#8795d2", p1: "#9fa9dc", p2: "#6e7fc0", r1: "#7d8bbf", r2: "#4a5a98", sn: "#fff4f1", g1: "#5b7398", g2: "#3a507f", b1: "#fff6f1", b2: "#aeb6de", ink: "#ffffff" },
  },
  {
    hour: 12,
    night: 0,
    colours: { s1: "#28469a", s2: "#4a69b8", s3: "#b9cff7", c1: "#fbfdff", c2: "#cddcfa", c3: "#8eaae4", p1: "#94aee4", p2: "#6885c9", r1: "#7b90c6", r2: "#4a62a2", sn: "#ffffff", g1: "#5f80a6", g2: "#3b578a", b1: "#ffffff", b2: "#b3c5ec", ink: "#ffffff" },
  },
  {
    hour: 16.5,
    night: 0.04,
    colours: { s1: "#2e438f", s2: "#5465ab", s3: "#f7d9b9", c1: "#fff3df", c2: "#d9cfe6", c3: "#8f94cd", p1: "#a7a6d3", p2: "#7279b6", r1: "#8d8cb9", r2: "#4d5895", sn: "#fff3e0", g1: "#667a98", g2: "#3f527f", b1: "#fff5e4", b2: "#b3b1d8", ink: "#ffffff" },
  },
  {
    hour: 18.8,
    night: 0.46,
    colours: { s1: "#1f2a68", s2: "#51488f", s3: "#f3a08c", c1: "#f5b5a8", c2: "#a47db0", c3: "#534f95", p1: "#86629d", p2: "#524b8d", r1: "#665a94", r2: "#322f68", sn: "#f3c3bd", g1: "#434a79", g2: "#252d5a", b1: "#f8d3c4", b2: "#857db5", ink: "#fff6f0" },
  },
  {
    hour: 20.5,
    night: 0.88,
    colours: { s1: "#101a46", s2: "#28326e", s3: "#6d5f9f", c1: "#8a8dca", c2: "#4c5596", c3: "#253061", p1: "#454a88", p2: "#2d376f", r1: "#36427a", r2: "#1a244e", sn: "#8f99cf", g1: "#28376a", g2: "#141e45", b1: "#a7afdc", b2: "#4e5a97", ink: "#f2f4ff" },
  },
  {
    hour: 24,
    night: 1,
    colours: { s1: "#0a1230", s2: "#17224f", s3: "#33478a", c1: "#7f93d8", c2: "#3f5196", c3: "#1a2654", p1: "#33427c", p2: "#202d5e", r1: "#2b3a6d", r2: "#131c40", sn: "#7f90cb", g1: "#1f2f5e", g2: "#0e1738", b1: "#93a3da", b2: "#3d4c88", ink: "#eef2ff" },
  },
];

const SUNSET = 19.4;

/** The sun until the evening, then the moon: where it stands. It stays off the greeting. */
export function lightAt(time: number): { isSun: boolean; x: number; y: number } {
  const isSun = time < SUNSET;
  const way = clamp(isSun ? (time - 4.8) / 14.8 : (time - SUNSET) / 5, 0, 1);
  return isSun ? { isSun, x: 590 + way * 640, y: 330 - Math.sin(Math.PI * way) * 262 } : { isSun, x: 640 + way * 110, y: 300 - Math.sin((Math.PI / 2) * way) * 208 };
}

/**
 * The place stands over the clouds: those of a grey day only rise around it, and the stars go on. What falls comes from
 * clouds over the mountain too: how far these have closed, 0 to 1.
 */
export const overhead = ({ rain, snow }: SceneWeather): number => clamp(Math.max(rain, snow) * 2.6, 0, 1);

/** How far the dome is open, 0 to 1: it opens as the first stars come. */
export const domeOpen = (night: number): number => clamp((night - 0.35) / 0.45, 0, 1);
