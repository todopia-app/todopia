import { seeded } from "../../../../life/domain/misc";

const near = (value: number) => Math.round(value * 10) / 10;

/** The scalloped outline of a cloud of blossom around x, y. */
export function puff(x: number, y: number, width: number, height: number, seed: number): string {
  const random = seeded(seed);
  const bumps = Math.max(7, Math.round((width + height) / 13));
  const points = Array.from({ length: bumps }, (_, i) => {
    const turn = ((i + random() * 0.42) / bumps) * Math.PI * 2;
    const reach = 0.86 + random() * 0.2;
    return { x: x + (Math.cos(turn) * width * reach) / 2, y: y + (Math.sin(turn) * height * reach) / 2 };
  });
  const arcs = points.map((from, i) => {
    const to = points[(i + 1) % bumps]!;
    const radius = near(Math.hypot(to.x - from.x, to.y - from.y) * 0.56);
    return `A${radius} ${radius} 0 0 1 ${near(to.x)} ${near(to.y)}`;
  });
  return `M${near(points[0]!.x)} ${near(points[0]!.y)}${arcs.join("")}Z`;
}

const THICK = 26;
/** Clouds as old Japanese prints have them: bars with round ends, each [x, y, width], in one path under a cover that ends at `cover`. */
export function bars(cover: number, ...all: readonly (readonly [x: number, y: number, width: number])[]): string {
  const end = (by: 1 | -1) => `a${THICK / 2} ${THICK / 2} 0 0 1 0 ${by * THICK}`;
  return `${cover ? `M-120 -90H1560V${cover}H-120Z` : ""}${all.map(([x, y, width]) => `M${x} ${y}h${width}${end(1)}h${-width}${end(-1)}Z`).join("")}`;
}

/** A cherry flower of five notched petals, as a piece of a path. */
export function cherry(x: number, y: number, size: number, turn = 0): string {
  return Array.from({ length: 5 }, (_, i) => {
    const at = (reach: number, aside: number) => {
      const angle = turn + (i / 5) * Math.PI * 2 + aside;
      return `${near(x + Math.sin(angle) * size * reach)} ${near(y - Math.cos(angle) * size * reach)}`;
    };
    return `M${near(x)} ${near(y)}Q${at(0.95, -0.72)} ${at(1, -0.2)}L${at(0.84, 0)}L${at(1, 0.2)}Q${at(0.95, 0.72)} ${near(x)} ${near(y)}Z`;
  }).join("");
}

/** `count` cherry flowers strewn over an ellipse, in one path. */
export function strewn(count: number, x: number, y: number, width: number, height: number, size: number, seed: number): string {
  const random = seeded(seed);
  return Array.from({ length: count }, () => {
    const turn = random() * Math.PI * 2;
    const reach = Math.sqrt(random()) / 2;
    return cherry(x + Math.cos(turn) * width * reach, y + Math.sin(turn) * height * reach, size * (0.75 + random() * 0.5), random() * 1.2);
  }).join("");
}
