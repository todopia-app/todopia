import { seeded } from "../../../../life/domain/misc";

/**
 * The field as a camera at a man's height sees it: every row of lavender is a long round hedge, all of them run to one
 * point, and of a row beside the camera only the side that faces it is seen. The same kind of face of every row is one
 * path: painted from the foot to the crown, no row is drawn over a nearer one.
 */
export const END = { x: 910, y: 262 };
/** The ground lies this far under the horizon where the picture ends; everything below is measured there. */
const EYE = 262;
const STEP = 176;
const HALF = 74;
const HIGH = 66;
/** Half the crown, the part that looks at the sky. */
const CROWN = 26;
/** From bush to bush, as a share of the way to the camera. */
const BUSH = 0.1;
const FARTHEST = 0.03;
const ROUND_FROM = 0.085;
/** The shortest arc worth drawing, in units of the picture. */
const SMALLEST = 7;
const SIDES = { left: -40, right: 1480, below: 540 };

const ROWS = Array.from({ length: 118 }, (_, i) => i - 80 + 0.5);
const near = (value: number) => Math.round(value * 10) / 10;
/** A point `aside` of the middle of a row and `up` from the ground, `depth` from the end (0) to the edge of the picture (1). */
const at = (row: number, aside: number, up: number, depth: number) => ({ x: END.x + (row * STEP + aside) * depth, y: END.y + (EYE - up) * depth });

/** The depths at which a row has a bush, from far to near, as far as it is in the picture. */
function depthsOf(row: number): number[] {
  const depths: number[] = [];
  for (let i = Math.floor((1 / ROUND_FROM - 1) / BUSH); i > -4; i--) {
    const depth = 1 / (1 + (i + ((row * 7.3) % 1)) * BUSH);
    const { x, y } = at(row, 0, HIGH, depth);
    // Bushes too far away to be told apart are drawn as one.
    const last = at(row, 0, HIGH, depths.at(-1) ?? FARTHEST);
    if (Math.hypot(x - last.x, y - last.y) < SMALLEST) continue;
    depths.push(depth);
    if (x < SIDES.left - 80 || x > SIDES.right + 80 || y > SIDES.below) break;
  }
  return depths;
}

/** One long face of a row between two lines on it; the upper line goes over the bushes in arcs. */
function face(row: number, depths: number[], upper: readonly [number, number], lower: readonly [number, number], bulge: number): string {
  const start = at(row, upper[0], upper[1], FARTHEST);
  let d = `M${near(start.x)} ${near(start.y)}`;
  let before = FARTHEST;
  for (const [i, depth] of depths.entries()) {
    const to = at(row, upper[0], upper[1], depth);
    if (i === 0) d += `L${near(to.x)} ${near(to.y)}`;
    else {
      const top = at(row, upper[0], upper[1] + bulge, (depth + before) / 2);
      d += `Q${near(top.x)} ${near(top.y)} ${near(to.x)} ${near(to.y)}`;
    }
    before = depth;
  }
  const foot = at(row, lower[0], lower[1], before);
  const end = at(row, lower[0], lower[1], FARTHEST);
  return `${d}L${near(foot.x)} ${near(foot.y)}L${near(end.x)} ${near(end.y)}Z`;
}

const rows = ROWS.map((row) => ({ row, depths: depthsOf(row) }));
/** Rows left of the camera show their right side. */
const all = (side: 1 | -1, upper: readonly [number, number], lower: readonly [number, number], bulge: number) =>
  rows
    .filter(({ row }) => row * side < 1)
    .map(({ row, depths }) => face(row, depths, [upper[0] * side, upper[1]], [lower[0] * side, lower[1]], bulge))
    .join("");

/**
 * How much of a row's round top is seen. The farther aside a row lies, the closer its neighbours are in the picture: of the
 * last ones only the light on the crown and a line of shade are left.
 */
const topOf = (row: number) => {
  const aside = Math.abs(row) * STEP;
  return Math.min(1, (0.3 * (EYE - HIGH) * STEP) / (aside * 0.14 * HIGH + (EYE - HIGH) * CROWN));
};
/** A band around the top, `share` of it wide: the light on the crown is narrow, the half light around it wider. */
const band = (share: number, bulge: number) =>
  rows
    .map(({ row, depths }) => {
      const reach = topOf(row) * share;
      return face(row, depths, [0, HIGH * 1.02], [(row < 0 ? CROWN : -CROWN) * reach, HIGH * (1.02 - 0.14 * reach)], bulge);
    })
    .join("");

export const FACES = {
  /** The side that looks right: its foot in the shade of the next row, and the bushes above. */
  rightFoot: all(1, [HALF * 0.86, HIGH * 0.5], [HALF, 0], 6),
  right: all(1, [0, HIGH], [HALF * 0.9, HIGH * 0.36], 9),
  leftFoot: all(-1, [HALF * 0.86, HIGH * 0.5], [HALF, 0], 6),
  left: all(-1, [0, HIGH], [HALF * 0.9, HIGH * 0.36], 9),
  shoulder: band(1.5, 13),
  crown: band(0.62, 13)
};

/** The dark between two bushes, on the side that is seen. */
export const SEAMS = rows
  .flatMap(({ row, depths }) =>
    depths
      .filter((depth) => depth > 0.17)
      .map((depth) => {
        const side = row < 0 ? 1 : -1;
        const top = at(row, CROWN * 0.4 * side, HIGH * 0.98, depth);
        const middle = at(row, HALF * 0.8 * side, HIGH * 0.8, depth);
        const foot = at(row, HALF * side, HIGH * 0.12, depth);
        return `M${near(top.x)} ${near(top.y)}Q${near(middle.x)} ${near(middle.y)} ${near(foot.x)} ${near(foot.y)}Q${near(middle.x + 26 * depth * side)} ${near(middle.y - 6 * depth)} ${near(top.x)} ${near(top.y)}Z`;
      })
  )
  .join("");

export interface Spikes {
  d: string;
  width: number;
}
/** The flower spikes that stand out of the bushes, from far to near: those of the crown that catch the light, or those of the side. */
export function spikes(isLit: boolean): Spikes[] {
  const random = seeded(isLit ? 17 : 29);
  return [
    { from: 0.2, to: 0.36, each: 4, width: 1.4 },
    { from: 0.36, to: 0.62, each: 7, width: 2.1 },
    { from: 0.62, to: 1.6, each: 11, width: 3.3 }
  ].map(({ from, to, each, width }) => {
    let d = "";
    for (const { row, depths } of rows)
      for (const depth of depths) {
        if (depth < from || depth >= to) continue;
        // Of the rows in front of the camera both sides are seen.
        const both = !isLit && Math.abs(row) < 2;
        for (let i = 0; i < (both ? each * 2 : each); i++) {
          const here = depth * (1 - random() * BUSH * depth);
          const lean = random() * 2 - 1;
          const side = (row < 0 ? 1 : -1) * (both && i % 2 ? -1 : 1);
          // On the crown they stand against what is behind, on the side against the bush itself.
          const down = isLit ? random() * 0.3 : 0.12 + random() * 0.8;
          const foot = at(row, side * (CROWN * 0.5 + HALF * 0.55 * down) + lean * 12, HIGH * (1.02 - down * 0.62), here);
          if (foot.x < -10 || foot.x > 1450 || foot.y > 500) continue;
          d += `M${near(foot.x)} ${near(foot.y)}l${near((lean * (isLit ? 5 : 1.6) + side * down * 9) * here)} ${near(-(isLit ? 9 + random() * 10 : 6 + random() * 5) * here)}`;
        }
      }
    return { d, width };
  });
}
