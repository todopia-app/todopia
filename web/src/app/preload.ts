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

/** The parts of `window` that hear a person, too. */
export interface InputWindow extends IdleWindow {
  addEventListener: (type: string, heard: (e: Event) => void, options: AddEventListenerOptions) => void;
  removeEventListener: (type: string, heard: (e: Event) => void, options: EventListenerOptions) => void;
}

/** What tells that a person is at the page. */
const INPUTS = ["pointermove", "pointerdown", "keydown"] as const;

/**
 * `preloadWhenIdle`, once a pointer or a key has reached the page: for the live demo, which the landing frames for
 * visitors most of whom only watch it. A scene's own pointer (`demo/scenes/stage.ts`) is not theirs,
 * and while one plays theirs passes over it unheard: the press that takes the app is the first input.
 */
export function preloadOnInput(load: () => Promise<unknown>, win: InputWindow = window): void {
  const start = (e: Event) => {
    if (!e.isTrusted) return;
    for (const type of INPUTS) win.removeEventListener(type, start, { capture: true });
    preloadWhenIdle(load, win);
  };
  for (const type of INPUTS) win.addEventListener(type, start, { capture: true, passive: true });
}

/** `preloadWhenIdle` for each of `loads`, in order (their idle callbacks run in that order). */
export function preloadAllWhenIdle(loads: readonly (() => Promise<unknown>)[], win: IdleWindow = window): void {
  for (const load of loads) preloadWhenIdle(load, win);
}
