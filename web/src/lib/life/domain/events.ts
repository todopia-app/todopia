import type { PlanEvent } from './types';

/** An event without an end lasts an hour. */
export const endOf = (event: PlanEvent): number => event.e ?? (event.s ?? 0) + 1;
