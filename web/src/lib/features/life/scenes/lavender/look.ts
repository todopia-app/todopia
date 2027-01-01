import { clamp } from "../../../../life/domain/misc";
import { lookAt, type HourLook, type MixedLook } from "../../art/day.svelte";
import { twilight } from "../twilight";

type Part =
  // The sky from the top to the horizon, and its two clouds.
  | "s1" | "s2" | "s3" | "cloud"
  // The hills from far to near, and the mist that lies before them and over the end of the field.
  | "m1" | "m2" | "m3" | "mist"
  // The rows: their crowns, the side that looks right, the side that looks left, their feet, the earth between them.
  | "crown" | "right" | "left" | "foot" | "earth"
  // The verge in front, light and shade; the stone of the farmhouse, light and shade; its tree.
  | "g1" | "g2" | "stone" | "wall" | "tree";

const VIOLET = "#2a1a4c";
const CREAM = "#fff5e8";

/** The field at a few moments of the day; `fieldAt` mixes the rest. In the morning the light comes from the left, after noon from the right. */
const LOOKS: readonly HourLook<Part>[] = [
  {
    hour: 5,
    night: 0.3,
    colours: { s1: "#8f97d2", s2: "#d3b0d8", s3: "#ffd6bb", cloud: "#ffdcd6", m1: "#b9add8", m2: "#978fc4", m3: "#7773ad", mist: "#f3cdc9", crown: "#c39ad6", right: "#6a53a8", left: "#a878c0", foot: "#46377f", earth: "#564872", g1: "#7d8574", g2: "#48545a", stone: "#e3bcae", wall: "#9a86a8", tree: "#4c5570", ink: VIOLET },
  },
  {
    hour: 7.4,
    night: 0,
    colours: { s1: "#93b2ea", s2: "#d6daf6", s3: "#ffeacb", cloud: "#fff6ea", m1: "#bcc6ea", m2: "#9ba4d8", m3: "#7f86c0", mist: "#ffe9d2", crown: "#dcb0ee", right: "#7b5fc0", left: "#c58fdc", foot: "#54409a", earth: "#86725f", g1: "#a5ab74", g2: "#63764f", stone: "#ffe4c2", wall: "#b9a6b4", tree: "#5f7a58", ink: VIOLET },
  },
  {
    hour: 12.5,
    night: 0,
    colours: { s1: "#7fa9ea", s2: "#bcd3f8", s3: "#f1f0f2", cloud: "#ffffff", m1: "#b2c5ec", m2: "#8ca2d8", m3: "#7389bd", mist: "#e9e8f6", crown: "#c79ff2", right: "#8d66d2", left: "#7e5ac8", foot: "#533b9c", earth: "#a08d62", g1: "#93a462", g2: "#4d6238", stone: "#f6e3c4", wall: "#c9b3a2", tree: "#557a45", ink: VIOLET },
  },
  {
    hour: 16.8,
    night: 0.02,
    colours: { s1: "#a2b0e3", s2: "#ecc9cc", s3: "#ffdc9f", cloud: "#fff0d6", m1: "#c9b6dc", m2: "#a48fc6", m3: "#7f6cac", mist: "#ffcdb8", crown: "#edb0dc", right: "#b57ad2", left: "#5a45aa", foot: "#432f86", earth: "#80604f", g1: "#a3914f", g2: "#4b4a33", stone: "#ffdba0", wall: "#a88494", tree: "#66683f", ink: VIOLET },
  },
  {
    hour: 18.6,
    night: 0.42,
    colours: { s1: "#3f3f8e", s2: "#864a90", s3: "#ff9f6e", cloud: "#f58e8c", m1: "#93659f", m2: "#694a8c", m3: "#4b3873", mist: "#f08a7c", crown: "#d684bc", right: "#a75ca8", left: "#4a3690", foot: "#33266a", earth: "#4a3552", g1: "#625869", g2: "#2f2a42", stone: "#f3a484", wall: "#6d4f7e", tree: "#3a3350", ink: CREAM },
  },
  {
    hour: 20.4,
    night: 0.86,
    colours: { s1: "#171a50", s2: "#3f3a86", s3: "#9a6aa6", cloud: "#6a5a9c", m1: "#574b8c", m2: "#3d3670", m3: "#2c2858", mist: "#7a5f9e", crown: "#7d62b4", right: "#5b4592", left: "#3f327a", foot: "#271f55", earth: "#2a2348", g1: "#3f4658", g2: "#20273a", stone: "#8f7aa6", wall: "#4b4274", tree: "#1f2140", ink: CREAM },
  },
  {
    hour: 24,
    night: 1,
    colours: { s1: "#0a0d33", s2: "#1c2260", s3: "#454a92", cloud: "#383c78", m1: "#343c78", m2: "#252b5e", m3: "#1a1f48", mist: "#4a4e92", crown: "#6a5cae", right: "#443a86", left: "#352d70", foot: "#1c184a", earth: "#1c1a3c", g1: "#2e3850", g2: "#151b30", stone: "#746fa4", wall: "#383568", tree: "#14183a", ink: CREAM },
  },
];

/** `dusk`: 0 while the words are dark, 1 once they are light (`twilight.ts`). */
export function fieldAt(time: number): MixedLook<Part> & { dusk: number } {
  const { hour, isLight, dusk } = twilight(time, 17.5, 18.4);
  const { night, colours } = lookAt(LOOKS, hour);
  return { night, dusk, colours: { ...colours, ink: isLight ? CREAM : VIOLET } };
}

const SUNRISE = 5;
const SUNSET = 19.3;

/** The sun comes up left of the farmhouse, stands above the picture at noon and goes down on the right; the moon follows. */
export function lightAt(hour: number): { isDay: boolean; x: number; y: number } {
  const isDay = hour < SUNSET;
  const way = isDay ? (hour - SUNRISE) / (SUNSET - SUNRISE) : (hour - SUNSET) / (24 - SUNSET);
  return isDay ? { isDay, x: 716 + way * 510, y: 252 - Math.sin(Math.PI * way) ** 1.7 * 340 } : { isDay, x: 1196 + way * 70, y: 262 - Math.sin((Math.PI / 2) * way) * 176 };
}
/** 0 to 1: how low the light comes in; at noon there is no gold in it. */
export const goldAt = (hour: number): number => clamp(1 - Math.abs(hour - (hour < 12 ? 6 : 17.6)) / 3.2, 0, 1);
/** 0 to 1: the balloon is up in the first hours only. */
export const balloonAt = (hour: number): number => clamp(Math.min((hour - 5.4) / 0.6, (9.6 - hour) / 0.8), 0, 1);
