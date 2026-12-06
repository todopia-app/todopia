import { SvelteSet } from "svelte/reactivity";
import { COMPLETE_MS } from "./motion";

/** The ids whose completion moment is playing; read in templates, so a box that did not flip can still celebrate. */
const active = new SvelteSet<string>();
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- timers are not rendered
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Marks each id as celebrating for `COMPLETE_MS`; a repeat restarts that id's window. */
export function celebrate(ids: readonly string[]): void {
  for (const id of ids) {
    clearTimeout(timers.get(id));
    active.add(id);
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        active.delete(id);
      }, COMPLETE_MS),
    );
  }
}

/** Whether `id` is inside its completion moment (reactive). */
export function celebrating(id: string): boolean {
  return active.has(id);
}

let dayClosedListener: (() => void) | undefined;

/**
 * A day's progress ring closed on screen (UX polish 2, `features/calendar` `DayProgress`): the app decides whether
 * that is a celebration (`app/completion-cue.ts`: a completion in this tab just before, celebrations on, a sound).
 */
export function dayClosed(): void {
  dayClosedListener?.();
}

/** The app's one listener for `dayClosed`; returns its removal. */
export function onDayClosed(fn: () => void): () => void {
  dayClosedListener = fn;
  return () => {
    if (dayClosedListener === fn) dayClosedListener = undefined;
  };
}
