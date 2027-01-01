import { seeded } from "../../../../life/domain/misc";

/** Water and what it does with light. */

const near = (value: number) => Math.round(value * 10) / 10;

/** Waves seen from below: long drops of light, big overhead and thin far away, which is lower in the picture. */
export function waves(count: number, seed: number): string {
  const random = seeded(seed);
  let d = "";
  for (let i = 0; i < count; i++) {
    const deep = random() ** 0.8;
    const [x, y] = [random() * 1500 - 30, 1 + deep * 62];
    const [wide, thick] = [(1 - deep * 0.72) * (26 + random() * 50), (1 - deep * 0.8) * (3 + random() * 4)];
    const lean = (random() - 0.5) * thick;
    d += `M${near(x - wide)} ${near(y)}C${near(x - wide * 0.4)} ${near(y - thick)} ${near(x + wide * 0.3)} ${near(y - thick * 0.6 + lean)} ${near(x + wide)} ${near(y + lean)}C${near(x + wide * 0.4)} ${near(y + thick * 0.8 + lean)} ${near(x - wide * 0.3)} ${near(y + thick * 0.5)} ${near(x - wide)} ${near(y)}Z`;
  }
  return d;
}

/**
 * The net of light that waves throw on the sand between two heights: everything but its round meshes, so that the light is
 * thin along them and gathers where three meet. Fill it with `fill-rule="evenodd"`.
 */
export function net(top: number, bottom: number, seed: number, cell = 58): string {
  const random = seeded(seed);
  const rows = 10;
  const columns = 40;
  // The middles of the meshes on a flat floor, every other row shifted by half a mesh.
  const middles = Array.from({ length: rows + 2 }, (_, row) => Array.from({ length: columns + 2 }, (_, i) => [i - columns / 2 + (row % 2) / 2 + (random() - 0.5) * 0.62, row + (random() - 0.5) * 0.62] as const));
  const seen = ([u, v]: readonly [number, number]) => {
    const deep = (v - 0.5) / rows;
    return [720 + u * cell * (0.46 + deep * 1.2), top + (bottom - top) * deep * (0.35 + deep * 0.65)] as const;
  };
  let d = `M-40 ${top - 6}H1480V${bottom + 6}H-40Z`;
  for (let row = 1; row <= rows; row++) {
    for (let i = 1; i <= columns; i++) {
      const at = (down: number, right: number) => middles[row + down]![i + right]!;
      const side = row % 2;
      const own = at(0, 0);
      const around = [at(-1, side - 1), at(-1, side), at(0, 1), at(1, side), at(1, side - 1), at(0, -1)];
      const corners = around.map((one, k) => {
        const other = around[(k + 1) % 6]!;
        const corner = [(own[0] + one[0] + other[0]) / 3, (own[1] + one[1] + other[1]) / 3] as const;
        return seen([own[0] + (corner[0] - own[0]) * 1.08, own[1] + (corner[1] - own[1]) * 1.02]);
      });
      const half = (k: number) => {
        const [one, other] = [corners[k % 6]!, corners[(k + 1) % 6]!];
        return `${near((one[0] + other[0]) / 2)} ${near((one[1] + other[1]) / 2)}`;
      };
      if (corners.every(([x]) => x < -40 || x > 1480)) continue;
      d += `M${half(0)}${corners.map((_, k) => `Q${near(corners[(k + 1) % 6]![0])} ${near(corners[(k + 1) % 6]![1])} ${half(k + 1)}`).join("")}Z`;
    }
  }
  return d;
}

/** Ripples in the sand, close together far away. */
export const RIPPLES = (() => {
  const random = seeded(12);
  return Array.from({ length: 34 }, () => {
    const deep = random();
    const [x, y, wide] = [random() * 1440, 418 + deep ** 1.3 * 88, 30 + deep * 80];
    return `M${near(x - wide)} ${near(y)}q${near(wide * 0.5)} ${near(-2 - deep * 4)} ${near(wide)} 0t${near(wide)} 0q${near(-wide * 0.5)} ${near(4 + deep * 3)} ${near(-wide)} ${near(1.4)}t${near(-wide)} ${near(-1.4)}Z`;
  }).join("");
})();

/** Where drops of rain prick the surface: big overhead, small far away, and never in step. */
export const PRICKS = (() => {
  const random = seeded(31);
  return Array.from({ length: 26 }, (_, i) => {
    const deep = random();
    return { x: near(((i * 0.382 + 0.1) % 1) * 1440), y: near(6 + deep * 50), size: near(1.5 - deep * 0.9), late: near(-random() * 1.9) };
  });
})();

/** Shafts of light that fan out from the sun: how far they lean at the bottom, how wide they are, how bright. */
export const SHAFTS = [
  { lean: -560, wide: 90, bright: 0.34, seconds: 13 },
  { lean: -330, wide: 130, bright: 0.5, seconds: 17 },
  { lean: -150, wide: 64, bright: 0.62, seconds: 11 },
  { lean: 20, wide: 120, bright: 0.56, seconds: 19 },
  { lean: 190, wide: 70, bright: 0.6, seconds: 14.5 },
  { lean: 400, wide: 150, bright: 0.38, seconds: 23 },
].map(({ lean, wide, ...rest }) => ({ ...rest, d: `M${-10 + lean * 0.05} -20H${12 + lean * 0.05}L${lean + wide} 470H${lean - wide * 0.4}Z` }));

export const SCHOOL = (() => {
  const random = seeded(23);
  return Array.from({ length: 24 }, (_, i) => {
    const turn = i * 2.4;
    const reach = Math.sqrt(i / 24);
    return { x: near(Math.cos(turn) * reach * 92 + random() * 8), y: near(Math.sin(turn) * reach * 34 + random() * 6), scale: near(0.62 + random() * 0.4), late: near(random() * 0.35) };
  }).map((fish) => ({ ...fish, late: near(fish.late + (fish.x + 92) / 260) }));
})();
