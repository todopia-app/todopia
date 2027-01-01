import type { ToastMessage } from '../../../life/planner.svelte';

/** One message is shown at a time, the first of the list; the others wait. */
export function queue(waiting: ToastMessage[], message: ToastMessage): ToastMessage[] {
  if (message.action) {
    // An “Undo” is of use only now, so it takes the place of what is shown; a second one would undo the wrong thing.
    return [message, ...waiting.slice(1).filter(({ action }) => !action)];
  }
  return waiting.some(({ title }) => title === message.title) ? waiting : [...waiting, message];
}

export const nextUp = (waiting: ToastMessage[]): ToastMessage[] => waiting.slice(1);
