/** The parts of `window` the preload uses (a fake in tests). */
export interface IdleWindow {
  requestIdleCallback?: (cb: () => void) => unknown;
  setTimeout: (cb: () => void, ms: number) => unknown;
}

/** Without `requestIdleCallback` (Safari), the preload waits this long after start. */
const FALLBACK_MS = 2000;

/**
 * Runs `load` (a dynamic `import()` of a lazy chunk) once the page is idle after start, so a later
 * use finds it in the module cache (spec M2c §6.5: the editor chunk). A failed load is ignored: the
 * user of the chunk imports it again, and shows its fallback meanwhile. Every call has its own idle
 * callback and never waits for another load: chaining them (one per idle turn, each after the last
 * settled) left the late ones unloaded for tens of seconds on a busy page, or for good behind a load
 * that never settles (the sidebar's resize handle, the dialog hosts, the table chunk).
 */
export function preloadWhenIdle(load: () => Promise<unknown>, win: IdleWindow = window): void {
  const run = () => void load().catch(() => {});
  if (win.requestIdleCallback) win.requestIdleCallback(run);
  else win.setTimeout(run, FALLBACK_MS);
}

/** `preloadWhenIdle` for each of `loads`, in order (their idle callbacks run in that order). */
export function preloadAllWhenIdle(loads: readonly (() => Promise<unknown>)[], win: IdleWindow = window): void {
  for (const load of loads) preloadWhenIdle(load, win);
}
