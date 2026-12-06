// The environment check of the frame budgets: when a budget fails, the idle page's frame cadence says whether the
// machine kept every vsync then (the miss is the page's own work) or not (another process, a hidden or occluded
// window, low power: the run says nothing about the budget). Used by the `browser-budget` project's setup file
// (`setup-frame-env.ts`) and the Playwright budget specs (`e2e-auth/budget-env.ts`).

/** A frame delta above this missed a vsync at 60 Hz (the frame budgets' own `MAX_FRAME_MS`). */
export const VSYNC_MISS_MS = 20;

/**
 * `requestAnimationFrame` deltas over `ms` on a page doing nothing else. Self-contained (no closure, no import):
 * Playwright passes it to `page.evaluate`.
 */
export function sampleIdleFrames(ms: number): Promise<number[]> {
  return new Promise((resolve) => {
    const deltas: number[] = [];
    let start: number | undefined;
    let last: number | undefined;
    const tick = (t: number) => {
      if (last !== undefined) deltas.push(t - last);
      last = t;
      start ??= t;
      if (t - start < ms) requestAnimationFrame(tick);
      else resolve(deltas);
    };
    requestAnimationFrame(tick);
  });
}

/** The verdict on an idle sample, one line for a failed budget's output. */
export function idleVerdict(deltas: readonly number[]): string {
  if (deltas.length === 0) return "idle rAF: no frame in the sample (the page is hidden or throttled): the run says nothing about the budget";
  const sorted = [...deltas].sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length / 2)]!;
  const max = sorted.at(-1)!;
  const missed = deltas.filter((d) => d > VSYNC_MISS_MS).length;
  const stats = `${deltas.length} frames, p50 ${p50.toFixed(1)} ms, max ${max.toFixed(1)} ms`;
  return missed === 0
    ? `idle rAF steady (${stats}): the machine kept every vsync, so the miss is the page's own work`
    : `idle rAF missed ${missed} of ${deltas.length} vsyncs (${stats}): the machine is loaded or rAF is throttled (another process, a hidden window, low power); the run says nothing about the budget, rerun it on a quiet machine`;
}
