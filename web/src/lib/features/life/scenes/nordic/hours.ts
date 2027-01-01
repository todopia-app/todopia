import type { HourLook } from "../../art/day.svelte";

/** Flat planes: the sky from top to horizon and the light round the sun, the far range (lit, shaded), the near walls of
    the fjord (snow, lit, half-lit, shaded), water from far to near, rock, the snow the village stands on, and red. */
type Part = "s1" | "s2" | "s3" | "ring" | "sun" | "f1" | "f2" | "cap" | "a1" | "a2" | "a3" | "w1" | "w2" | "w3" | "r1" | "r2" | "g1" | "g2" | "g3" | "red" | "roof" | "trim";

const GRAPHITE = "#14191e";
const WHITE = "#ffffff";

/** Cool white light by day; the sky is dark enough for white letters just when the letters turn white. */
export const HOURS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.12, colours: { s1: "#c6d3df", s2: "#dfe2e8", s3: "#f7dfd3", ring: "#fbe9dd", sun: "#f3b59a", f1: "#c9ced9", f2: "#b4bccb", cap: "#fbeee8", a1: "#a9b5c4", a2: "#8c9bad", a3: "#67788c", w1: "#e9dcda", w2: "#cfd5dd", w3: "#b5c1cd", r1: "#7f8c99", r2: "#5b6875", g1: "#c9d1d6", g2: "#dce1e4", g3: "#b9c3ca", red: "#ab433d", roof: "#39444f", trim: "#f6f1ee", ink: GRAPHITE } },
  { hour: 8, night: 0, colours: { s1: "#d3e1ea", s2: "#e8eff3", s3: "#fbf6ee", ring: "#fdf8ec", sun: "#fbe0a4", f1: "#d5dfe7", f2: "#bfcdd8", cap: "#ffffff", a1: "#b4c4d0", a2: "#94a8b7", a3: "#6b8295", w1: "#eef3f4", w2: "#d2e0e7", w3: "#b5cad5", r1: "#8d9aa5", r2: "#65737f", g1: "#d5dee2", g2: "#e9eef0", g3: "#c3ced5", red: "#c4443c", roof: "#38434e", trim: "#ffffff", ink: GRAPHITE } },
  { hour: 12, night: 0, colours: { s1: "#d9e6ed", s2: "#eaf1f5", s3: "#fbfdfd", ring: "#f7fafb", sun: "#fbdc93", f1: "#dbe6ed", f2: "#c3d3de", cap: "#ffffff", a1: "#b9cbd7", a2: "#93abbb", a3: "#5f7b8f", w1: "#f3f8f9", w2: "#cfe1ea", w3: "#a9c6d5", r1: "#929fa9", r2: "#65737e", g1: "#d8e2e6", g2: "#f0f4f5", g3: "#c4d1d8", red: "#cb433a", roof: "#36414b", trim: "#ffffff", ink: GRAPHITE } },
  { hour: 16.6, night: 0.08, colours: { s1: "#c9d6e2", s2: "#f0dfd2", s3: "#ffcf96", ring: "#ffe2b8", sun: "#efaa52", f1: "#d9d5d6", f2: "#bdbfc8", cap: "#fff4e3", a1: "#b9bdc6", a2: "#939fae", a3: "#627387", w1: "#ffdcae", w2: "#d6d6d8", w3: "#aebdca", r1: "#8f959d", r2: "#626c77", g1: "#d9dad9", g2: "#efebe5", g3: "#c2c8cc", red: "#c5453a", roof: "#3a424c", trim: "#fff8ec", ink: GRAPHITE } },
  { hour: 18.2, night: 0.42, colours: { s1: "#7686a0", s2: "#938fa7", s3: "#e39b86", ring: "#e9ab92", sun: "#e2705a", f1: "#8f8ba3", f2: "#77789a", cap: "#d9bfc4", a1: "#7a829a", a2: "#616c86", a3: "#465470", w1: "#cf9a92", w2: "#8a89a0", w3: "#66738c", r1: "#5d667a", r2: "#454f62", g1: "#7b8596", g2: "#8f98a6", g3: "#66718a", red: "#a43f3c", roof: "#2b3440", trim: "#ecd9d4", ink: GRAPHITE } },
  { hour: 18.25, night: 0.43, colours: { s1: "#5c6b85", s2: "#5f607c", s3: "#e19985", ring: "#e7a991", sun: "#e06f5a", f1: "#8d89a1", f2: "#757698", cap: "#d7bdc3", a1: "#788098", a2: "#5f6a84", a3: "#45536f", w1: "#cd9891", w2: "#88879e", w3: "#64718a", r1: "#5b6478", r2: "#444e61", g1: "#798394", g2: "#8d96a4", g3: "#646f88", red: "#a33f3c", roof: "#2b3440", trim: "#ead8d3", ink: WHITE } },
  { hour: 20, night: 0.86, colours: { s1: "#1f2d43", s2: "#2f4058", s3: "#5b6580", ring: "#3a4b66", sun: "#f4f1e4", f1: "#465672", f2: "#394963", cap: "#a9b9cb", a1: "#4d6079", a2: "#3b4c64", a3: "#29384e", w1: "#5e6b86", w2: "#3c4f69", w3: "#2c3d55", r1: "#3a485b", r2: "#2a3646", g1: "#40536b", g2: "#50647d", g3: "#33455c", red: "#8e3b3b", roof: "#17202b", trim: "#c3cbd6", ink: WHITE } },
  { hour: 24, night: 1, colours: { s1: "#0c1624", s2: "#15263a", s3: "#28455a", ring: "#1a2f45", sun: "#f4f1e4", f1: "#2c465c", f2: "#22394e", cap: "#8fa8ba", a1: "#38536a", a2: "#294057", a3: "#1a2d41", w1: "#37586c", w2: "#22405a", w3: "#182f46", r1: "#2b3b4d", r2: "#1d2a3a", g1: "#33495f", g2: "#40586f", g3: "#263b50", red: "#7f3638", roof: "#0f1822", trim: "#a9b8c6", ink: WHITE } },
];

const SUNRISE = 4.4;
const SUNSET = 19;

export interface Light {
  isDay: boolean;
  x: number;
  y: number;
}

export function lightAt(hour: number): Light {
  const isDay = hour < SUNSET;
  if (isDay) {
    const way = (hour - SUNRISE) / (SUNSET - SUNRISE);
    return { isDay, x: 660 + way * 290, y: 326 - Math.sin(Math.PI * way) * 138 };
  }
  const way = (hour - SUNSET) / (24 - SUNSET);
  return { isDay, x: 786 + way * 60, y: 322 - Math.sin((Math.PI / 2) * way) * 236 };
}
