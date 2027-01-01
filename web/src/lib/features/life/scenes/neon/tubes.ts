import type { FlowerId } from '../../../../life/domain/types';

// The glass tubes the neon flowers are bent from. Every shape is a line drawing around 0,0, about 26 in every direction.

const near = (value: number) => Math.round(value * 10) / 10;

/** `count` rounded petals in a ring, each a closed loop of tube from `inner` to `outer`, `wide` to either side. */
function ring(count: number, inner: number, outer: number, wide: number, turn = 0): string {
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 + turn - Math.PI / 2;
    const at = (along: number, aside: number) =>
      `${near(Math.cos(angle) * along - Math.sin(angle) * aside)} ${near(Math.sin(angle) * along + Math.cos(angle) * aside)}`;
    return `M${at(inner, 0)}C${at(inner + 4, wide)} ${at(outer, wide)} ${at(outer, 0)}C${at(outer, -wide)} ${at(inner + 4, -wide)} ${at(inner, 0)}Z`;
  }).join('');
}

export interface TubeShape {
  /** The petals, in the habit's colour. */
  petals: string;
  /** A second tube inside them, in a warm white. */
  heart: string;
  /** Where the stem goes on beyond `TUBE_STEM`, around the middle of the flower. */
  neck?: string;
}

/** Its own neck, or the short straight one under a flower that looks at the reader. */
export const neckOf = ({ neck }: TubeShape): string => neck ?? 'M0 22V28';

export const TUBE_FLOWERS: Record<FlowerId, TubeShape> = {
  daisy: { petals: ring(8, 8, 27, 6.5), heart: 'M5 0A5 5 0 1 1 -5 0A5 5 0 1 1 5 0Z' },
  tulip: { petals: 'M-17 -9C-22 10 -11 20 0 20C11 20 22 10 17 -9C12 -6 8 -10 6 -18C4 -12 2 -8 0 -8C-2 -8 -4 -12 -6 -18C-8 -10 -12 -6 -17 -9Z', heart: 'M-7 4C-6 11 -3 13 0 13C3 13 6 11 7 4', neck: 'M0 20V22' },
  cosmos: { petals: ring(5, 6, 26, 13), heart: 'M3.6 0A3.6 3.6 0 1 1 -3.6 0A3.6 3.6 0 1 1 3.6 0Z' },
  pansy: { petals: 'M0 2C-9 -2 -20 -4 -18 -15C-16 -26 -3 -24 0 -12C3 -24 16 -26 18 -15C20 -4 9 -2 0 2ZM0 2C-13 -1 -26 6 -20 15C-15 22 -4 18 0 2ZM0 2C13 -1 26 6 20 15C15 22 4 18 0 2Z', heart: 'M0 2V11M-3 3L-7 9M3 3L7 9', neck: 'M0 14V26' },
  bell: { petals: 'M-22 6C-22 -6 -10 -6 -10 6L-7 13H-25ZM10 6C10 -6 22 -6 22 6L25 13H7ZM-6 -14C-6 -27 6 -27 6 -14L9 -7H-9Z', heart: 'M-16 14V17M16 14V17M0 -6V-3', neck: 'M0 22C0 8 -3 -2 0 -2C-8 -10 -16 -12 -16 -4M0 -2C8 -10 16 -12 16 -4' },
  poppy: { petals: ring(4, 4, 25, 15, Math.PI / 4), heart: 'M6 0A6 6 0 1 1 -6 0A6 6 0 1 1 6 0ZM0 -2V2M-2 0H2' },
  spire: { petals: ring(5, 2, 12, 5) + 'M-9 14C-16 12 -17 22 -9 22C-3 22 -3 15 -9 14ZM9 14C16 12 17 22 9 22C3 22 3 15 9 14ZM-6 -18C-12 -20 -13 -11 -7 -11C-2 -11 -2 -17 -6 -18ZM6 -18C12 -20 13 -11 7 -11C2 -11 2 -17 6 -18ZM0 -30C-5 -27 -5 -21 0 -20C5 -21 5 -27 0 -30Z', heart: 'M0 -1V1', neck: 'M0 14V22' }
};

/** The bud every one of them is until its habit is done. */
export const TUBE_BUD = 'M0 10C-11 6 -9 -8 0 -19C9 -8 11 6 0 10ZM0 10V-4';
/** From the foot at 0,0 up to the flower. */
export const TUBE_STEM = 'M0 0C4 -26 -4 -52 0 -70';
export const TUBE_LEAVES = 'M1 -22C-8 -40 -22 -41 -28 -36C-23 -25 -11 -18 1 -22M1 -30C9 -46 22 -47 28 -42C24 -31 12 -25 1 -30';

/** A habit's quiet colour as the gas in a tube: its hue at full strength. */
export function gas(hex: string): string {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const most = Math.max(red, green, blue);
  const range = most - Math.min(red, green, blue);
  if (!range) return 'hsl(190 100% 78%)';
  const sixth = most === red ? (green - blue) / range : most === green ? (blue - red) / range + 2 : (red - green) / range + 4;
  const hue = Math.round((sixth * 60 + 360) % 360);
  // Blue and violet look darker than the rest at the same lightness.
  return `hsl(${hue} 100% ${hue > 200 && hue < 300 ? 70 : 60}%)`;
}
