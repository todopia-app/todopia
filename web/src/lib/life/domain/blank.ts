import { dayOf } from './dates';
import { blankDay } from './roll';
import type { Budget, State } from './types';

/** Their names are what is stored, in every language: see `originals.ts`. */
export const DEFAULT_BUDGETS: Budget[] = [
  { id: 'home', name: 'Home', icon: '🏠', max: 0, c: '#d99a1f' },
  { id: 'food', name: 'Food', icon: '🍜', max: 0, c: '#e2603f' },
  { id: 'fun', name: 'Fun', icon: '🎟️', max: 0, c: '#7a5cc7' },
  { id: 'travel', name: 'Getting around', icon: '🚋', max: 0, c: '#2c93b8' },
  { id: 'style', name: 'Style', icon: '🛍️', max: 0, c: '#d2487b' },
  { id: 'care', name: 'Care', icon: '🌿', max: 0, c: '#2b9482' }
];

/** A planner nobody has written in yet. */
export const blankState = (now: Date): State => ({
  v: 2,
  day: dayOf(now),
  name: '',
  currency: 'USD',
  live: true,
  welcomed: false,
  streak: 0,
  freezes: 1, // the first missed day never resets the streak
  habits: [],
  heat: {},
  moods: {},
  tx: [],
  accounts: [],
  moves: [],
  rates: {},
  today: blankDay(),
  sleep: [null, null, null, null, null, null, null],
  doneTasks: {},
  books: [],
  marks: [],
  budgets: DEFAULT_BUDGETS,
  board: [],
  trip: null,
  reset: {},
  keepsakes: {},
  counters: { breaths: 0, checkIns: 0, expenses: 0 }
});
