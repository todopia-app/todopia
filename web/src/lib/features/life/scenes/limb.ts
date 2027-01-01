/** x, y and how wide the limb is there. */
export type Joint = readonly [x: number, y: number, width: number];
type Point = readonly [x: number, y: number];

const round = (value: number) => Math.round(value * 10) / 10;

/** A smooth line through all the points (Catmull-Rom), without its first `M`. */
const through = (points: readonly Point[]): string =>
  points
    .slice(1)
    .map((to, i) => {
      const from = points[i]!;
      const before = points[i - 1] ?? from;
      const after = points[i + 2] ?? to;
      const control = [from[0] + (to[0] - before[0]) / 6, from[1] + (to[1] - before[1]) / 6, to[0] - (after[0] - from[0]) / 6, to[1] - (after[1] - from[1]) / 6, to[0], to[1]];
      return `C${control.map(round).join(" ")}`;
    })
    .join("");

/** The outline of something that grows and tapers: a trunk, a root, a twig, a tail. */
export function limb(...joints: Joint[]): string {
  const side = (sign: 1 | -1): Point[] =>
    joints.map(([x, y, width], i) => {
      const [fromX, fromY] = joints[Math.max(0, i - 1)]!;
      const [toX, toY] = joints[Math.min(joints.length - 1, i + 1)]!;
      const length = Math.hypot(toX - fromX, toY - fromY) || 1;
      return [x - (sign * (toY - fromY) * width) / 2 / length, y + (sign * (toX - fromX) * width) / 2 / length];
    });
  const there = side(1);
  const back = side(-1).reverse();
  return `M${there[0]!.map(round).join(" ")}${through(there)}L${back[0]!.map(round).join(" ")}${through(back)}Z`;
}
