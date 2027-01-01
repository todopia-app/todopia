import { seeded } from "../../../../life/domain/misc";

/** A lid of clouds cut like the mountains: flat plates that hang from the top, each with a lit flank and a shaded belly. */
export interface Plates {
  body: string;
  lit: string;
  belly: string;
}

const at = (...corners: (readonly [x: number, y: number])[]): string => `M${corners.map(([x, y]) => `${Math.round(x)} ${Math.round(y)}`).join("L")}Z`;

/** `y`: where the plates hang from, `deep`: how far down the largest reaches. They go past both edges, because they drift. */
export function plates(seed: number, y: number, widest: number, deep: number): Plates {
  const [from, to] = [-160, 1600];
  const random = seeded(seed);
  const edge: [number, number][] = [];
  let lit = "";
  let belly = "";
  for (let x = from; x < to; ) {
    const wide = widest * (0.5 + random() * 0.5);
    const down = deep * (0.5 + random() * 0.5);
    const [left, heel, toe, right] = [[x, y], [x + wide * 0.16, y + down * 0.72], [x + wide * (0.5 + random() * 0.24), y + down], [x + wide, y]] as const;
    const fold = [x + wide * (0.34 + random() * 0.2), y + down * 0.1] as const;
    edge.push([...left], [...heel], [...toe], [...right]);
    lit += at(left, heel, fold);
    belly += at(heel, toe, right, fold);
    x += wide * (0.84 + random() * 0.12);
  }
  return { body: `M${from} -90L${edge.map(([x, v]) => `${Math.round(x)} ${Math.round(v)}`).join("L")}V-90Z`, lit, belly };
}
