import { seeded } from "../../../../life/domain/misc";

/** The sky behind it: many faint stars, few bright ones, and more of them along the Milky Way. */

const round = (value: number) => Math.round(value * 10) / 10;

/** The band runs through the middle of the picture, from low on the left to the top on the right. */
export const BAND = { x: 742, y: 214, turn: -47 } as const;
const turn = (BAND.turn * Math.PI) / 180;
export const alongBand = (along: number, aside: number): [x: number, y: number] => [BAND.x + along * Math.cos(turn) - aside * Math.sin(turn), BAND.y + along * Math.sin(turn) + aside * Math.cos(turn)];

export interface StarGroup {
  path: string;
  width: number;
  colour: string;
  opacity: number;
}
/** By brightness; the colours are those of real stars, from blue-white to orange, as weak as the eye sees them. */
const COLOURS = ["#cfdcff", "#ffffff", "#fff1dc", "#ffd9b4"];
const SHARES = [0.3, 0.68, 0.9, 1];

export const STARS: readonly StarGroup[] = (() => {
  const random = seeded(2027);
  const bell = () => random() + random() + random() - 1.5;
  const steps = [
    { width: 0.8, opacity: 0.34 },
    { width: 1, opacity: 0.6 },
    { width: 1.35, opacity: 0.8 },
    { width: 1.9, opacity: 0.95 },
    { width: 2.7, opacity: 1 },
  ];
  const groups = steps.flatMap((step) => COLOURS.map((colour) => ({ ...step, colour, path: "" })));
  for (let i = 0; i < 2100; i++) {
    const inBand = i % 5 < 3;
    const [x, y] = inBand ? alongBand((random() - 0.5) * 900, bell() * 104) : [random() * 1440, random() * 470];
    if (x < 0 || x > 1440 || y < 0 || y > 480) continue;
    // Each step brighter is three times rarer, as in the sky.
    const step = Math.min(steps.length - 1, Math.floor(-Math.log(random()) / (inBand ? 1.5 : 1.12)));
    // The greeting stands on the darkest part.
    if (x < 700 && y < 235 && step > 1) continue;
    const pick = random();
    groups[step * COLOURS.length + SHARES.findIndex((share) => pick <= share)]!.path += `M${round(x)} ${round(y)}h0`;
  }
  return groups.filter(({ path }) => path);
})();

export interface Haze {
  x: number;
  y: number;
  rx: number;
  ry: number;
  turn: number;
  kind: "glow" | "warm" | "rose" | "dust";
  opacity: number;
}
/** Soft light and, over it, the dark lanes of dust that split it. */
export const HAZE: readonly Haze[] = (() => {
  const random = seeded(18);
  const bell = () => random() + random() + random() - 1.5;
  const puffs: Haze[] = [];
  const puff = (along: number, aside: number, rx: number, ry: number, lean: number, kind: Haze["kind"], opacity: number) => {
    const [x, y] = alongBand(along, aside);
    puffs.push({ x: round(x), y: round(y), rx: round(rx), ry: round(ry), turn: Math.round(BAND.turn + lean), kind, opacity: Math.round(opacity * 100) / 100 });
  };
  for (let i = 0; i < 7; i++) puff(-330 + i * 110, bell() * 20, 190, 92 + random() * 40, bell() * 10, "glow", 0.13);
  for (let i = 0; i < 16; i++) puff((random() - 0.5) * 640, bell() * 52, 40 + random() * 80, 18 + random() * 30, bell() * 26, i % 3 ? "warm" : "glow", 0.16 + random() * 0.16);
  for (let i = 0; i < 4; i++) puff((random() - 0.5) * 420, bell() * 40, 14 + random() * 16, 9 + random() * 8, bell() * 40, "rose", 0.24);
  let lane = -6;
  for (let i = 0; i < 26; i++) {
    lane += bell() * 13;
    lane *= 0.86;
    const isSpur = i % 4 === 3;
    puff(-330 + i * 26, lane + (isSpur ? 24 + random() * 22 : 0), isSpur ? 44 + random() * 26 : 30 + random() * 34, isSpur ? 7 + random() * 6 : 9 + random() * 13, isSpur ? 16 + random() * 16 : bell() * 20, "dust", 0.55 + random() * 0.35);
  }
  return puffs;
})();
