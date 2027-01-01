import { mix } from "../../art/colour";

/** The paints of the north: iron red, rust, ochre, moss, sea green, two slate blues, heather and faded rose. */
const PAINTS = ["#a8382c", "#bd6532", "#d09a38", "#6c7d47", "#4a7768", "#4a82a3", "#465d8c", "#776594", "#bd6d72", "#8f6a48"];

function hueOf(hex: string): readonly [hue: number, saturation: number] {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  if (high === low) return [0, 0];
  const turn = high === r ? ((g - b) / (high - low) + 6) % 6 : high === g ? (b - r) / (high - low) + 2 : (r - g) / (high - low) + 4;
  return [turn * 60, (high - low) / high];
}
/** The nearest paint, with enough of the habit's own colour in it to know it again. */
export function paintOf(color: string): string {
  const [hue, saturation] = hueOf(color);
  const far = (paint: string) => {
    const [other, strength] = hueOf(paint);
    const turn = Math.abs(hue - other) % 360;
    return Math.min(turn, 360 - turn) + Math.abs(saturation - strength) * 34;
  };
  return mix(PAINTS.reduce((best, paint) => (far(paint) < far(best) ? paint : best)), color, 0.3);
}
