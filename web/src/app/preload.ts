/** The parts of `window` the preload uses (a fake in tests). */
export interface IdleWindow {
  requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => unknown;
  setTimeout: (cb: () => void, ms: number) => unknown;
}

/**
 * The longest a load waits, idle or not, and the whole wait without `requestIdleCallback` (Safari). Without a deadline an
 * endless animation on a slow machine kept the page from ever being idle, and nothing loaded: the sign-up's pageview
 * was never sent, and uploads left from the last visit would not start (2026-12-23).
 */
const DEADLINE_MS = 2000;

let held: Promise<void> | undefined;
let release = () => {};

/**
 * A start on a life page (ADR 0097) waits for chunks of its own, and the page is idle meanwhile: the calendar's preloads
 * would take the line from them. They are held until `releasePreloads`, or for `ms` at most.
 */
export function holdPreloads(ms = 4000): void {
  held = new Promise((resolve) => {
    release = resolve;
    setTimeout(resolve, ms);
  });
  void held.then(() => (held = undefined));
}
export const releasePreloads = (): void => release();

/**
 * Runs `load` (a dynamic `import()` of a lazy chunk) once the page is idle after start, or at the deadline, so a later
 * use finds it in the module cache (spec M2c §6.5: the editor chunk). A failed load is ignored: the
 * user of the chunk imports it again, and shows its fallback meanwhile. Every call has its own idle
 * callback and never waits for another load: chaining them (one per idle turn, each after the last
 * settled) left the late ones unloaded for tens of seconds on a busy page, or for good behind a load
 * that never settles (the sidebar's resize handle, the dialog hosts, the table chunk).
 */
export function preloadWhenIdle(load: () => Promise<unknown>, win: IdleWindow = window): void {
  if (held) return void held.then(() => preloadWhenIdle(load, win));
  const run = () => void load().catch(() => {});
  if (win.requestIdleCallback) win.requestIdleCallback(run, { timeout: DEADLINE_MS });
  else win.setTimeout(run, DEADLINE_MS);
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
