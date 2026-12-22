// How much is drawn, by what the machine can do.
export interface Quality {
  /** The most pixels the picture is drawn with; the page stretches it. */
  pixels: number;
  /** Samples a pixel at the edges. */
  samples: number;
  /** The water's meshes: [this wave and its neighbours, the next ones, the far ones], as metres [across, over the lip]. */
  mesh: readonly (readonly [number, number])[];
  /** The clouds of foam: their part of the half-size picture, steps of a ray. */
  foam: readonly [number, number];
  /** The side of the rider's own picture. */
  rider: number;
  /** Filtering of the ripples seen at a flat angle: ten such reads a pixel. */
  filter: number;
  /** Samples of the motion blur; 0: none. */
  blur: number;
}
export const LEVELS: readonly Quality[] = [
  { pixels: 480_000, samples: 0, mesh: [[1.2, 0.5], [3.6, 1], [7.2, 1.6]], foam: [0.5, 12], rider: 320, filter: 1, blur: 0 },
  { pixels: 1_000_000, samples: 2, mesh: [[0.7, 0.28], [2.4, 0.6], [4.8, 1.2]], foam: [0.56, 18], rider: 448, filter: 2, blur: 8 },
  { pixels: 1_900_000, samples: 4, mesh: [[0.4, 0.15], [1.6, 0.4], [3.6, 0.8]], foam: [0.68, 26], rider: 640, filter: 4, blur: 14 },
];

export interface Draw {
  level: number;
  /** Less than 1 when even the lowest level is late: that part of its pixels. */
  squeeze: number;
}

/** What to begin with, by the milliseconds a frame of the middle level took. The highest costs about twice as much, the lowest 0.4. */
export function firstDraw(ms: number): Draw {
  if (ms < 6.5) return { level: 2, squeeze: 1 };
  if (ms <= 13) return { level: 1, squeeze: 1 };
  return { level: 0, squeeze: ms > 34 ? 0.6 : 1 };
}

/** Seconds a frame above which a run of frames is late: under 49 a second. */
const LATE = 0.0205;
/** … and above which the lowest level with the fewest pixels is no game: under 20 a second. */
const HOPELESS = 0.05;

/**
 * Watches the frames of a ride. After a second's grace it judges 45 at a time: late ones cost a level, then pixels down to
 * 0.4 of them, and when that does not help either, "stop". null: as it is.
 */
export function makeGovernor() {
  let [frames, spent, calm] = [0, 0, 0];
  return {
    frame(seconds: number, level: number, squeeze: number): Draw | "stop" | null {
      // A pause (another tab, a sleeping machine) says nothing about the drawing.
      if (seconds > 0.2 || ++calm < 60) return null;
      spent += seconds;
      if (++frames < 45) return null;
      const mean = spent / frames;
      frames = spent = 0;
      if (mean < LATE) return null;
      if (level > 0 || squeeze > 0.4) {
        calm = 0;
        return level > 0 ? { level: level - 1, squeeze } : { level, squeeze: squeeze * 0.75 };
      }
      return mean > HOPELESS ? "stop" : null;
    },
  };
}
