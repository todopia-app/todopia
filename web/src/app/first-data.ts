/** The longest the first frame waits for the device's data; past it the shell shows with its own loading states. */
export const FIRST_DATA_MS = 250;

/**
 * Resolves when the first frame of a signed-in start has what it needs (owner 2026-12-22: a reload flashed an empty app,
 * "Offline" and the first-run hint for 20–100 ms before the plan): the data on the device is in the stores, the
 * motto's chunk is here (it moved the pinned goal beside it) and, with a goal, the goal rows' (they pushed the lists
 * down). Never the network's data, never longer
 * than `FIRST_DATA_MS`, and a failure of either resolves too: the shell shows it. `start()` is the account's own call
 * shared (the engine hydrates once).
 */
export function firstData(
  engine: { start(): Promise<void>; goals: { readonly size: number } },
  chunks: { motto: () => Promise<unknown>; goalRows: () => Promise<unknown> },
): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, FIRST_DATA_MS);
    // A failure is its owner's to report: the account logs a failed start, `Shell` and `GoalsSection` ask for their chunks.
    void Promise.allSettled([engine.start().then(() => (engine.goals.size > 0 ? chunks.goalRows() : undefined)), chunks.motto()]).then(() => resolve());
  });
}
