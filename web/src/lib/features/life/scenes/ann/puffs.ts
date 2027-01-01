import { seeded } from '../../../../life/domain/misc';

const near = (value: number) => Math.round(value * 10) / 10;

/** A bank of cloud across the whole picture: round heaps along `level(x)`, closed at the bottom. */
export function bank(level: (x: number) => number, seed: number, smallest: number, biggest: number): string {
  const luck = seeded(seed);
  let x = -30;
  let path = `M-30 540V${near(level(-30))}`;
  while (x < 1470) {
    const width = (smallest + luck() * (biggest - smallest)) * 2;
    const next = x + width;
    path += `A${near(width * 0.56)} ${near(width * (0.44 + luck() * 0.14))} 0 0 1 ${near(next)} ${near(level(next))}`;
    x = next;
  }
  return `${path}V540Z`;
}

/** Curls and commas a felt pen leaves on clouds. */
export function curls(level: (x: number) => number, seed: number, count: number, down: number): string {
  const luck = seeded(seed);
  return Array.from({ length: count }, (_, i) => {
    const x = near(((i + 0.2 + luck() * 0.6) * 1440) / count);
    const y = near(level(x) + 12 + luck() * down);
    const size = near(7 + luck() * 8);
    return `M${x} ${y}q${near(size * 0.8)} ${near(-size)} ${near(size * 1.9)} 0`;
  }).join('');
}

/** A star with four thin rays. */
export const sparkle = (size: number): string => `M0 ${-size}Q${near(size * 0.14)} ${near(-size * 0.14)} ${size} 0Q${near(size * 0.14)} ${near(size * 0.14)} 0 ${size}Q${near(-size * 0.14)} ${near(size * 0.14)} ${-size} 0Q${near(-size * 0.14)} ${near(-size * 0.14)} 0 ${-size}Z`;

/** A plump star with five points; draw it with a round, thick line of the same colour. */
export const star = (radius: number): string =>
  `M${Array.from({ length: 10 }, (_, i) => {
    const reach = i % 2 ? radius * 0.56 : radius;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    return `${near(Math.cos(angle) * reach)} ${near(Math.sin(angle) * reach)}`;
  }).join('L')}Z`;

export const HEART = 'M0 17C-25 1 -23 -20 -10 -20C-4 -20 -1 -16 0 -11C1 -16 4 -20 10 -20C23 -20 25 1 0 17Z';

/** The same colour as candy: brighter and clearer, still told apart from its neighbours. */
export function candy(hex: string): string {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const most = Math.max(red, green, blue);
  const least = Math.min(red, green, blue);
  const spread = most - least;
  if (spread < 0.04) return hex;
  const hue = 60 * (most === red ? (((green - blue) / spread) % 6) + 6 : most === green ? (blue - red) / spread + 2 : (red - green) / spread + 4);
  const lightness = Math.min(0.74, Math.max(0.67, (most + least) / 2 + 0.06));
  /** Bright greens would glow like a marker. */
  const depth = hue % 360 > 75 && hue % 360 < 175 ? 0.44 : 0.74;
  const reach = depth * Math.min(lightness, 1 - lightness);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    return Math.round((lightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}
