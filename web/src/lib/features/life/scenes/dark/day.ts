import { clamp } from "../../../../life/domain/misc";
import type { HourLook } from "../../art/day.svelte";

/** Sky (top, middle, horizon) · mountains (far, near) · forest (far, middle, near) · water (far, near) · shine on it · bank (light, shade) · logs (light, shade) · roof. */
type Part = "s1" | "s2" | "s3" | "m1" | "m2" | "f1" | "f2" | "f3" | "w1" | "w2" | "sh" | "k1" | "k2" | "c1" | "c2" | "rf";

/** The lake at a few hours. The theme is dark, so its day is an overcast one: graphite with moss in it. */
export const HOURS: readonly HourLook<Part>[] = [
  {
    hour: 5,
    night: 0.74,
    colours: { s1: "#20272b", s2: "#3b454a", s3: "#b0928a", m1: "#5d6165", m2: "#434b4e", f1: "#364142", f2: "#283334", f3: "#1b2425", w1: "#947f7b", w2: "#29343a", sh: "#e8c9bb", k1: "#36413b", k2: "#1d2523", c1: "#6e5649", c2: "#46382f", rf: "#2c3335", ink: "#f4f2ee" },
  },
  {
    hour: 7.5,
    night: 0.16,
    colours: { s1: "#3c4a4a", s2: "#566663", s3: "#c5c3b0", m1: "#8a9893", m2: "#6d7d78", f1: "#566a62", f2: "#405349", f3: "#2b3b34", w1: "#b3b9aa", w2: "#4c605e", sh: "#f0eddc", k1: "#5b6b56", k2: "#33413a", c1: "#9b7a60", c2: "#6a5342", rf: "#424c4b", ink: "#fbfaf5" },
  },
  {
    hour: 12,
    night: 0,
    colours: { s1: "#435250", s2: "#5a6a65", s3: "#afbbb1", m1: "#8b9b95", m2: "#6d7f79", f1: "#587064", f2: "#41584c", f3: "#2b3f36", w1: "#a3b1a9", w2: "#4b625f", sh: "#eaf0e6", k1: "#63755c", k2: "#37473d", c1: "#a48167", c2: "#705847", rf: "#465250", ink: "#fbfbf7" },
  },
  {
    hour: 16.5,
    night: 0.06,
    colours: { s1: "#424b49", s2: "#62695f", s3: "#d3bd93", m1: "#95958a", m2: "#747a70", f1: "#5e6a58", f2: "#465244", f3: "#2f3a31", w1: "#c0b18d", w2: "#525f58", sh: "#fae9c2", k1: "#6b7053", k2: "#3b4438", c1: "#ad8461", c2: "#755741", rf: "#4a4f4a", ink: "#fdfaf2" },
  },
  {
    hour: 18.8,
    night: 0.5,
    colours: { s1: "#24282d", s2: "#4b4347", s3: "#d58a63", m1: "#75605f", m2: "#54494d", f1: "#443f42", f2: "#312f32", f3: "#1f2123", w1: "#b8775c", w2: "#3a3a3e", sh: "#ffd0a4", k1: "#474438", k2: "#24251f", c1: "#7f5c46", c2: "#4c372b", rf: "#303133", ink: "#fff8ef" },
  },
  {
    hour: 20.5,
    night: 0.9,
    colours: { s1: "#12171a", s2: "#222b2f", s3: "#53575a", m1: "#434d52", m2: "#2d373b", f1: "#212b2d", f2: "#182123", f3: "#101718", w1: "#454e52", w2: "#1a2225", sh: "#c9cfcf", k1: "#26302b", k2: "#141a18", c1: "#543f33", c2: "#302520", rf: "#1f2628", ink: "#f4f4f1" },
  },
  {
    hour: 24,
    night: 1,
    colours: { s1: "#0c1011", s2: "#172022", s3: "#33464a", m1: "#34454a", m2: "#223034", f1: "#182325", f2: "#111a1c", f3: "#0b1112", w1: "#2f4246", w2: "#121a1c", sh: "#c8d8d8", k1: "#1e2824", k2: "#0f1513", c1: "#473629", c2: "#271e19", rf: "#192022", ink: "#f2f3f0" },
  },
];

const SUNSET = 19.2;

/** A pale sun behind the clouds until the evening, then the moon. */
export function lightAt(time: number): { isSun: boolean; x: number; y: number } {
  const isSun = time < SUNSET;
  const way = clamp(isSun ? (time - 4.8) / 14.4 : (time - SUNSET) / 4.8, 0, 1);
  return isSun ? { isSun, x: 560 + way * 240, y: 320 - Math.sin(Math.PI * way) * 236 } : { isSun, x: 660 + way * 40, y: 300 - Math.sin((Math.PI / 2) * way) * 204 };
}
