import type { PlanGoal } from '../plan';
import { describe, expect, it } from 'vitest';
import { blankState } from './blank';
import { newHabit } from './habits';
import { KEEPSAKES, keepsakeShelf, newKeepsakes } from './keepsakes';
import { blankDay } from './roll';
import type { Book, JournalDay, State } from './types';

const MORNING = new Date('2027-01-07T08:30');
const NOON = new Date('2027-01-07T12:00');
const days = (count: number, day: Partial<JournalDay>) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`2026-12-${10 + index}`, { ...blankDay(), ...day }]));
const read = (count: number): Book[] => Array.from({ length: count }, (_, id) => ({ id: String(id), title: '', author: '', c: '', art: 'sun', shelf: 'done', page: 1, pages: 1, stars: 0 }));
const goal = (share: number): PlanGoal[] => [{ id: 'g', title: '', why: '', share }];
const counted = (patch: Partial<State['counters']>) => ({ counters: { ...blankState(NOON).counters, ...patch } });
const done = (patch = {}) => newHabit(0, { val: 1, when: 'Evening', ...patch });

/** For every keepsake: a planner that has just earned it, and one that is almost there. */
const rules: Record<string, [won: Partial<State>, almost: Partial<State>, now?: Date, wonGoals?: PlanGoal[], almostGoals?: PlanGoal[]]> = {
  'full-valley': [{ habits: [done(), done(), done()] }, { habits: [done(), done(), newHabit(0)] }],
  daydreamer: [{ board: Array(5).fill({ id: 'p' }) }, { board: Array(4).fill({ id: 'p' }) }],
  'eyes-open': [counted({ expenses: 10 }), counted({ expenses: 9 })],
  'quiet-wallet': [{ tx: [{ id: 't', date: '2027-01-03', cat: '', name: '', amt: 1 }] }, { tx: [{ id: 't', date: '2027-01-04', cat: '', name: '', amt: 1 }] }],
  'first-pot': [{ habits: [done()] }, { habits: [newHabit(0)] }],
  uphill: [{}, {}, NOON, goal(0.5), goal(0.4)],
  'off-the-list': [{ doneTasks: { '2027-01-05': 7, '2027-01-06': 3 } }, { doneTasks: { '2027-01-05': 6, '2027-01-06': 3 } }],
  'soft-heart': [{ moods: days(7, { good: ['', 'Theo', ''] }) }, { moods: days(7, { good: ['Theo', ' ', ''] }) }],
  'long-letters': [{ today: { ...blankDay(), text: 'word '.repeat(150) } }, { today: { ...blankDay(), text: 'word '.repeat(149) } }],
  'inky-fingers': [{ moods: days(5, { mood: 1 }) }, { moods: days(4, { mood: 1 }) }],
  'slow-breath': [counted({ breaths: 10 }), counted({ breaths: 9 })],
  'last-page': [{ books: read(1) }, {}],
  bookish: [{ books: read(8) }, { books: read(7) }],
  'morning-person': [{ habits: [done({ when: 'Morning' })] }, { habits: [done()] }, MORNING],
  'eight-glasses': [{ habits: [done({ unit: 'glasses', goal: 8, val: 8 })] }, { habits: [done({ unit: 'glasses', goal: 6, val: 6 })] }],
  'three-weeks': [{ streak: 21 }, { streak: 20 }],
  'a-hundred': [{ streak: 100 }, { streak: 99 }],
  'full-shelf': [{ books: read(24) }, { books: read(23) }],
  harvest: [{}, {}, NOON, goal(1), goal(0.9)]
};

describe('keepsakes', () => {
  it.each(KEEPSAKES.map((keepsake) => [keepsake.name, keepsake] as const))('%s has a real rule', (_name, { id }) => {
    const [won, almost, now = NOON, wonGoals, almostGoals] = rules[id]!;
    const ids = (patch: Partial<State>, goals?: PlanGoal[]) => newKeepsakes({ ...blankState(NOON), ...patch }, now, goals).map((one) => one.id);
    expect(ids(won, wonGoals)).toContain(id);
    expect(ids(almost, almostGoals)).not.toContain(id);
  });
  it('are won once and show the real day', () => {
    const state = { ...blankState(NOON), streak: 21, keepsakes: { 'three-weeks': '2026-12-30' } };
    expect(newKeepsakes(state, NOON)).toEqual([]);
    expect(keepsakeShelf(state).filter(({ wonOn }) => wonOn).map(({ keepsake, wonOn }) => [keepsake.id, wonOn])).toEqual([['three-weeks', '2026-12-30']]);
  });
  it('count a long letter in Japanese by its signs, for it has no spaces', () => {
    const ids = (text: string) => newKeepsakes({ ...blankState(NOON), today: { ...blankDay(), text } }, NOON).map(({ id }) => id);
    expect([ids('今日はよく晴れた。'.repeat(40)).includes('long-letters'), ids('今日はよく晴れた。'.repeat(20)).includes('long-letters')]).toEqual([true, false]);
  });
  it('ask for a morning habit before nine', () => {
    const state = { ...blankState(NOON), habits: [done({ when: 'Morning' })] };
    expect(newKeepsakes(state, NOON).map(({ id }) => id)).not.toContain('morning-person');
  });
});
