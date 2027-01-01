import { ENGLISH } from '../english';
import type { PlannerSpeech } from '../speech';
import { grammar } from './capture';
import { planner } from './planner';

/** Everything the planner says in English, at once: for tests. Pages load their language, see `loadPlannerSpeech`. */
export const ENGLISH_PLANNER: PlannerSpeech = { ...ENGLISH, pages: planner(ENGLISH.f), capture: grammar };
