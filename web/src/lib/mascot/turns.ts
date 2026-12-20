// Whose turn it is to draw on a shared stage (`stage.ts`), and how much the device can take. Pure.

/** Mascots drawn a frame at each pace: every one that moves (each at the screen's own rate: a mascot that skips frames is
 *  seen to stutter, owner 2026-12-19), then fewer only if the frames come late. */
export const TURNS = [Infinity, 5, 2] as const;

export interface Waiting {
  hovered: boolean;
  /** The frame it last drew on. */
  drawnAt: number;
}

/** The hovered ones every frame, then the longest waiting up to the pace's turns. */
export function takeTurns<T extends Waiting>(waiting: readonly T[], pace: number): T[] {
  const hovered = waiting.filter((w) => w.hovered);
  const others = waiting.filter((w) => !w.hovered).sort((a, b) => a.drawnAt - b.drawnAt);
  return [...hovered, ...others.slice(0, Math.max(0, TURNS[pace]! - hovered.length))];
}

const LATE_MS = 24; // a frame at under 42 a second
const PAUSE_MS = 250; // a hidden tab or a long task, not the drawing
const LATE_FRAMES = 20;
const GOOD_FRAMES = 240; // about four seconds
const RETRIES = 2;

/** Slows the stage down each time late frames pile up; after a good while it tries the faster pace again, twice. */
export function createPace() {
  let level = 0;
  let late = 0;
  let good = 0;
  let retries = RETRIES;
  return {
    get level() {
      return level;
    },
    frame(gapMs: number) {
      if (gapMs > PAUSE_MS) return;
      if (gapMs > LATE_MS) {
        late += 1;
        good = 0;
      } else {
        late = Math.max(0, late - 1);
        good += 1;
      }
      if (late >= LATE_FRAMES && level < TURNS.length - 1) {
        level += 1;
        late = 0;
      } else if (good >= GOOD_FRAMES && level > 0 && retries > 0) {
        level -= 1;
        good = 0;
        retries -= 1;
      }
    },
  };
}
