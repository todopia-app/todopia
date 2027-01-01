import { ENGLISH } from '../words/english';
import type { MomentTexts } from '../words/en/moments';
import { onShelf } from './books';
import { hourOf } from './dates';
import type { PlanGoal } from '../plan';
import { isReached } from './goals';
import { isDone } from './habits';
import { journalDays } from './journal';
import { quietDaysInARow } from './spending';
import type { Day, State } from './types';

export type Medal = 'bronze' | 'silver' | 'gold';

export type KeepsakeId = keyof MomentTexts['keepsakes'];

export interface Keepsake {
  id: KeepsakeId;
  /** In English. What a person reads is `moments.keepsakes[id]` of their language. */
  name: string;
  /** Name of a Lucide icon in kebab case. */
  icon: string;
  medal: Medal;
  /** The goals are todopia's, no part of the state. */
  won: (state: State, now: Date, goals: readonly PlanGoal[]) => boolean;
}

const booksRead = (state: State): number => onShelf(state.books, 'done').length;
const entries = (state: State) => Object.values(journalDays(state));
/** Japanese has no spaces: two of its signs count as a word. */
const words = (text: string): number => {
  const signs = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/gu)?.length ?? 0;
  return text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。]+/gu, ' ').split(/\s+/).filter(Boolean).length + Math.floor(signs / 2);
};

const RULES: Omit<Keepsake, 'name'>[] = [
  {
    id: 'full-valley',
    icon: 'flower-2',
    medal: 'silver',
    won: (s) => s.habits.length >= 3 && s.habits.every(isDone)
  },
  { id: 'daydreamer', icon: 'image', medal: 'bronze', won: (s) => s.board.length >= 5 },
  { id: 'eyes-open', icon: 'receipt', medal: 'bronze', won: (s) => s.counters.expenses >= 10 },
  {
    id: 'quiet-wallet',
    icon: 'piggy-bank',
    medal: 'bronze',
    won: (s) => quietDaysInARow(s.tx, s.day) >= 3
  },
  { id: 'first-pot', icon: 'sparkles', medal: 'bronze', won: (s) => s.habits.some(isDone) },
  { id: 'uphill', icon: 'mountain', medal: 'silver', won: (_s, _now, goals) => goals.some(({ share }) => share >= 0.5) },
  { id: 'off-the-list', icon: 'circle-check', medal: 'bronze', won: (s) => Object.values(s.doneTasks).reduce((sum, count) => sum + count, 0) >= 10 },
  {
    id: 'soft-heart',
    icon: 'heart',
    medal: 'silver',
    won: (s) => entries(s).filter((day) => day.good[1]?.trim()).length >= 7
  },
  {
    id: 'long-letters',
    icon: 'pen-line',
    medal: 'silver',
    won: (s) => entries(s).some((day) => words(day.text) >= 150)
  },
  { id: 'inky-fingers', icon: 'notebook-pen', medal: 'bronze', won: (s) => entries(s).length >= 5 },
  { id: 'slow-breath', icon: 'leaf', medal: 'silver', won: (s) => s.counters.breaths >= 10 },
  { id: 'last-page', icon: 'book-open', medal: 'bronze', won: (s) => booksRead(s) >= 1 },
  { id: 'bookish', icon: 'library', medal: 'silver', won: (s) => booksRead(s) >= 8 },
  {
    id: 'morning-person',
    icon: 'sunrise',
    medal: 'bronze',
    won: (s, now) => hourOf(now) < 9 && s.habits.some((habit) => habit.when === 'Morning' && isDone(habit))
  },
  {
    id: 'eight-glasses',
    icon: 'droplets',
    medal: 'bronze',
    won: (s) => s.habits.some((habit) => habit.unit === 'glasses' && habit.val >= 8)
  },
  { id: 'three-weeks', icon: 'flame', medal: 'silver', won: (s) => s.streak >= 21 },
  { id: 'a-hundred', icon: 'medal', medal: 'gold', won: (s) => s.streak >= 100 },
  { id: 'full-shelf', icon: 'library-big', medal: 'gold', won: (s) => booksRead(s) >= 24 },
  { id: 'harvest', icon: 'target', medal: 'gold', won: (_s, _now, goals) => goals.some(isReached) }
];

/** The shelf, in the order it is shown. Every rule reads the real state; a keepsake once won stays. */
export const KEEPSAKES: Keepsake[] = RULES.map((rule) => ({ ...rule, name: ENGLISH.moments.keepsakes[rule.id].name }));

/** The keepsakes won by this very state and not yet on the shelf. */
export const newKeepsakes = (state: State, now: Date, goals: readonly PlanGoal[] = []): Keepsake[] =>
  KEEPSAKES.filter((keepsake) => !state.keepsakes[keepsake.id] && keepsake.won(state, now, goals));

export interface ShelfPlace {
  keepsake: Keepsake;
  /** The real day it was won. */
  wonOn: Day | null;
}

export const keepsakeShelf = (state: State): ShelfPlace[] =>
  KEEPSAKES.map((keepsake) => ({ keepsake, wonOn: state.keepsakes[keepsake.id] ?? null }));
