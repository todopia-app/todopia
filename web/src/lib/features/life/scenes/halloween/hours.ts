import type { HourLook } from "../../art/day.svelte";

/** Sky from top to horizon, far and near hills, the manor's hill, the ground from far to near, the footpath, bare wood,
    the manor's walls and roofs, stone, fog, clouds, and the edge of light on whatever faces the moon. The cat, near and
    far, and the bats. */
type Part = "s1" | "s2" | "s3" | "m1" | "m2" | "h1" | "h2" | "h3" | "h4" | "path" | "wood" | "wall" | "roof" | "stone" | "fog" | "cl" | "rim" | "cat" | "cat-far" | "bat" | "bone";

const INK = "#fbf0d6";

/** A sun that never gets through, then a night that belongs to the moon. */
export const HOURS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.9, colours: { s1: "#120b26", s2: "#2c1c46", s3: "#7c425f", m1: "#452c56", m2: "#322045", h1: "#271a39", h2: "#221932", h3: "#1f212b", h4: "#111219", path: "#4f4059", wood: "#0c0615", wall: "#33244a", roof: "#150c24", stone: "#4a4058", fog: "#8f7a9c", cl: "#2a1b3e", rim: "#c79aa8", cat: "#0a0610", "cat-far": "#130c1c", bat: "#0d0716", bone: "#2b1c3a", ink: INK } },
  { hour: 7.8, night: 0.4, colours: { s1: "#33254c", s2: "#623f60", s3: "#d98a66", m1: "#8a5a72", m2: "#674662", h1: "#54405f", h2: "#463a52", h3: "#3d4238", h4: "#23291f", path: "#937a80", wood: "#1c1027", wall: "#54426a", roof: "#2b1c3e", stone: "#756a7c", fog: "#dcb3a6", cl: "#5c4060", rim: "#ffcf9f", cat: "#0f0916", "cat-far": "#1b1226", bat: "#1b1026", bone: "#46304f", ink: INK } },
  { hour: 12, night: 0.12, colours: { s1: "#45375d", s2: "#6d4c68", s3: "#e0a16c", m1: "#a2797f", m2: "#7c5b74", h1: "#665270", h2: "#544a5e", h3: "#4d5440", h4: "#2e3527", path: "#b39a8c", wood: "#27182f", wall: "#6a5680", roof: "#392649", stone: "#8f8590", fog: "#ecd0b8", cl: "#785a72", rim: "#ffdfae", cat: "#120b19", "cat-far": "#22172c", bat: "#23162d", bone: "#543b5b", ink: INK } },
  { hour: 16.4, night: 0.3, colours: { s1: "#38254b", s2: "#743a50", s3: "#e67a34", m1: "#98504f", m2: "#6f3d58", h1: "#523652", h2: "#443248", h3: "#404030", h4: "#262a1f", path: "#ab7a5e", wood: "#1f1127", wall: "#573c62", roof: "#2e1a3a", stone: "#7c6570", fog: "#efa878", cl: "#7a4152", rim: "#ffb878", cat: "#10080f", "cat-far": "#1e1220", bat: "#1c0f22", bone: "#4b2c44", ink: INK } },
  { hour: 18.4, night: 0.68, colours: { s1: "#1c1030", s2: "#43204a", s3: "#b8452c", m1: "#632b48", m2: "#472444", h1: "#341d3b", h2: "#2c1c34", h3: "#282430", h4: "#15151c", path: "#6c4753", wood: "#100817", wall: "#3a2347", roof: "#1b0e27", stone: "#584457", fog: "#a8605f", cl: "#48213f", rim: "#ee9a6c", cat: "#0a0610", "cat-far": "#150c1a", bat: "#11081a", bone: "#381d38", ink: INK } },
  { hour: 20.6, night: 0.94, colours: { s1: "#0d081d", s2: "#22143a", s3: "#5a2b55", m1: "#3f2652", m2: "#301d44", h1: "#271940", h2: "#221836", h3: "#1f2131", h4: "#10121c", path: "#5c4a70", wood: "#090411", wall: "#2d2047", roof: "#120a21", stone: "#4c4562", fog: "#6d5488", cl: "#291a40", rim: "#cdbfe0", cat: "#07040c", "cat-far": "#110a1b", bat: "#0a0512", bone: "#2a1b3d", ink: INK } },
  { hour: 24, night: 1, colours: { s1: "#070413", s2: "#150d29", s3: "#33204c", m1: "#2c1e44", m2: "#221737", h1: "#1d1431", h2: "#1a142c", h3: "#191c2b", h4: "#0b0d16", path: "#4d4366", wood: "#060309", wall: "#251b3d", roof: "#0d071a", stone: "#403b57", fog: "#594878", cl: "#1c1230", rim: "#c4cbe6", cat: "#050309", "cat-far": "#0e0816", bat: "#070410", bone: "#241835", ink: INK } },
];

const SUNRISE = 5.6;
const SUNSET = 18.2;

export interface Light {
  isDay: boolean;
  x: number;
  y: number;
}

/** A dim sun behind the overcast, then the huge moon that rises behind the manor. */
export function lightAt(hour: number): Light {
  const isDay = hour >= SUNRISE && hour < SUNSET;
  if (isDay) {
    const way = (hour - SUNRISE) / (SUNSET - SUNRISE);
    return { isDay, x: 1000 + way * 190, y: 300 - Math.sin(Math.PI * way) * 180 };
  }
  const way = hour < SUNRISE ? 1.1 : (hour - SUNSET) / (24 - SUNSET);
  return { isDay, x: 988 + way * 32, y: 376 - Math.sin((Math.PI / 2) * Math.min(1, way * 1.3)) * 194 };
}
