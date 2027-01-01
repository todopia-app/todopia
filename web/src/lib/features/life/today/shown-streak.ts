import { isDone } from '../../../life/domain/habits';
import type { State } from '../../../life/domain/types';

/** Days in a row as a person counts them: today belongs to them once something is done. The kept number grows at midnight. */
export const shownStreak = ({ streak, habits }: Pick<State, 'streak' | 'habits'>): number => streak + (habits.some(isDone) ? 1 : 0);
