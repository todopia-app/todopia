import { describe, expect, it } from 'vitest';
import { areaWeek } from './areas';
import { blankState } from './blank';
import { onShelf, pagesRead, readIn, shelved } from './books';
import { checkInOf, habitsDoneOn, sleepsUntil, weekOf, weekSummary } from './checkin';
import { endOf } from './events';
import { habitProgress, newHabit, withProgress } from './habits';
import { journalDays, monthOfMoods } from './journal';
import { clamp, money, plural } from './misc';
import { blankDay, doneOn, rollHabit, rollOver, rollProgress, rollSleep } from './roll';
import { bedtimeSpread, moveNight, sleepClock, sleepLength } from './sleep';
import { firstOfNextMonth, lastMonths, monthChange, monthOf, monthOfSpending, quietDaysInARow } from './spending';
import { habitSuggestions } from './suggestions';
import type { Book, PlanEvent, Spend, State } from './types';

const THURSDAY = new Date('2027-01-07T12:00');
const state = (patch: Partial<State> = {}): State => ({ ...blankState(THURSDAY), ...patch });
const spend = (date: string, amt: number, cat = 'food'): Spend => ({ id: date + amt, date, amt, cat, name: '' });

describe('habits', () => {
  it('say how far they are', () => {
    const said = (patch: object) => habitProgress(newHabit(0, patch));
    expect(said({ goal: 1 })).toBe('Not today yet');
    expect(said({ goal: 1, val: 1 })).toBe('Done');
    expect(said({ goal: 90, val: 30, unit: 'min' })).toBe('30m / 1h 30m');
    expect(said({ goal: 60, val: 60, unit: 'min' })).toBe('1h');
    expect(said({ goal: 8, val: 5, unit: 'glasses' })).toBe('5 / 8 glasses');
    expect(said({ goal: 6000, val: 2000, unit: 'steps' })).toBe('2,000 / 6,000 steps');
    expect(said({ goal: 8, val: 6, unit: 'hours' })).toBe('6 / 8 hours');
    expect(said({ goal: 8, val: 8, unit: 'hours' })).toBe('8 hours');
  });
  it('gain today and give it back, never below zero', () => {
    const habit = newHabit(0, { goal: 2, streak: 0 });
    const done = withProgress(habit, { val: 2 });
    expect(done.streak).toBe(1);
    expect(withProgress(done, { goal: 3 }).streak).toBe(0);
    expect(withProgress(habit, { val: -4, goal: 0 })).toMatchObject({ val: 0, goal: 1, streak: 0 });
  });
  it('are suggested ready to use', () => {
    const suggestions = habitSuggestions('2027-01-07');
    expect(suggestions).toHaveLength(12);
    expect(new Set(suggestions.map(({ id }) => id)).size).toBe(12);
    // The first steps can be left and entered again: a picked one must still be the same.
    expect(habitSuggestions('2027-01-08').map(({ id }) => id)).toEqual(suggestions.map(({ id }) => id));
    expect(suggestions.every(({ since, val }) => since === '2027-01-07' && val === 0)).toBe(true);
  });
});

describe('midnight', () => {
  it('remembers six days of a habit', () => {
    const habit = newHabit(0, { val: 1, streak: 3, week: [1, 0, 0, 0, 0, 1] });
    const next = rollHabit(habit, 1);
    expect(next).toMatchObject({ val: 0, streak: 3, week: [0, 0, 0, 0, 1, 1] });
    expect(rollHabit(next, 2)).toMatchObject({ streak: 0, week: [0, 0, 1, 1, 0, 0] });
    expect(rollHabit(habit, 40).week).toEqual([0, 0, 0, 0, 0, 0]);
    expect(rollHabit(habit, 0)).toBe(habit);
    expect(doneOn(next, '2027-01-07', '2027-01-06')).toBe(true);
    expect(doneOn(next, '2027-01-07', '2027-01-04')).toBe(false);
    expect(doneOn(next, '2027-01-07', '2026-12-01')).toBe(false);
    expect(doneOn(habit, '2027-01-07', '2027-01-08')).toBe(false);
  });
  it('earns a day off with every full week and spends it on a missed day', () => {
    const progress = { xp: 1, xpToday: 5, maxLevel: 1, streak: 6, freezes: 0 };
    expect(rollProgress(progress, 0.5, 1)).toMatchObject({ streak: 7, freezes: 1 });
    expect(rollProgress({ ...progress, freezes: 1 }, 0, 1)).toMatchObject({ streak: 6, freezes: 0 });
    expect(rollProgress({ ...progress, freezes: 1 }, 0, 2)).toMatchObject({ streak: 0, freezes: 1 });
    expect(rollProgress(progress, 1, 0)).toBe(progress);
  });
  it('forgives the first missed day of a new planner', () => {
    const started = rollOver(state({ habits: [newHabit(0, { val: 1 })] }), '2027-01-08');
    expect(started).toMatchObject({ streak: 1, freezes: 1 });
    const missed = rollOver(started, '2027-01-09');
    expect(missed).toMatchObject({ streak: 1, freezes: 0 });
    expect(rollOver(missed, '2027-01-10').streak).toBe(0);
  });
  it('clears the day and keeps what was written', () => {
    const written = { ...blankDay(), text: 'Rain' };
    const before = state({
      habits: [newHabit(0, { val: 1 })],
      today: written,
      sleep: [null, null, null, null, null, null, [3, 11]]
    });
    const after = rollOver(before, '2027-01-08');
    expect(after).toMatchObject({ day: '2027-01-08', heat: { '2027-01-07': 1 }, moods: { '2027-01-07': written }, today: blankDay(), streak: 1 });
    expect(after.sleep.slice(-2)).toEqual([[3, 11], null]);
    expect(rollOver(after, '2027-01-07')).toBe(after);
    expect(rollOver(state(), '2027-01-08').moods).toEqual({});
  });
  it('opens the page another device has begun', () => {
    const page = { ...blankDay(), text: 'From the laptop' };
    const after = rollOver(state({ moods: { '2027-01-08': page } }), '2027-01-08');
    expect(after.today).toBe(page);
    expect(after.moods).toEqual({});
  });
  it('forgets nights after a week', () => {
    expect(rollSleep([null, null, null, null, null, null, [1, 2]], 9)).toEqual(Array(7).fill(null));
    const nights = [null];
    expect(rollSleep(nights, 0)).toBe(nights);
  });
});

describe('the weekly check-in', () => {
  const habits = [
    newHabit(0, { id: 'read', val: 1, week: [1, 1, 1, 1, 0, 1] }),
    newHabit(1, { id: 'swim', since: '2027-01-06', week: [0, 0, 0, 0, 0, 1] }),
    newHabit(2, { id: 'tomorrow', since: '2027-01-08' })
  ];
  it('tells what really happened since Monday', () => {
    const summary = weekSummary(state({ habits, doneTasks: { '2027-01-03': 9, '2027-01-04': 2, '2027-01-07': 1 } }), THURSDAY);
    expect(summary).toMatchObject({ monday: '2027-01-04', sunday: '2027-01-10', daysSoFar: 4, tasks: 3 });
    expect(summary.habits.map(({ days, share }) => [days, share])).toEqual([
      [[true, false, true, true], 0.75],
      [[true, false], 0.5],
      [[], 0]
    ]);
    expect(summary.average).toBeCloseTo(1.25 / 3);
    expect(weekSummary(state(), THURSDAY).average).toBeNull();
  });
  it('starts blank every Monday and keeps the goals in focus', () => {
    const reset = { week: '2026-12-28', well: 'Soup', word: 'Slow', closed: true, focus: ['g'] };
    expect(checkInOf({ reset }, THURSDAY)).toEqual({ week: '2027-01-04', focus: ['g'] });
    expect(checkInOf({ reset: { ...reset, week: '2027-01-04' } }, THURSDAY)).toMatchObject({ well: 'Soup', closed: true });
    expect(checkInOf({ reset: {} }, THURSDAY).focus).toEqual([]);
  });
  it('knows which habits were done on a day', () => {
    const planner = state({ habits });
    expect(habitsDoneOn(planner, '2027-01-07').map(({ id }) => id)).toEqual(['read']);
    expect(habitsDoneOn(planner, '2027-01-06').map(({ id }) => id)).toEqual(['read', 'swim']);
  });
  it('counts sleeps', () => {
    expect(sleepsUntil('2027-01-10', THURSDAY)).toBe(3);
    expect(weekOf('2027-01-10')).toBe('2027-01-04');
  });
});

it('an event without an end lasts an hour', () => {
  const event: PlanEvent = { id: 'a', date: '2027-01-07', title: '', c: '', s: 7 };
  expect([endOf(event), endOf({ ...event, e: 9.5 })]).toEqual([8, 9.5]);
});

describe('money', () => {
  const tx = [spend('2027-01-02', 10.1), spend('2027-01-02', 0.2), spend('2027-01-04', 5, 'fun'), spend('2026-12-30', 40), spend('2027-01-05', 1, 'gone')];
  const budgets = [
    { id: 'food', name: '', icon: '', max: 100, c: '' },
    { id: 'fun', name: '', icon: '', max: 0, c: '' }
  ];
  it('adds up a month', () => {
    expect(monthOfSpending(tx, budgets, '2027-01', THURSDAY)).toMatchObject({
      total: 16.3,
      budget: 100,
      left: 83.7,
      daysLeft: 25,
      perDay: 3.35,
      daysSoFar: 7,
      quietDays: 4,
      quietStreak: 2,
      byCategory: { food: 10.3, fun: 5, gone: 1 }
    });
    expect(monthOfSpending(tx, budgets, '2026-12', THURSDAY)).toMatchObject({ total: 40, daysLeft: 0, perDay: 0, daysSoFar: 31, quietStreak: 1 });
    expect(monthOfSpending(tx, [], '2027-02', THURSDAY)).toMatchObject({ total: 0, left: 0, daysSoFar: 0, quietDays: 0, quietStreak: 0 });
  });
  it('compares months', () => {
    const months = lastMonths(tx, THURSDAY, 3);
    expect(months).toEqual([
      { month: '2026-11', total: 0 },
      { month: '2026-12', total: 40 },
      { month: '2027-01', total: 16.3 }
    ]);
    expect(monthChange(months)).toBe(-59);
    expect(monthChange(months.slice(0, 2))).toBeNull();
    expect(monthChange([])).toBeNull();
    expect(monthOf(THURSDAY)).toBe('2027-01');
    expect(firstOfNextMonth(new Date(2027, 11, 5))).toBe('2028-01-01');
  });
  it('counts quiet days only after the first expense', () => {
    expect(quietDaysInARow([], '2027-01-07')).toBe(0);
    expect(quietDaysInARow(tx, '2027-01-09')).toBe(3);
    expect(quietDaysInARow([spend('2027-01-07', 1), spend('2027-02-01', 1)], '2027-01-07')).toBe(0);
  });
  it('is written the American way', () => {
    expect([money(1200, 'USD'), money(12.5, 'USD'), money(0, 'USD')]).toEqual(['$1,200', '$12.50', '$0']);
    expect([plural(1, 'day'), plural(2, 'day'), plural(0, 'glass', 'glasses')]).toEqual(['1 day', '2 days', '0 glasses']);
    expect([clamp(5, 0, 3), clamp(-1, 0, 3)]).toEqual([3, 0]);
  });
});

describe('sleep', () => {
  it('is told in clock times and hours', () => {
    expect([sleepClock(3), sleepClock(10.75)]).toEqual(['11 pm', '6:45 am']);
    expect([sleepLength([3, 10.75]), sleepLength([3, 11])]).toEqual(['7 h 45 min', '8 h']);
  });
  it('shows how steady the bedtime is once there are three nights', () => {
    expect(bedtimeSpread([[3, 11], null, [3, 10]])).toBeNull();
    expect(bedtimeSpread([[3, 11], [3, 10], [3, 9]])).toBe(0);
    expect(bedtimeSpread([[2, 11], [3, 10], [4, 9]])).toBe(49);
  });
  it('moves in quarter hours and stays a night', () => {
    expect(moveNight(null, 'bed', 2.1)).toEqual([2, 11]);
    expect(moveNight([3, 11], 'bed', 99)).toEqual([10, 11]);
    expect(moveNight([3, 11], 'bed', -2)).toEqual([0, 11]);
    expect(moveNight([3, 11], 'wake', 99)).toEqual([3, 16]);
    expect(moveNight([3, 11], 'wake', 0)).toEqual([3, 4]);
  });
});

describe('books and moods', () => {
  it('keep the shelf in the order the person gave it', () => {
    const book = (id: string, patch: Partial<Book>): Book => ({ id, title: id, author: '', c: '', art: 'sun', shelf: 'done', page: 10, pages: 10, stars: 0, ...patch });
    const books = [book('old', {}), book('new', { at: 5, done: '2027-01-02' }), book('want', { shelf: 'want', page: 0 })];
    expect(onShelf(books, 'done').map(({ id }) => id)).toEqual(['old', 'new']);
    expect(pagesRead(books)).toBe(20);
    expect([readIn(books, 2027), readIn(books, 2026)]).toEqual([1, 0]);
  });
  it('put a book at a place of a shelf and leave the other shelves alone', () => {
    const book = (id: string, shelf: Book['shelf']): Book => ({ id, title: id, author: '', c: '', art: 'sun', shelf, page: 0, pages: 10, stars: 0 });
    const books = [book('n1', 'now'), book('w1', 'want'), book('n2', 'now'), book('w2', 'want'), book('w3', 'want')];
    const after = (id: string, shelf: Book['shelf'], index: number) => {
      const moved = shelved(books, { ...books.find((one) => one.id === id)!, shelf }, index);
      return (['now', 'want', 'done'] as const).map((one) => onShelf(moved, one).map((kept) => kept.id).join(' '));
    };
    expect(after('n1', 'want', 0)).toEqual(['n2', 'n1 w1 w2 w3', '']);
    expect(after('n1', 'want', 2)).toEqual(['n2', 'w1 w2 n1 w3', '']);
    expect(after('n1', 'want', 99)).toEqual(['n2', 'w1 w2 w3 n1', '']);
    expect(after('n1', 'done', 0)).toEqual(['n2', 'w1 w2 w3', 'n1']);
    expect(after('w3', 'want', 0)).toEqual(['n1 n2', 'w3 w1 w2', '']);
    expect(after('w1', 'want', 1)).toEqual(['n1 n2', 'w2 w1 w3', '']);
    expect(shelved([], book('first', 'now'), 3).map(({ id }) => id)).toEqual(['first']);
  });
  it('sum up a month of moods', () => {
    const days = journalDays(state({ moods: { '2027-01-01': { ...blankDay(), mood: 4 }, '2027-01-02': { ...blankDay(), text: 'x' }, '2026-12-01': { ...blankDay(), mood: 0 } }, today: { ...blankDay(), mood: 1 } }));
    expect(monthOfMoods(days, '2027-01')).toEqual({ entries: 3, average: 3, lovely: 1 });
    expect(monthOfMoods(days, '2027-02')).toEqual({ entries: 0, average: null, lovely: 0 });
    const planner = state();
    expect(journalDays(planner)).toBe(planner.moods);
  });
});

describe('life areas', () => {
  it('count habits, goals that moved and money that was looked after', () => {
    const planner = state({
      habits: [newHabit(0, { area: 'body', week: [1, 1, 1, 0, 0, 0] })],
      tx: [spend('2027-01-06', 3)]
    });
    const week = (area: Parameters<typeof areaWeek>[1]) => areaWeek(planner, area, THURSDAY, [{ id: 'g', title: '', why: '', share: 0.1, area: 'growth', moved: '2027-01-05' }]);
    expect(week('body')).toBe(0.5);
    expect(week('social')).toBeNull();
    expect(week('growth')).toBe(0.2);
    expect(week('money')).toBe(0.15);
    expect(week('home')).toBeNull();
  });
});
