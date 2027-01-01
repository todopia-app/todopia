export const WHITE = '#ffffff';
/** Not black: shade that stays soft. */
export const SHADE = '#1c2433';

const channels = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** The colour `share` of the way from one `#rrggbb` to another. */
export function mix(from: string, to: string, share: number): string {
  const target = channels(to);
  return '#' + channels(from).map((value, i) => Math.round(value + (target[i]! - value) * share).toString(16).padStart(2, '0')).join('');
}

/** Whether dark letters read better on it than light ones. */
export function isLight(hex: string): boolean {
  const [red = 0, green = 0, blue = 0] = channels(hex);
  return red * 0.3 + green * 0.59 + blue * 0.11 > 150;
}
