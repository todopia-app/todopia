import { sample } from '../words/en/sample';
import { sampleStateIn } from './sample-state';
import type { State } from './types';

/** Aria's planner in English, for tests. A filled planner on the screen speaks its own, see `sampleStateIn`. */
export const sampleState = (now: Date): State => sampleStateIn(now, sample());
