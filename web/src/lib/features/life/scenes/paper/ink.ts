import { seeded } from '../../../../life/domain/misc';

/** A pen that is held by a hand: lines bend a little, run past corners, and are the same every time. */
type Point = readonly [x: number, y: number];

const near = (value: number) => Math.round(value * 10) / 10;

export interface Pen {
  /** Straight sides, each a stroke of its own. */
  sides(points: readonly Point[], closed?: boolean): string;
  /** The same shape for the brush: closed, and never quite where the pen went. */
  wash(points: readonly Point[]): string;
  /** Short strokes for a shaded side. */
  hatch(x: number, y: number, width: number, height: number, gap?: number): string;
  /** From 0 to 1. */
  luck(): number;
}

export function pen(seed: number, shake = 1): Pen {
  const luck = seeded(seed);
  const off = (by: number) => (luck() - 0.5) * 2 * by * shake;
  return {
    luck,
    sides(points, closed = true) {
      const last = closed ? points.length : points.length - 1;
      return Array.from({ length: last }, (_, i) => {
        const [ax, ay] = points[i]!;
        const [bx, by] = points[(i + 1) % points.length]!;
        const long = Math.hypot(bx - ax, by - ay) || 1;
        const past = 1.6 / long;
        const start = [ax - (bx - ax) * past + off(0.5), ay - (by - ay) * past + off(0.5)];
        const end = [bx + (bx - ax) * past + off(0.5), by + (by - ay) * past + off(0.5)];
        const middle = [(ax + bx) / 2 + off(Math.min(2.2, long / 26)), (ay + by) / 2 + off(Math.min(2.2, long / 26))];
        return `M${near(start[0]!)} ${near(start[1]!)}Q${near(middle[0]!)} ${near(middle[1]!)} ${near(end[0]!)} ${near(end[1]!)}`;
      }).join('');
    },
    wash: (points) => `M${points.map(([x, y]) => `${near(x + 1.2 + off(1.8))} ${near(y + 1 + off(1.6))}`).join('L')}Z`,
    hatch(x, y, width, height, gap = 4) {
      const strokes = Math.floor(height / gap);
      return Array.from({ length: strokes }, (_, i) => `M${near(x + off(1))} ${near(y + i * gap + width * 0.5)}l${near(width * (0.7 + luck() * 0.3))} ${near(-width * 0.5)}`).join('');
    }
  };
}

/** The torn edge of handmade paper around a sheet. */
export function deckle(left: number, top: number, right: number, bottom: number, seed: number): string {
  const luck = seeded(seed);
  const STEP = 13;
  const along = (length: number) => Array.from({ length: Math.floor(length / STEP) }, (_, i) => i * STEP);
  const torn = () => (luck() - 0.5) * 4.6 + (luck() > 0.88 ? 2.6 : 0);
  const points = [
    ...along(right - left).map((x) => [left + x, top + torn()]),
    ...along(bottom - top).map((y) => [right - torn(), top + y]),
    ...along(right - left).map((x) => [right - x, bottom - torn()]),
    ...along(bottom - top).map((y) => [left + torn(), bottom - y])
  ];
  const middle = (i: number) => {
    const [ax, ay] = points[i % points.length]!;
    const [bx, by] = points[(i + 1) % points.length]!;
    return `${near((ax! + bx!) / 2)} ${near((ay! + by!) / 2)}`;
  };
  return `M${middle(0)}${points.map((_, i) => `Q${near(points[(i + 1) % points.length]![0]!)} ${near(points[(i + 1) % points.length]![1]!)} ${middle(i + 1)}`).join('')}Z`;
}

/** A path written for a petal that points up from 0,0, turned by `degrees`. Only pairs of coordinates: M, C, Q, L and Z. */
export function turned(path: string, degrees: number, dx = 0, dy = 0): string {
  const angle = (degrees * Math.PI) / 180;
  return path.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x: string, y: string) => `${near(+x * Math.cos(angle) - +y * Math.sin(angle) + dx)} ${near(+x * Math.sin(angle) + +y * Math.cos(angle) + dy)}`);
}
