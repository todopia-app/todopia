import { seeded } from "../../../../life/domain/misc";

/** A row of long bolsters with round ends, as lines to be drawn `thick`: the clouds and the mist of a printed card. */
export function bolsters(seed: number, y: number, thick: number, widest: number): string {
  const random = seeded(seed);
  let path = "";
  for (let x = -220; x < 1620; ) {
    const wide = widest * (0.45 + random() * 0.55);
    path += `M${Math.round(x)} ${Math.round(y + (random() - 0.5) * thick * 0.8)}h${Math.round(wide)}`;
    x += wide * (0.7 + random() * 0.3);
  }
  return path;
}
