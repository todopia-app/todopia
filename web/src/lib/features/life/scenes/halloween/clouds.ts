import { seeded } from "../../../../life/domain/misc";

/** A dark lid whose lower edge the wind pulls into long flat shreds, sharp at both ends. */
export function shreds(seed: number, y: number, deep: number): string {
  const random = seeded(seed);
  const one = (value: number) => Math.round(value);
  let path = `M-240 -90H1680V${y}H-240Z`;
  for (let x = -420; x < 1560; x += 60 + random() * 70) {
    const wide = 240 + random() * 420;
    // The long ones hang close to the lid; only short ones get far down.
    const down = y + random() * deep * (1.2 - wide / 760);
    const thick = 15 + random() * 17;
    path += `M${one(x)} ${one(down)}q${one(wide * 0.38)} ${one(-thick)} ${one(wide)} ${one((random() - 0.5) * 12)}q${one(-wide * 0.5)} ${one(thick)} ${one(-wide)} 0Z`;
  }
  return path;
}
