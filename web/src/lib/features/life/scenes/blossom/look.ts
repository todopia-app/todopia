import { lookAt, type HourLook, type MixedLook } from "../../art/day.svelte";
import { twilight } from "../twilight";

type Part =
  // The sky from the top to the horizon, and its bands of mist.
  | "s1" | "s2" | "s3" | "mist"
  // Mount Fuji, its snow, the hills before it.
  | "fuji" | "snow" | "hill"
  // Cherry blossom in the light, as it is, and in its own shade; the pines between.
  | "c1" | "c2" | "c3" | "pine"
  // The moss, from the far bank to the one in front.
  | "g1" | "g2" | "g3"
  // The pond, far and near.
  | "w1" | "w2";

const PLUM = "#38142b";
const PAPER = "#fff3ee";

/** The garden at a few moments of the day; `gardenAt` mixes the rest. */
const LOOKS: readonly HourLook<Part>[] = [
  {
    hour: 5,
    night: 0.35,
    colours: { s1: "#a59cd6", s2: "#f0b3c6", s3: "#ffdcc6", mist: "#ffe6e2", fuji: "#a592c6", snow: "#ffe9e6", hill: "#bb9fc6", c1: "#fbd3dd", c2: "#eeabc1", c3: "#cd86a5", pine: "#5b7a74", g1: "#9db396", g2: "#809c83", g3: "#5f7f6b", w1: "#fbd0cc", w2: "#a993c4", ink: PLUM },
  },
  {
    hour: 8,
    night: 0,
    colours: { s1: "#a6d4ef", s2: "#d9ecf4", s3: "#ffeaea", mist: "#ffffff", fuji: "#a4bade", snow: "#ffffff", hill: "#bccde2", c1: "#ffe6ec", c2: "#fbc4d4", c3: "#ea9db6", pine: "#6b9c83", g1: "#bcd9a6", g2: "#9cc58f", g3: "#74a97a", w1: "#e6f5f0", w2: "#92cfd2", ink: PLUM },
  },
  {
    hour: 12.5,
    night: 0,
    colours: { s1: "#8fcdf0", s2: "#cde8f5", s3: "#fdf0f1", mist: "#ffffff", fuji: "#94b0dc", snow: "#ffffff", hill: "#b2c8e2", c1: "#ffe3ea", c2: "#fbbccf", c3: "#e992ae", pine: "#5f9a7e", g1: "#bbdc9f", g2: "#98c888", g3: "#6bab75", w1: "#e2f6f3", w2: "#7fcbd3", ink: PLUM },
  },
  {
    hour: 16.8,
    night: 0.04,
    colours: { s1: "#b7bbe2", s2: "#fcd3c2", s3: "#ffe3b8", mist: "#fff3e2", fuji: "#b69fc6", snow: "#fff1de", hill: "#d0b3c4", c1: "#ffe2da", c2: "#fab8bb", c3: "#e08e9f", pine: "#7d9370", g1: "#cbcc92", g2: "#abb67f", g3: "#83986b", w1: "#ffe8c8", w2: "#b9b0cb", ink: PLUM },
  },
  {
    hour: 18.6,
    night: 0.5,
    colours: { s1: "#4d3a80", s2: "#b4588c", s3: "#ffb189", mist: "#e58ba0", fuji: "#7b5a96", snow: "#ffd0be", hill: "#96608f", c1: "#f7b3bf", c2: "#dc86a2", c3: "#a65c86", pine: "#4f5578", g1: "#96788f", g2: "#75638a", g3: "#54507a", w1: "#ffbd97", w2: "#8f5f98", ink: PAPER },
  },
  {
    hour: 20.5,
    night: 0.88,
    colours: { s1: "#241d54", s2: "#553880", s3: "#b8628f", mist: "#7d5593", fuji: "#4d3f80", snow: "#9a83bd", hill: "#573f7c", c1: "#d992b4", c2: "#ae6896", c3: "#7a467a", pine: "#2f3d56", g1: "#4b4f6b", g2: "#3d455f", g3: "#303a52", w1: "#a8638f", w2: "#40356f", ink: PAPER },
  },
  {
    hour: 24,
    night: 1,
    colours: { s1: "#130f38", s2: "#2b2461", s3: "#5d4487", mist: "#453a78", fuji: "#383473", snow: "#7a75b8", hill: "#352f68", c1: "#b981ad", c2: "#8f5b90", c3: "#633f75", pine: "#212e49", g1: "#363f60", g2: "#2c3654", g3: "#232d48", w1: "#665394", w2: "#2a2759", ink: PAPER },
  },
];

/** `dusk`: from 0 to 1, how far clouds may darken this sky behind the words. */
export function gardenAt(time: number): MixedLook<Part> & { dusk: number } {
  const { hour, isLight, dusk } = twilight(time, 17.64, 18.3);
  const { night, colours } = lookAt(LOOKS, hour);
  return { night, dusk, colours: { ...colours, ink: isLight ? PAPER : PLUM } };
}

const SUNSET = 19.3;

/** The sun comes up beside Fuji and goes down behind the pagoda; then the moon stands over the mountain. */
export function lightAt(hour: number): { isDay: boolean; x: number; y: number } {
  const isDay = hour < SUNSET;
  const way = isDay ? (hour - 4.4) / (SUNSET - 4.4) : (hour - SUNSET) / (24 - SUNSET);
  return isDay
    ? { isDay, x: 690 + way * 400, y: 330 - Math.sin(Math.PI * way) * 254 }
    : { isDay, x: 1010 - way * 60, y: 330 - Math.sin((Math.PI / 2) * way) * 236 };
}
