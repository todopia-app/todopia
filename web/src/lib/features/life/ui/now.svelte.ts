import { hourOf } from '../../../life/domain/dates';
import { usePlanner } from '../../../life/planner.svelte';

const HALF_A_MINUTE = 30_000;

export interface Now {
  readonly current: Date;
  /** The time of day, 13.5 = half past one. */
  readonly hour: number;
}

/** The planner's clock for things that move with the day. Call it while a component is being set up. */
export function useNow(): Now {
  const planner = usePlanner();
  let current = $state.raw(planner.now());
  const read = () => (current = planner.now());

  $effect(() => {
    const timer = setInterval(read, HALF_A_MINUTE);
    document.addEventListener('visibilitychange', read);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
    };
  });

  return {
    get current() {
      return current;
    },
    get hour() {
      return hourOf(current);
    }
  };
}
