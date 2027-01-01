/** A mountain range from its corners, and the snow on every summit. */
type Point = readonly [x: number, y: number];

const n = (value: number) => Math.round(value * 10) / 10;
const along = ([ax, ay]: Point, [bx, by]: Point, down: number): Point => {
  const share = Math.min(0.86, down / Math.max(1, by - ay));
  return [n(ax + (bx - ax) * share), n(ay + (by - ay) * share)];
};

export interface Range {
  rock: string;
  snow: string;
  /** The far side of the snow, away from the light. */
  dim: string;
}

export function range(corners: readonly Point[], floor: number, depth: number): Range {
  const rock = `M${corners[0]![0]} ${floor}L${corners.map((corner) => corner.join(" ")).join("L")}V${floor}Z`;
  let snow = "";
  let dim = "";
  corners.forEach((peak, i) => {
    const left = corners[i - 1];
    const right = corners[i + 1];
    if (!left || !right || left[1] <= peak[1] || right[1] <= peak[1]) return;
    const reach = depth * (0.8 + ((i * 37) % 10) / 22);
    const a = along(peak, left, reach);
    const b = along(peak, right, reach * 0.92);
    const width = b[0] - a[0];
    const low = Math.max(a[1], b[1]);
    // The lower edge runs down in tongues between the rocks.
    const fold = [n(peak[0] + width * 0.05), n(low - reach * 0.12)] as const;
    snow += `M${peak.join(" ")}L${a.join(" ")}L${n(a[0] + width * 0.1)} ${n(low - reach * 0.16)}L${n(a[0] + width * 0.2)} ${n(low + reach * 0.24)}L${n(a[0] + width * 0.33)} ${n(low - reach * 0.24)}L${n(a[0] + width * 0.43)} ${n(low + reach * 0.1)}L${fold.join(" ")}Z`;
    dim += `M${peak.join(" ")}L${fold.join(" ")}L${n(b[0] - width * 0.3)} ${n(low + reach * 0.2)}L${n(b[0] - width * 0.2)} ${n(low - reach * 0.2)}L${n(b[0] - width * 0.08)} ${n(low + reach * 0.06)}L${b.join(" ")}Z`;
  });
  return { rock, snow, dim };
}
