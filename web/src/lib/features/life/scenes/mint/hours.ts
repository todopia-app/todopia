import { lookAt, type HourLook, type MixedLook } from "../../art/day.svelte";
import { twilight } from "../twilight";

type Part =
  // The water under the surface, in the middle and far away; the light on the waves above.
  | "w1" | "w2" | "w3" | "surf"
  // The reef in the haze, the arch in the light, as it is and in its shade; the rocks close by.
  | "far" | "arch1" | "arch2" | "arch3" | "near1" | "near2"
  // Sand far and close by, and the shade in its ripples.
  | "sand1" | "sand2" | "sandD"
  // What grows on the reef: warm, rosy, green.
  | "coral" | "rose" | "weed"
  | "shell1" | "shell2" | "shell3" | "skin" | "fish";

/** What keeps more of its colour than the water does when clouds come over the lagoon. */
export const REEF: readonly Part[] = ["arch1", "arch2", "arch3", "near1", "near2", "coral", "rose", "weed", "shell1", "shell2", "shell3", "skin", "fish"];

const PINE = "#0a3a35";
const MILK = "#eefff8";

/** The lagoon at a few moments of the day; `lagoonAt` mixes the rest. */
const LOOKS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.3, colours: { w1: "#dcefd8", w2: "#a9d6c2", w3: "#5d9f9f", surf: "#fff6dc", far: "#82b9b0", arch1: "#a9c7b0", arch2: "#6fa39b", arch3: "#4a8285", near1: "#5a8f88", near2: "#346a6b", sand1: "#a9ccbb", sand2: "#e8e2c8", sandD: "#b9c4ab", coral: "#d8a68f", rose: "#c795a3", weed: "#7fb08a", shell1: "#a3b283", shell2: "#75906a", shell3: "#4b6d5b", skin: "#c9d7ae", fish: "#e4f0d8", ink: PINE } },
  { hour: 8, night: 0, colours: { w1: "#e2faec", w2: "#a4e5d3", w3: "#4db0ad", surf: "#ffffff", far: "#7fcbc0", arch1: "#b9dcc0", arch2: "#6fb5aa", arch3: "#3f8d90", near1: "#55a197", near2: "#2b7476", sand1: "#97d6c6", sand2: "#f1e8cd", sandD: "#d0dcc4", coral: "#efab8e", rose: "#e093a6", weed: "#7cc492", shell1: "#b5c487", shell2: "#7fa06a", shell3: "#4b7a5f", skin: "#dce8ba", fish: "#f4fff4", ink: PINE } },
  { hour: 12.5, night: 0, colours: { w1: "#e4fdf4", w2: "#96e6dc", w3: "#35a7b0", surf: "#ffffff", far: "#6fcac8", arch1: "#c3e8cd", arch2: "#66b9b3", arch3: "#318a94", near1: "#4aa39f", near2: "#1f7079", sand1: "#8fd8cf", sand2: "#f6ecd2", sandD: "#d3e4d0", coral: "#ffae8c", rose: "#ee94ab", weed: "#74cc98", shell1: "#bfcf8a", shell2: "#82a86c", shell3: "#487d64", skin: "#e4f0c2", fish: "#ffffff", ink: PINE } },
  { hour: 16.6, night: 0.04, colours: { w1: "#ffedb4", w2: "#a6e0c8", w3: "#3f9ea0", surf: "#fffbe4", far: "#86c4b2", arch1: "#f0dda4", arch2: "#7db8a2", arch3: "#3f8a88", near1: "#6aa392", near2: "#2f6f70", sand1: "#bfe0c4", sand2: "#f9dfae", sandD: "#e0cf9f", coral: "#f8a375", rose: "#e58c8e", weed: "#97b973", shell1: "#d8c576", shell2: "#9a9d5a", shell3: "#5c7450", skin: "#f0e2a8", fish: "#fff8d8", ink: PINE } },
  { hour: 17.4, night: 0.12, colours: { w1: "#ffdf9f", w2: "#a3d2b9", w3: "#358c97", surf: "#fff5d2", far: "#74b5aa", arch1: "#f7d495", arch2: "#6fa89c", arch3: "#357c82", near1: "#5f9688", near2: "#28646a", sand1: "#aed3b9", sand2: "#f7d49c", sandD: "#dcbf8a", coral: "#fb976c", rose: "#e07f86", weed: "#88b076", shell1: "#e0bf6a", shell2: "#9b9456", shell3: "#566b4d", skin: "#f3dc9e", fish: "#fff0c8", ink: PINE } },
  { hour: 18.6, night: 0.55, colours: { w1: "#4b4b7c", w2: "#35577f", w3: "#214a68", surf: "#ffc9b4", far: "#33607f", arch1: "#7c7a9e", arch2: "#3d5d7c", arch3: "#24425f", near1: "#315774", near2: "#1b384f", sand1: "#3f6b86", sand2: "#a09ab0", sandD: "#6c7694", coral: "#c47f87", rose: "#a9719a", weed: "#4f8a88", shell1: "#8f9486", shell2: "#5b7476", shell3: "#36535f", skin: "#adb3a4", fish: "#d3c8dc", ink: MILK } },
  { hour: 20.5, night: 0.9, colours: { w1: "#23507a", w2: "#143f5f", w3: "#0b2d45", surf: "#bfe6ea", far: "#17435e", arch1: "#3f7086", arch2: "#1d4a62", arch3: "#0f3147", near1: "#1a465c", near2: "#0c2a3b", sand1: "#1c4b62", sand2: "#54808f", sandD: "#366377", coral: "#7f6a86", rose: "#6d5c86", weed: "#2f6f74", shell1: "#6c8c86", shell2: "#3d646b", shell3: "#234552", skin: "#83a29d", fish: "#a9d2d6", ink: MILK } },
  { hour: 24, night: 1, colours: { w1: "#164164", w2: "#0c304c", w3: "#062136", surf: "#a5dfe2", far: "#10364e", arch1: "#2f5f74", arch2: "#143c52", arch3: "#0a263a", near1: "#12384c", near2: "#07202f", sand1: "#143e53", sand2: "#406b7b", sandD: "#285163", coral: "#665a7a", rose: "#584f78", weed: "#235d64", shell1: "#587974", shell2: "#30555c", shell3: "#1a3a47", skin: "#6e8f8b", fish: "#8fc0c6", ink: MILK } },
];

export function lagoonAt(time: number): MixedLook<Part> {
  const { hour, isLight } = twilight(time, 17.4, 18.5);
  const { night, colours } = lookAt(LOOKS, hour);
  return { night, colours: { ...colours, ink: isLight ? MILK : PINE } };
}

const SUNSET = 19.2;
/** Where the sun, later the moon, stands over the waves, and how high it is: 0 at the horizon, 1 at noon. */
export function sunAt(hour: number): { isSun: boolean; x: number; high: number } {
  const isSun = hour < SUNSET;
  const way = isSun ? (hour - 4.2) / (SUNSET - 4.2) : (hour - SUNSET) / 6;
  return isSun ? { isSun, x: 690 + way * 300, high: Math.sin(Math.PI * way) } : { isSun, x: 850 + way * 50, high: 0.3 + way * 0.4 };
}
