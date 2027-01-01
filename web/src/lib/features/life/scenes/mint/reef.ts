import { seeded } from "../../../../life/domain/misc";

/** How the corals grow. */

const near = (value: number) => Math.round(value * 10) / 10;

type Point = readonly [x: number, y: number];
/** Rock through these points: its edge is broken between them, then rounded by the water. */
export function rock(points: readonly Point[], seed: number, rough = 0.16): string {
  const random = seeded(seed);
  const broken = points.flatMap(([x, y], i): Point[] => {
    const [nx, ny] = points[(i + 1) % points.length]!;
    const [dx, dy] = [nx - x, ny - y];
    const off = () => (random() - 0.5) * 2 * rough;
    const [a, b] = [off(), off()];
    return [[x, y], [x + dx * 0.36 - dy * a, y + dy * 0.36 + dx * a], [x + dx * 0.7 - dy * b, y + dy * 0.7 + dx * b]];
  });
  const middle = (i: number) => {
    const [one, other] = [broken[i % broken.length]!, broken[(i + 1) % broken.length]!];
    return `${near((one[0] + other[0]) / 2)} ${near((one[1] + other[1]) / 2)}`;
  };
  return `M${middle(0)}${broken.map((_, i) => `Q${near(broken[(i + 1) % broken.length]![0])} ${near(broken[(i + 1) % broken.length]![1])} ${middle(i + 1)}`).join("")}Z`;
}

export interface Coral {
  /** Its branches from thick to thin, to be stroked. */
  branches: readonly { d: string; width: number }[];
  tips: readonly (readonly [x: number, y: number])[];
}
interface Growth {
  long: number;
  width: number;
  /** How far two branches part, in radians. */
  part: number;
  levels: number;
  seed: number;
  shrink?: number;
}
/** A coral that forks on its way up from 0,0. */
export function forked({ long, width, part, levels, seed, shrink = 0.78 }: Growth): Coral {
  const random = seeded(seed);
  const branches = Array.from({ length: levels }, (_, level) => ({ d: "", width: near(width * 0.76 ** level) }));
  const tips: (readonly [number, number])[] = [];
  const grow = (x: number, y: number, way: number, level: number) => {
    const reach = long * shrink ** level * (0.86 + random() * 0.28);
    const bent = way + (random() - 0.5) * 0.3;
    const [ex, ey] = [x + Math.sin(way) * reach, y - Math.cos(way) * reach];
    branches[level]!.d += `M${near(x)} ${near(y)}Q${near(x + Math.sin(bent) * reach * 0.55)} ${near(y - Math.cos(bent) * reach * 0.55)} ${near(ex)} ${near(ey)}`;
    if (level === levels - 1) {
      tips.push([near(ex), near(ey)]);
      return;
    }
    const spread = part * (0.8 + random() * 0.4);
    grow(ex, ey, way * 0.86 - spread, level + 1);
    grow(ex, ey, way * 0.86 + spread * (0.7 + random() * 0.5), level + 1);
  };
  grow(0, 0, 0, 0);
  return { branches, tips };
}

export const STAGHORN = forked({ long: 24, width: 8, part: 0.42, levels: 4, seed: 5 });
export const BUSH = forked({ long: 20, width: 7, part: 0.5, levels: 4, seed: 11 });
export const FAN = forked({ long: 19, width: 3.6, part: 0.34, levels: 6, seed: 7, shrink: 0.86 });
export const THICKET = forked({ long: 17, width: 6.4, part: 0.4, levels: 5, seed: 31, shrink: 0.84 });

const OUTER: readonly Point[] = [[786, 438], [806, 404], [812, 352], [838, 318], [844, 268], [878, 226], [930, 206], [958, 180], [1030, 172], [1112, 182], [1146, 200], [1200, 212], [1232, 252], [1238, 306], [1262, 340], [1268, 398], [1290, 438]];
const INNER: readonly Point[] = [[1184, 438], [1176, 388], [1156, 344], [1130, 308], [1082, 290], [1030, 276], [986, 288], [960, 322], [952, 370], [930, 404], [926, 438]];
export const ARCH = {
  stone: rock([...OUTER, ...INNER], 3, 0.09),
  /** Where the light from above falls: its shoulders and a few ledges. */
  lit: [
    rock([[786, 438], [806, 404], [812, 352], [838, 318], [844, 268], [878, 226], [930, 206], [958, 180], [1030, 172], [1112, 182], [1146, 200], [1090, 200], [1036, 194], [980, 204], [950, 226], [906, 246], [874, 284], [866, 330], [842, 362], [836, 410], [826, 438]], 5, 0.09),
    rock([[900, 300], [936, 270], [990, 252], [940, 282]], 6, 0.06),
    rock([[1024, 226], [1080, 220], [1140, 238], [1080, 230]], 7, 0.06),
    rock([[866, 392], [900, 366], [930, 362], [896, 384]], 8, 0.06)
  ].join(""),
  /** The inside of the arch and the side that the light does not reach. */
  shade: [
    rock([[1184, 438], [1176, 388], [1156, 344], [1130, 308], [1082, 290], [1030, 276], [986, 288], [960, 322], [952, 370], [930, 404], [926, 438], [904, 438], [914, 398], [934, 358], [938, 312], [968, 270], [1030, 252], [1094, 262], [1150, 284], [1186, 326], [1196, 380], [1210, 438]], 10, 0.08),
    rock([[1146, 200], [1200, 212], [1232, 252], [1238, 306], [1262, 340], [1268, 398], [1290, 438], [1244, 438], [1236, 390], [1218, 344], [1204, 300], [1192, 250]], 11, 0.08)
  ].join(""),
  /** Clefts under the ledges. */
  clefts: [
    rock([[902, 304], [940, 286], [992, 256], [950, 296]], 12, 0.05),
    rock([[1026, 230], [1082, 234], [1138, 242], [1082, 244]], 13, 0.05),
    rock([[868, 396], [898, 388], [930, 366], [904, 398]], 14, 0.05)
  ].join("")
};
