import { grammar } from '../words/en/capture';
import { readJotsIn, type Jot } from './jots';

export type { Jot };

/** "Jot it down" in English, for the landing. The planner reads with the words of its own language. */
export const readJots = (text: string, now: Date): Jot[] => readJotsIn(grammar, text, now);
