import { seeded } from "../../../../life/domain/misc";

const round = (value: number) => Math.round(value * 10) / 10;

/** A pine that stands on `x`, `y`: boughs that hang a little, wider towards the ground. */
export function pine(x: number, y: number, height: number): string {
  const tiers = height > 70 ? 6 : 4;
  const right: string[] = [];
  const left: string[] = [];
  for (let tier = 1; tier <= tiers; tier++) {
    const reach = (tier / tiers) ** 0.85 * height * 0.24;
    const down = y - height + (tier / tiers) * height * 0.92;
    right.push(`Q${round(x + reach * 0.42)} ${round(down - height * 0.05)} ${round(x + reach)} ${round(down)}L${round(x + reach * 0.42)} ${round(down - height * 0.015)}`);
    left.unshift(`L${round(x - reach * 0.42)} ${round(down - height * 0.015)}L${round(x - reach)} ${round(down)}Q${round(x - reach * 0.42)} ${round(down - height * 0.05)} ${round(x - (reach - height * 0.24 / tiers) * 0.4)} ${round(down - (height * 0.92) / tiers)}`);
  }
  const trunk = height * 0.022;
  return `M${x} ${round(y - height)}${right.join("")}L${round(x + trunk)} ${round(y - height * 0.09)}V${y}H${round(x - trunk)}V${round(y - height * 0.09)}${left.join("")}Z`;
}

/** A flat cloud, wide and low, its middle at `x`, `y`. */
export function bank(x: number, y: number, wide: number, high: number): string {
  const [w, h] = [(by: number) => round(by * wide), (by: number) => round(by * high)];
  return `M${round(x - 150 * wide)} ${y}q${w(30)} ${h(-20)} ${w(70)} ${h(-14)}q${w(30)} ${h(-22)} ${w(72)} ${h(-10)}q${w(38)} ${h(-16)} ${w(74)} ${h(8)}q${w(44)} ${h(-6)} ${w(84)} ${h(16)}q${w(-80)} ${h(10)} ${w(-150)} ${h(6)}t${w(-150)} ${h(-6)}Z`;
}

/** A row of pines in one path, on ground that `ground` gives for an x. */
export function forest(seed: number, from: number, to: number, step: number, height: number, ground: (x: number) => number): string {
  const random = seeded(seed);
  let d = "";
  for (let x = from; x < to; x += step * (0.55 + random() * 0.9)) d += pine(round(x), round(ground(x)), round(height * (0.6 + random() * 0.6)));
  return d;
}
