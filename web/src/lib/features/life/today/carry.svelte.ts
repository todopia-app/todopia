import { getContext, setContext } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import type { Task } from '../../../life/domain/types';

/** The day's line, as the hand that carries a task sees it; everything is in the window's pixels. */
export interface DayBelow {
  /** When a task let go here would start; null beside the day. */
  hourAt(x: number, y: number): number | null;
  put(task: Task, hour: number): void;
  /** Where the task's card lies; none when the day is too full to show it. */
  placeOf(id: string): DOMRect | undefined;
}

/** A task on its way from Later onto the day: what the two cards and the one in the air (`CarriedTask`) know of each other. */
export class Carry {
  /** In the hand, or still gliding. Its row in Later stays, unseen. */
  task = $state.raw<Task | null>(null);
  /** The start it would get where it is held. */
  hour = $state.raw<number | null>(null);
  /** The card on the day that waits, unseen, for the one in the air. */
  landing = $state.raw<string | null>(null);
  /** These came by hand: they do not rise into the day as the others do when the page opens. */
  readonly brought = new SvelteSet<string>();
  /** From `pointerdown` on a task of Later. */
  take?: (down: PointerEvent, task: Task) => void;
  day?: DayBelow;

  /** The day is there, until the function it gives is called. */
  land(day: DayBelow): () => void {
    this.day = day;
    return () => {
      if (this.day === day) delete this.day;
    };
  }
}

const KEY = Symbol('carry');
export const provideCarry = (): Carry => setContext(KEY, new Carry());
/** Only a page with the day on it has one. */
export const useCarry = (): Carry | undefined => getContext<Carry | undefined>(KEY);
