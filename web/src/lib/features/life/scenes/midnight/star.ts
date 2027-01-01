import { seeded } from "../../../../life/domain/misc";

const round = (value: number) => Math.round(value * 10) / 10;

/** A cut star around 0,0: every ray has a light and a dark half, as a gem has. */
export function gemStar(rays: number, outer: number, inner: number, turn = 0): { light: string; dark: string } {
  const at = (step: number, radius: number) => {
    const angle = turn - Math.PI / 2 + (step * Math.PI) / rays;
    return `${round(Math.cos(angle) * radius)} ${round(Math.sin(angle) * radius)}`;
  };
  let light = "";
  let dark = "";
  for (let ray = 0; ray < rays; ray++) {
    light += `M0 0L${at(ray * 2 - 1, inner)}L${at(ray * 2, outer)}Z`;
    dark += `M0 0L${at(ray * 2, outer)}L${at(ray * 2 + 1, inner)}Z`;
  }
  return { light, dark };
}

/** Many stars in one path of dots; the stroke's width is their size. */
export function starDust(seed: number, count: number, place: (random: () => number) => { x: number; y: number }): string {
  const random = seeded(seed);
  return Array.from({ length: count }, () => {
    const { x, y } = place(random);
    return `M${round(x)} ${round(y)}h0`;
  }).join("");
}

/** The top of a bank of cloud: heaps of round heads that rise and sink along the way, closed at the bottom. */
export function cloudBank(seed: number, y: number, size: number, bottom: number): string {
  const random = seeded(seed);
  const phase = random() * 6;
  const heap = (x: number) => y - Math.sin(x / (size * 2.3) + phase) * size * 0.24;
  let d = `M-90 ${bottom}V${round(heap(-90))}`;
  for (let x = -90; x < 1530; ) {
    const width = size * (0.36 + random() * 0.72);
    d += `a${round(width * 0.53)} ${round(width * (0.4 + random() * 0.12))} 0 0 1 ${round(width)} ${round(heap(x + width) - heap(x))}`;
    x += width;
  }
  return `${d}V${bottom}Z`;
}
