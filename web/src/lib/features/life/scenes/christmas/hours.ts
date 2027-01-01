import type { HourLook } from "../../art/day.svelte";

/** Sky from top to horizon, mountains (shade, near range, sunlit snow), forests, snow from far to near and its shadow, ice. */
type Part = "s1" | "s2" | "s3" | "m1" | "m2" | "cap" | "f1" | "f2" | "h1" | "h2" | "h3" | "h4" | "shade" | "ice" | "wall";

const INK = "#fff4de";

/** A winter day is short: pale noon, an early golden hour, then a pine-green night full of windows. */
export const HOURS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.92, colours: { s1: "#0c2036", s2: "#1e3c55", s3: "#7b7391", m1: "#3b5674", m2: "#2c4763", cap: "#8197b5", f1: "#1f3f4c", f2: "#12303a", h1: "#6d8bab", h2: "#5f7fa1", h3: "#7391b1", h4: "#567699", shade: "#33537a", ice: "#5f86a4", wall: "#2c4258", ink: INK } },
  { hour: 7.6, night: 0.42, colours: { s1: "#2b4a70", s2: "#6a6386", s3: "#f3b8a0", m1: "#8d8cae", m2: "#6c749b", cap: "#f6cfc4", f1: "#48617a", f2: "#234850", h1: "#cbc6d8", h2: "#b7bdd4", h3: "#cdcfe0", h4: "#a3b2cf", shade: "#7488b2", ice: "#c9b4c4", wall: "#59637c", ink: INK } },
  { hour: 12, night: 0, colours: { s1: "#33678a", s2: "#437490", s3: "#dcebea", m1: "#9dbfd3", m2: "#7ea5bf", cap: "#f4f9fa", f1: "#4d7a80", f2: "#235250", h1: "#e2edf2", h2: "#d3e3ed", h3: "#eaf2f6", h4: "#cadce8", shade: "#8fb1cc", ice: "#a9cde0", wall: "#7d8fa3", ink: INK } },
  { hour: 15.4, night: 0.16, colours: { s1: "#3b5880", s2: "#77698b", s3: "#ffcf96", m1: "#a79fbc", m2: "#8084a9", cap: "#ffe3c6", f1: "#5d6f82", f2: "#28504f", h1: "#f1dfd6", h2: "#dcd1dc", h3: "#efe3e4", h4: "#c9c5da", shade: "#8b93bf", ice: "#e6c6bc", wall: "#7c7690", ink: INK } },
  { hour: 17.2, night: 0.62, colours: { s1: "#1f2f5b", s2: "#544a7c", s3: "#e08f7e", m1: "#6d6694", m2: "#50537f", cap: "#c79ea8", f1: "#354a66", f2: "#183a42", h1: "#9b98bb", h2: "#8088b0", h3: "#949bc0", h4: "#737fa9", shade: "#4c5b8c", ice: "#b08aa0", wall: "#43476a", ink: INK } },
  { hour: 19.5, night: 0.9, colours: { s1: "#0c2138", s2: "#1c3e52", s3: "#4d6c7c", m1: "#33566b", m2: "#26475c", cap: "#7fa0b3", f1: "#1b3f48", f2: "#0f2e33", h1: "#6990a6", h2: "#58809a", h3: "#6b93ab", h4: "#4c7590", shade: "#2f5470", ice: "#5688a0", wall: "#28405a", ink: INK } },
  { hour: 24, night: 1, colours: { s1: "#061725", s2: "#0f2f3a", s3: "#2a5a5e", m1: "#234857", m2: "#1a3b4a", cap: "#5f8798", f1: "#14353b", f2: "#0a2529", h1: "#527a90", h2: "#446c84", h3: "#567f96", h4: "#3b6079", shade: "#234560", ice: "#416f86", wall: "#1f3547", ink: INK } },
];

const SUNRISE = 6.9;
const SUNSET = 16.6;

export interface Light {
  isDay: boolean;
  x: number;
  y: number;
  /** How far a shadow leans to the right for each unit of height. */
  lean: number;
}

/** A low sun, then the moon the sleigh crosses. */
export function lightAt(hour: number): Light {
  const isDay = hour >= SUNRISE - 1 && hour < SUNSET;
  if (isDay) {
    const way = (hour - SUNRISE) / (SUNSET - SUNRISE);
    return { isDay, x: 736 + way * 494, y: 224 - Math.sin(Math.PI * Math.max(0, way)) * 92, lean: (way - 0.45) * 1.5 };
  }
  const way = hour < SUNRISE ? 1.3 : (hour - SUNSET) / (24 - SUNSET);
  return { isDay, x: 904 + way * 78, y: 330 - Math.sin((Math.PI / 2) * Math.min(1, way)) * 240, lean: (way - 0.5) * 0.7 };
}
