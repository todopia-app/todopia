import { seeded } from "../../../../life/domain/misc";
import type { FlowerId } from "../../../../life/domain/types";

/** What grows with lavender. Every plant stands on 0,0 and is about 110 high in flower. */
export type PlantId = "lavender" | "stoechas" | "bunch" | "clary" | "poppy" | "sunflower" | "rosemary";
export const PLANTS: Readonly<Record<FlowerId, PlantId>> = {
  spire: "lavender",
  tulip: "stoechas",
  pansy: "bunch",
  bell: "clary",
  poppy: "poppy",
  daisy: "sunflower",
  cosmos: "rosemary"
};

export type Tint =
  // Of the plant itself.
  | "stem" | "leafDark" | "leaf" | "leafLight"
  // Of its flower, in the habit's colour.
  | "deep" | "petal" | "bright" | "pale"
  // Of its own whatever the habit: straw, the brown of a disc, the dark in a poppy.
  | "straw" | "strawDark" | "brown" | "dark";

export interface Stroke {
  d: string;
  tint: Tint;
  /** A line of this width; a filled shape without it. */
  width?: number;
}
export interface PlantArt {
  /** Always there. */
  green: Stroke[];
  /** Before it flowers, and after. */
  bud: Stroke[];
  bloom: Stroke[];
  /** The middle of the flowers, for the light behind them. */
  middle: number;
}

const near = (value: number) => Math.round(value * 10) / 10;
const RAD = Math.PI / 180;
/** `angle` 0 is up, 90 is right. */
const go = (x: number, y: number, angle: number, length: number) => ({ x: x + Math.sin(angle * RAD) * length, y: y - Math.cos(angle * RAD) * length });
const oval = (x: number, y: number, rx: number, ry: number, angle: number) => {
  const top = go(x, y, angle, ry);
  const [dx, dy] = [near((x - top.x) * 2), near((y - top.y) * 2)];
  const arc = `a${near(rx)} ${near(ry)} ${Math.round(angle)} 0 1`;
  return `M${near(top.x)} ${near(top.y)}${arc} ${dx} ${dy}${arc} ${-dx} ${-dy}Z`;
};
/** A leaf or a petal from its foot to its tip; `belly` is where it is widest. */
const leaf = (x: number, y: number, angle: number, length: number, width: number, belly = 0.45, bend = 0) => {
  const tip = go(x, y, angle + bend, length);
  const middle = go(x, y, angle, length * belly);
  const left = go(middle.x, middle.y, angle - 90, width);
  const right = go(middle.x, middle.y, angle + 90, width);
  return `M${near(x)} ${near(y)}Q${near(left.x)} ${near(left.y)} ${near(tip.x)} ${near(tip.y)}Q${near(right.x)} ${near(right.y)} ${near(x)} ${near(y)}Z`;
};
/** A petal that is round at its end. */
const petal = (x: number, y: number, angle: number, length: number, width: number) => {
  const p = (along: number, aside: number) => {
    const m = go(x, y, angle, length * along);
    const q = go(m.x, m.y, angle + 90, width * aside);
    return `${near(q.x)} ${near(q.y)}`;
  };
  return `M${near(x)} ${near(y)}C${p(0.3, -0.7)} ${p(0.7, -1.15)} ${p(0.94, -0.5)}Q${p(1.06, 0)} ${p(0.94, 0.5)}C${p(0.7, 1.15)} ${p(0.3, 0.7)} ${near(x)} ${near(y)}Z`;
};
/** A stem that leaves the ground at `angle` and rises. */
const stem = (x: number, y: number, to: { x: number; y: number }, bow = 0) => `M${near(x)} ${near(y)}Q${near((x + to.x) / 2 + bow)} ${near((y + to.y) / 2)} ${near(to.x)} ${near(to.y)}`;

/** A spike of true lavender: whorls of small flowers, one of them a little below the others. */
function spike(x: number, y: number, angle: number, length: number, wide: number, seed: number) {
  const random = seeded(seed);
  const parts = { deep: "", petal: "", bright: "", bud: "" };
  const whorls = [-0.24, 0.06, 0.25, 0.43, 0.6, 0.77];
  for (const [i, along] of whorls.entries()) {
    const at = go(x, y, angle, length * along);
    const w = wide * (i === 0 ? 0.72 : 1 - Math.max(0, along - 0.2) * 0.78);
    parts.deep += oval(at.x, at.y, w * 0.62, length * 0.095, angle);
    for (const side of [-1, 1]) {
      const f = go(at.x, at.y, angle + 90 * side, w * 0.56);
      parts[side > 0 || random() > 0.62 ? "petal" : "deep"] += oval(f.x, f.y - 0.6, w * 0.37, length * 0.1, angle + side * 34);
    }
    if (i % 2 || random() > 0.4) {
      const f = go(at.x, at.y, angle + 90, w * (0.1 + random() * 0.5));
      parts.bright += oval(f.x, f.y - 1, w * 0.26, length * 0.065, angle + 20);
    }
    parts.bud += oval(at.x, at.y, w * 0.46, length * 0.09, angle);
  }
  const tip = go(x, y, angle, length * 0.91);
  parts.petal += oval(tip.x, tip.y, wide * 0.18, length * 0.09, angle);
  parts.bud += oval(tip.x, tip.y, wide * 0.18, length * 0.09, angle);
  return parts;
}

function lavender(): PlantArt {
  const random = seeded(3);
  const out = { stems: "", deep: "", petal: "", bright: "", bud: "" };
  const count = 17;
  for (const i of Array.from({ length: count }, (_, k) => k).sort((a, b) => ((a * 7) % 5) - ((b * 7) % 5))) {
    const share = (i / (count - 1)) * 2 - 1;
    const angle = share * 40 + (random() - 0.5) * 5;
    const head = go(share * 9, -14, angle * 0.82, 62 - Math.abs(share) * 13 + random() * 9);
    out.stems += stem(share * 7, -8, head, share * 3);
    const s = spike(head.x, head.y, angle * 0.9, 24, 7.6, i + 11);
    for (const key of ["deep", "petal", "bright", "bud"] as const) out[key] += s[key];
  }
  const leaves = { leafDark: "", leaf: "", leafLight: "" };
  for (let i = 0; i < 46; i++) {
    const share = random() * 2 - 1;
    leaves[i % 5 === 0 ? "leafLight" : i % 2 ? "leaf" : "leafDark"] += leaf(share * 10, -random() * 5, share * 62 + (random() - 0.5) * 22, 20 + random() * 22, 2.3, 0.5, share * 12);
  }
  return {
    green: [{ d: out.stems, tint: "stem", width: 1.5 }, { d: leaves.leafDark, tint: "leafDark" }, { d: leaves.leaf, tint: "leaf" }, { d: leaves.leafLight, tint: "leafLight" }],
    bud: [{ d: out.bud, tint: "leafLight" }],
    bloom: [{ d: out.deep, tint: "deep" }, { d: out.petal, tint: "petal" }, { d: out.bright, tint: "bright" }],
    middle: -80
  };
}

/** French lavender: a dark quilted head with ears on top. */
function stoechas(): PlantArt {
  const random = seeded(8);
  const out = { stems: "", deep: "", dots: "", back: "", ears: "", veins: "", bud: "", budTop: "" };
  for (const [x, height, angle] of [[-19, 60, -17], [18, 64, 16], [-8, 82, -7], [9, 88, 7], [-30, 40, -31], [30, 43, 30]] as const) {
    const foot = go(x * 0.34, -6, 0, 0);
    const head = { x: x * 1.02, y: -height };
    out.stems += stem(foot.x, foot.y, head, x * 0.12);
    const middle = go(head.x, head.y, angle, 8.5);
    const top = go(head.x, head.y, angle, 16);
    out.deep += oval(middle.x, middle.y, 5.8, 9.6, angle);
    out.bud += oval(middle.x, middle.y, 4, 8.4, angle);
    for (let row = 0; row < 4; row++)
      for (const side of [-1, 0, 1]) {
        const m = go(head.x, head.y, angle, 2.6 + row * 3.8);
        const f = go(m.x, m.y, angle + 90, side * 3.3 + (row % 2 ? 0.8 : -0.8));
        out.dots += oval(f.x, f.y, 1.15, 1.5, angle);
      }
    for (const [turn, length, wide] of [[-34, 15, 4.6], [32, 16, 4.8]] as const) out.back += petal(top.x, top.y, angle + turn, length, wide);
    for (const [turn, length, wide] of [[-9, 18, 4.8], [13, 16.5, 4.4]] as const) {
      out.ears += petal(top.x, top.y + 1, angle + turn, length + random() * 2, wide);
      const tip = go(top.x, top.y, angle + turn, length * 0.8);
      out.veins += `M${near(top.x)} ${near(top.y)}L${near(tip.x)} ${near(tip.y)}`;
    }
    out.budTop += leaf(top.x, top.y + 2, angle - 8, 7, 2) + leaf(top.x, top.y + 2, angle + 10, 6.5, 2);
  }
  const leaves = { leafDark: "", leaf: "", leafLight: "" };
  for (let i = 0; i < 38; i++) {
    const share = random() * 2 - 1;
    const up = random() * 30;
    leaves[i % 5 === 0 ? "leafLight" : i % 2 ? "leaf" : "leafDark"] += leaf(share * (6 + up * 0.34), -up, share * 64 + (random() - 0.5) * 30, 15 + random() * 15, 2.2, 0.5, share * 10);
  }
  return {
    green: [{ d: out.stems, tint: "stem", width: 1.8 }, { d: leaves.leafDark, tint: "leafDark" }, { d: leaves.leaf, tint: "leaf" }, { d: leaves.leafLight, tint: "leafLight" }],
    bud: [{ d: out.bud, tint: "leaf" }, { d: out.budTop, tint: "leafLight" }],
    bloom: [{ d: out.back, tint: "petal" }, { d: out.deep, tint: "deep" }, { d: out.dots, tint: "petal" }, { d: out.ears, tint: "bright" }, { d: out.veins, tint: "petal", width: 0.8 }],
    middle: -78
  };
}

/** A bunch in a zinc pot; the pot itself is drawn by `Bloom`. */
function bunch(): PlantArt {
  const random = seeded(21);
  const out = { stems: "", deep: "", petal: "", bright: "", bud: "" };
  const count = 15;
  for (const i of [0, 14, 2, 12, 4, 10, 6, 8, 1, 13, 3, 11, 5, 9, 7]) {
    const share = (i / (count - 1)) * 2 - 1;
    const head = { x: share * 25, y: -76 - (1 - share * share) * 14 - random() * 7 };
    out.stems += `M${near(share * 11)} -26Q${near(share * 3.500)} -46 ${near(share * 6)} -54T${near(head.x)} ${near(head.y)}`;
    const s = spike(head.x, head.y, share * 25, 22, 7.4, i + 40);
    for (const key of ["deep", "petal", "bright", "bud"] as const) out[key] += s[key];
  }
  return {
    green: [{ d: out.stems, tint: "stem", width: 1.6 }],
    bud: [{ d: out.bud, tint: "leafLight" }],
    bloom: [{ d: out.deep, tint: "deep" }, { d: out.petal, tint: "petal" }, { d: out.bright, tint: "bright" }],
    middle: -86
  };
}

/** Clary sage: a candelabrum of whorls, each with two papery bracts and sickle-shaped flowers, over big felted leaves. */
function clary(): PlantArt {
  const out = { stems: "", bracts: "", hoods: "", lips: "", light: "", bud: "" };
  const branch = (x: number, y: number, angle: number, length: number, whorls: number, size: number) => {
    const top = go(x, y, angle, length);
    out.stems += stem(x, y, top);
    for (let i = 0; i < whorls; i++) {
      const along = 0.3 + (0.7 * i) / (whorls - 1);
      const at = go(x, y, angle, length * along);
      const s = size * (1.12 - along * 0.62);
      for (const side of [-1, 1]) {
        out.bracts += leaf(at.x, at.y + s * 0.3, angle + side * 72, s * 1.15, s * 0.62, 0.36, side * -10);
        // The upper lip curves over like a sickle, the lower one is short and pale.
        const [a, b] = [side * s * 0.5, side * s * 1.3];
        out.hoods += `M${near(at.x)} ${near(at.y)}C${near(at.x + a)} ${near(at.y - s * 1.1)} ${near(at.x + b)} ${near(at.y - s * 1.05)} ${near(at.x + b * 1.06)} ${near(at.y - s * 0.12)}C${near(at.x + b * 0.86)} ${near(at.y - s * 0.62)} ${near(at.x + a)} ${near(at.y - s * 0.4)} ${near(at.x)} ${near(at.y)}Z`;
        out.lips += oval(at.x + side * s * 0.62, at.y - s * 0.14, s * 0.36, s * 0.22, side * 26);
        out.bud += leaf(at.x, at.y + 1, angle + side * 48, s * 0.8, s * 0.3);
      }
      out.light += leaf(at.x, at.y + s * 0.26, angle + 60, s * 0.86, s * 0.26, 0.4, -8);
    }
    out.bud += leaf(top.x, top.y + 2, angle, 7, 2.4);
    out.bracts += leaf(top.x, top.y + 2, angle, 7, 2.6);
  };
  branch(0, -6, 1, 100, 8, 12);
  branch(0, -30, -27, 48, 5, 9);
  branch(0, -26, 27, 52, 5, 9);
  return {
    green: [
      { d: out.stems, tint: "stem", width: 2.3 },
      { d: leaf(-1, -5, -62, 37, 15, 0.42, -14) + leaf(1, -5, 66, 36, 15, 0.42, 14), tint: "leafDark" },
      { d: leaf(0, -2, -36, 34, 14, 0.42, -10) + leaf(0, -2, 34, 33, 14, 0.42, 12), tint: "leaf" },
      { d: "M0 -3Q-12 -14 -22 -28M0 -3Q11 -14 20 -28M-8 -12l-9 1M-13 -18l-9 -1M8 -12l9 1M12 -18l9 -1M-9 -13l1 -8M9 -13l0 -8", tint: "leafLight", width: 1.1 }
    ],
    bud: [{ d: out.bud, tint: "leafLight" }],
    bloom: [{ d: out.bracts, tint: "pale" }, { d: out.light, tint: "bright" }, { d: out.hoods, tint: "petal" }, { d: out.lips, tint: "deep" }],
    middle: -72
  };
}

/** Field poppies between ears of wheat; a bud hangs its head. */
function poppy(): PlantArt {
  const wheat = { stalks: "", grains: "", light: "", awns: "" };
  for (const [x, height, angle] of [[-24, 84, -13], [22, 90, 11], [5, 98, 3]] as const) {
    const head = { x, y: -height };
    wheat.stalks += stem(x * 0.4, 0, head, x * 0.1);
    for (let i = 0; i < 6; i++)
      for (const side of [-1, 1]) {
        const at = go(head.x, head.y, angle, i * 3.7);
        const g = go(at.x, at.y, angle + 90 * side, 2.1);
        wheat[side > 0 ? "light" : "grains"] += leaf(g.x, g.y + 2, angle + side * 20, 7.6, 2.8);
        const tip = go(g.x, g.y, angle + side * (17 - i * 1.6), 17);
        wheat.awns += `M${near(g.x)} ${near(g.y - 3)}L${near(tip.x)} ${near(tip.y)}`;
      }
  }
  const flower = (x: number, y: number, r: number, turn: number) => {
    const p = (dx: number, dy: number) => {
      const c = Math.cos(turn * RAD);
      const s = Math.sin(turn * RAD);
      return `${near(x + (dx * c - dy * s) * r)} ${near(y + (dx * s + dy * c) * r)}`;
    };
    return {
      back: `M${p(0, 0.3)}C${p(-1.2, 0.1)} ${p(-1.2, -0.95)} ${p(-0.5, -1)}Q${p(-0.2, -0.88)} ${p(0, -1.04)}Q${p(0.3, -0.86)} ${p(0.6, -0.98)}C${p(1.25, -0.9)} ${p(1.15, 0.1)} ${p(0, 0.3)}Z`,
      left: `M${p(0.05, 0.62)}C${p(-0.9, 0.75)} ${p(-1.5, 0.05)} ${p(-1.22, -0.5)}Q${p(-0.95, -0.42)} ${p(-0.8, -0.56)}C${p(-0.42, -0.5)} ${p(0.1, -0.1)} ${p(0.05, 0.62)}Z`,
      right: `M${p(-0.05, 0.62)}C${p(0.95, 0.75)} ${p(1.5, 0)} ${p(1.2, -0.52)}Q${p(0.98, -0.42)} ${p(0.78, -0.55)}C${p(0.36, -0.42)} ${p(-0.1, -0.05)} ${p(-0.05, 0.62)}Z`,
      folds: `M${p(-0.95, -0.36)}Q${p(-0.6, 0.1)} ${p(-0.1, 0.42)}M${p(-1.14, -0.1)}Q${p(-0.7, 0.34)} ${p(-0.16, 0.52)}M${p(0.94, -0.36)}Q${p(0.6, 0.1)} ${p(0.16, 0.42)}M${p(1.14, -0.08)}Q${p(0.7, 0.36)} ${p(0.18, 0.52)}`,
      heart: oval(x, y - r * 0.08, r * 0.34, r * 0.22, turn)
    };
  };
  const [a, b] = [flower(-7, -70, 17, -7), flower(17, -50, 13.5, 11)];
  return {
    green: [
      { d: `${stem(-1, 0, { x: -7, y: -60 }, -3)}${stem(2, 0, { x: 17, y: -42 }, 6)}M-2 0C-18 -26 -24 -40 -25 -50C-25.500 -57 -19 -58 -18.500 -52`, tint: "stem", width: 1.7 },
      { d: [-70, -48, -24, 26, 50, 72].map((angle, i) => leaf(0, 0, angle, 24 + (i % 3) * 5, 2.8, 0.4, angle > 0 ? 14 : -14)).join("") + leaf(-9, -9, -80, 11, 2) + leaf(-12, -15, -20, 11, 2) + leaf(9, -9, 84, 11, 2) + leaf(12, -15, 22, 11, 2), tint: "leaf" },
      { d: oval(-18, -47, 3.6, 5.6, 8), tint: "leafDark" },
      { d: oval(-17.2, -48, 1.4, 3.8, 8), tint: "leafLight" }
    ],
    bud: [
      { d: `${wheat.stalks}${wheat.awns}`, tint: "leaf", width: 0.9 },
      { d: wheat.grains, tint: "leaf" },
      { d: wheat.light, tint: "leafLight" },
      { d: oval(-7, -64, 4.6, 7.4, -7) + oval(17, -46, 4, 6.4, 11), tint: "leafDark" },
      { d: "M-7 -71Q-5.500 -64 -6 -57.500M17.800 -52Q18.500 -46 17 -40.500", tint: "petal", width: 1.4 }
    ],
    bloom: [
      { d: `${wheat.stalks}${wheat.awns}`, tint: "straw", width: 0.9 },
      { d: wheat.grains, tint: "strawDark" },
      { d: wheat.light, tint: "straw" },
      { d: a.back + b.back, tint: "deep" },
      { d: a.heart + b.heart, tint: "dark" },
      { d: a.left + b.left, tint: "petal" },
      { d: a.right + b.right, tint: "bright" },
      { d: a.folds + b.folds, tint: "deep", width: 0.7 }
    ],
    middle: -66
  };
}

function sunflower(): PlantArt {
  const [x, y] = [2, -84];
  const ring = (count: number, from: number, length: number, wide: number, turn: number) =>
    Array.from({ length: count }, (_, i) => {
      const angle = (i * 360) / count + turn + ((i * 5) % 3) * 2;
      const foot = go(x, y, angle, from);
      return leaf(foot.x, foot.y, angle, length + ((i * 7) % 4) * 0.8, wide, 0.4, ((i * 3) % 5) - 2);
    }).join("");
  const seeds = Array.from({ length: 64 }, (_, i) => {
    const at = go(x, y, i * 137.5, 1.45 * Math.sqrt(i));
    return oval(at.x, at.y, 0.75, 0.75, 0);
  }).join("");
  return {
    green: [
      { d: "M0 0C-3 -30 -1 -52 2 -76", tint: "stem", width: 3.6 },
      { d: "M-1 -26C-12 -42 -32 -42 -38 -30C-35 -18 -16 -14 -1 -26ZM0 -45C10 -60 28 -60 34 -50C30 -38 14 -34 0 -45Z", tint: "leafDark" },
      { d: "M-1 -26C-14 -24 -28 -24 -38 -30C-35 -18 -16 -14 -1 -26ZM0 -45C12 -45 24 -45 34 -50C30 -38 14 -34 0 -45ZM0 -12C10 -26 26 -24 31 -15C26 -4 10 -2 0 -12Z", tint: "leaf" },
      { d: "M-1 -26C-14 -27 -26 -27 -36 -30M0 -45C12 -48 22 -48 32 -50M0 -12C10 -15 20 -16 29 -15M-14 -27l-6 -7M-22 -27l-6 -6M12 -47.500l6 -6M12 -15l6 -5", tint: "leafLight", width: 0.9 }
    ],
    bud: [
      { d: oval(x, y + 1, 10.5, 11, 0), tint: "leafDark" },
      { d: [-52, -28, -8, 12, 32, 54].map((angle) => leaf(x + angle * 0.09, y + 11, angle * 0.62, 25, 5, 0.42)).join(""), tint: "leaf" },
      { d: leaf(x, y + 11, 0, 24, 3.6, 0.42), tint: "leafLight" },
      { d: leaf(x - 1, y - 6, -9, 9, 2) + leaf(x + 1, y - 6, 9, 9, 2), tint: "petal" }
    ],
    bloom: [
      { d: ring(17, 8, 19, 5.4, 11), tint: "deep" },
      { d: ring(17, 8, 17.5, 5.2, 0), tint: "petal" },
      { d: ring(8, 9, 13, 2.2, 38), tint: "bright" },
      { d: oval(x, y, 12.2, 12.2, 0), tint: "brown" },
      { d: oval(x, y, 6.4, 6.4, 0), tint: "dark" },
      { d: seeds, tint: "strawDark" }
    ],
    middle: -84
  };
}

/** Rosemary: upright twigs full of needles, small flowers in the axils. */
function rosemary(): PlantArt {
  const random = seeded(33);
  const out = { twigs: "", leafDark: "", leaf: "", leafLight: "", petal: "", bright: "", deep: "", bud: "" };
  for (const [x, height, lean] of [[-25, 58, -10], [24, 62, 9], [-13, 82, -5], [13, 88, 5], [0, 100, 1]] as const) {
    const top = { x: x + lean * 0.4, y: -height };
    out.twigs += stem(x * 0.2, 0, top, x * 0.34);
    const steps = Math.round(height / 4.4);
    for (let i = 2; i <= steps; i++) {
      const t = i / steps;
      // On the same curve as the twig.
      const [bx, c] = [x * 0.2, (x * 0.2 + top.x) / 2 + x * 0.34];
      const px = (1 - t) ** 2 * bx + 2 * t * (1 - t) * c + t * t * top.x;
      const py = -height * t;
      for (const side of [-1, 1]) {
        const angle = lean + side * (54 - t * 26 + random() * 12);
        out[random() < 0.22 ? "leafLight" : side > 0 ? "leaf" : "leafDark"] += leaf(px, py, angle, 12 - t * 3.4, 1.9, 0.5);
      }
      if (t > 0.34 && t < 0.97 && i % 2) {
        const side = i % 4 === 1 ? 1 : -1;
        const f = go(px, py, lean + side * 62, 4.6);
        // Two lips: a small hood above, three lobes below.
        out.petal += oval(f.x, f.y - 2.3, 1.7, 2.5, side * 16) + oval(f.x - 2.3, f.y + 1.3, 1.6, 2.3, 58) + oval(f.x + 2.3, f.y + 1.3, 1.6, 2.3, -58);
        out.bright += oval(f.x, f.y + 2.2, 2.2, 2, 0);
        out.deep += oval(f.x, f.y, 0.9, 1, 0);
        out.bud += oval(f.x, f.y, 1.3, 1.9, side * 40);
      }
    }
  }
  return {
    green: [{ d: out.twigs, tint: "strawDark", width: 1.9 }, { d: out.leafDark, tint: "leafDark" }, { d: out.leaf, tint: "leaf" }, { d: out.leafLight, tint: "leafLight" }],
    bud: [{ d: out.bud, tint: "leafLight" }],
    bloom: [{ d: out.petal, tint: "petal" }, { d: out.bright, tint: "bright" }, { d: out.deep, tint: "deep" }],
    middle: -66
  };
}

export const ART: Readonly<Record<PlantId, PlantArt>> = { lavender: lavender(), stoechas: stoechas(), bunch: bunch(), clary: clary(), poppy: poppy(), sunflower: sunflower(), rosemary: rosemary() };
