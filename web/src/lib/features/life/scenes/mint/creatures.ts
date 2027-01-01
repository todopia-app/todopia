import { seeded } from "../../../../life/domain/misc";
import { forked } from "./reef";

/** The parts of the living things on the sand that are too many to write down. */

const near = (value: number) => Math.round(value * 10) / 10;

/** A sea fan: veins that spread from its foot and fork, a fine net between them, and the outline they fill. */
export const SEA_FAN = (() => {
  const random = seeded(6);
  const veins = 13;
  const foot = -12;
  const turn = (i: number) => (i / (veins - 1) - 0.5) * 2.7;
  /** As far as an egg-shaped edge, not quite even. */
  const reach = (i: number) => (0.97 + 0.05 * Math.sin(i * 1.9 + 0.6)) / Math.hypot(Math.sin(turn(i)) / 35, Math.cos(turn(i)) / (Math.cos(turn(i)) > 0 ? 68 : 30));
  /** The point of vein `i` at `t` of its length; veins leave the foot together and part on the way. */
  const at = (i: number, t: number): readonly [number, number] => {
    const way = turn(i) * (0.62 + t * 0.38);
    return [near(Math.sin(way) * reach(i) * t), near(foot - Math.cos(way) * reach(i) * t)];
  };
  const [stem, thick, fine] = ["M0 -2Q-1 -8 0 -14", "", ""].map((d) => ({ d }));
  for (let i = 0; i < veins; i++) {
    const [a, b, c, d] = [at(i, 0.04), at(i, 0.35), at(i, 0.68), at(i, 1)];
    (i % 3 === 0 ? thick! : fine!).d += `M${a[0]} ${a[1]}L${b[0]} ${b[1]}L${c[0]} ${c[1]}L${d[0]} ${d[1]}`;
  }
  let net = "";
  for (let i = 0; i < veins - 1; i++) {
    for (let t = 0.34 + random() * 0.08; t < 0.95; t += 0.12 + random() * 0.05) {
      const [one, other] = [at(i, t), at(i + 1, Math.min(0.98, t + (random() - 0.4) * 0.12))];
      net += `M${one[0]} ${one[1]}L${other[0]} ${other[1]}`;
    }
  }
  const edge = Array.from({ length: veins }, (_, i) => at(i, 1.05));
  const outline = `M0 ${foot}L${edge[0]![0]} ${edge[0]![1]}${edge.slice(1).map(([x, y], i) => { const [px, py] = edge[i]!; return `Q${near((px + x) / 2 * 1.08)} ${near(((py + y) / 2 - foot) * 1.08 + foot)} ${x} ${y}`; }).join("")}Z`;
  return { stem: stem!.d, thick: thick!.d, fine: fine!.d, net, outline };
})();
export const BRANCHES = forked({ long: 25, width: 8.6, part: 0.4, levels: 4, seed: 5, shrink: 0.8 });

interface Arm {
  d: string;
  tip: readonly [x: number, y: number];
}
/** The arms of an anemone from its mouth at 0,0, bent by the water. */
function arms(count: number, long: number, seed: number, spread: number): Arm[] {
  const random = seeded(seed);
  return Array.from({ length: count }, (_, i) => {
    const way = ((i + 0.5) / count - 0.5) * spread;
    const reach = long * (0.84 + random() * 0.3) * (1 - Math.abs(way) * 0.1);
    const foot = Math.sin(way) * 14;
    const bend = way + (random() - 0.5) * 0.7;
    const tip = [near(foot + Math.sin(way) * reach), near(-Math.cos(way) * reach)] as const;
    return { d: `M${near(foot)} 2C${near(foot + Math.sin(way) * reach * 0.3)} ${near(-reach * 0.4)} ${near(foot + Math.sin(bend) * reach * 0.8)} ${near(-Math.cos(bend) * reach * 0.62)} ${tip[0]} ${tip[1]}`, tip };
  });
}
const dots = (tips: readonly (readonly [number, number])[], r: number) => tips.map(([x, y]) => `M${near(x - r)} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`).join("");
const bunch = (all: Arm[], r: number) => ({ arms: all.map(({ d }) => d).join(""), tips: dots(all.map(({ tip }) => tip), r) });
export const ANEMONE = { behind: bunch(arms(11, 36, 4, 2.2), 3.3), before: bunch(arms(8, 25, 9, 2.9), 3.5) };

/** Polyps that come out at the ends of a coral: small stars. */
export const POLYPS = BRANCHES.tips.map(([x, y], i) => ({
  x,
  y,
  d: Array.from({ length: 5 }, (_, k) => {
    const turn = (k / 5) * Math.PI * 2 + i;
    return `M${x} ${y}l${near(Math.cos(turn) * 4.6)} ${near(Math.sin(turn) * 4.6)}`;
  }).join("")
}));

/** The crown of a tube worm: narrow plumes in two rows over 0,0, and the pale bands across them. */
export const PLUMES = (() => {
  const row = (count: number, long: number, wide: number, spread: number) =>
    Array.from({ length: count }, (_, i) => {
      const way = (i / (count - 1) - 0.5) * spread;
      const reach = long * (1 - Math.abs(way) * 0.1);
      const at = (along: number, across: number) => `${near(Math.sin(way) * along + Math.cos(way) * across)} ${near(-Math.cos(way) * along + Math.sin(way) * across)}`;
      return { plume: `M0 0C${at(reach * 0.45, -wide)} ${at(reach * 0.85, -wide)} ${at(reach, 0)}C${at(reach * 0.85, wide)} ${at(reach * 0.45, wide)} 0 0Z`, band: `M${at(reach * 0.62, -wide * 0.55)}L${at(reach * 0.66, 0)}L${at(reach * 0.62, wide * 0.55)}` };
    });
  const [behind, before] = [row(10, 29, 3.9, 2.8), row(7, 20, 3.6, 2.4)];
  const all = (parts: typeof behind, key: "plume" | "band") => parts.map((one) => one[key]).join("");
  return { behind: all(behind, "plume"), before: all(before, "plume"), bands: all(behind, "band") + all(before, "band") };
})();

/** The folded lip of a giant clam from the left to the right: `bow` is how far its middle is under its ends, which are at `y`. */
export function lip(y: number, high: number, half: number, bow: number): string {
  const folds = 6;
  const step = (half * 2) / folds;
  const on = (x: number) => y + bow * Math.cos((x / half) * (Math.PI / 2));
  return Array.from({ length: folds }, (_, i) => {
    const [x, side] = [-half + i * step, i % 2 ? 1 : -1];
    return `C${near(x + step * 0.34)} ${near(on(x) + side * high)} ${near(x + step * 0.66)} ${near(on(x + step) + side * high)} ${near(x + step)} ${near(on(x + step))}`;
  }).join("");
}
