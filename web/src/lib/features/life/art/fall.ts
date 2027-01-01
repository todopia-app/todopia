import { seeded } from '../../../life/domain/misc';

/** One tile of drops or flakes; it repeats without a seam, because what leaves it below comes in again above. */
export interface Tile {
  image: string;
  width: number;
  height: number;
}

const one = (value: number): string => value.toFixed(1);
const picture = (width: number, height: number, inside: string): Tile => ({
  image: `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'>${inside}</svg>`)}")`,
  width,
  height
});

/** `far`: smaller and fainter. */
export function rainTile(seed: number, count: number, far: boolean, colour: string): Tile {
  const random = seeded(seed);
  const [width, height] = [420, 560];
  const long = far ? 13 : 22;
  const lines = Array.from({ length: count }, () => {
    const [x, y, length, strength] = [4 + random() * (width - 8), random() * height, long * (0.7 + random() * 0.6), (far ? 0.22 : 0.34) + random() * 0.2];
    const line = (from: number) => `<path d='M${one(x)} ${one(from)}v${one(length)}' stroke-opacity='${strength.toFixed(2)}'/>`;
    return line(y) + (y + length > height ? line(y - height) : '');
  });
  return picture(width, height, `<g stroke='${colour}' stroke-width='${far ? 1.1 : 1.6}' stroke-linecap='round'>${lines.join('')}</g>`);
}

/** `size`: the largest radius. */
export function snowTile(seed: number, count: number, size: number, colour: string): Tile {
  const random = seeded(seed);
  const [width, height] = [460, 520];
  const flakes = Array.from({ length: count }, () => {
    const r = size * (0.5 + random() * 0.5);
    // Inside the tile with a whole radius, so none is cut by its edge.
    return `<circle cx='${one(r + random() * (width - 2 * r))}' cy='${one(r + random() * (height - 2 * r))}' r='${one(r)}' fill-opacity='${(0.55 + random() * 0.4).toFixed(2)}'/>`;
  });
  return picture(width, height, `<g fill='${colour}'>${flakes.join('')}</g>`);
}
