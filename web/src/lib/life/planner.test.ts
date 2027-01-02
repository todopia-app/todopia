import { describe, expect, it, vi } from 'vitest';
import { blankState } from './domain/blank';
import { dayOf } from './domain/dates';
import { newHabit } from './domain/habits';
import type { Book, State } from './domain/types';
import type { PlanGoal } from './plan';
import { Planner, type ToastMessage } from './planner.svelte';
import { ENGLISH_PLANNER } from './words/en/speech';
import { MemoryPlan } from '../../../test/memory-plan.svelte';

const at = (iso: string) => new Date(iso);
function open(patch: Partial<State> = {}, now = at('2027-01-04T10:00')) {
  let time = now;
  const plan = new MemoryPlan(dayOf(now));
  const p = new Planner({ initial: { ...blankState(now), ...patch }, now: () => time, plan, speech: ENGLISH_PLANNER });
  const toasts: ToastMessage[] = [];
  p.on('toast', (toast) => toasts.push(toast));
  return { p, plan, toasts, moveTo: (iso: string) => (time = at(iso)) };
}
/** So that the first keepsake does not mix into tests about something else. */
const known = { keepsakes: { 'first-pot': '2027-01-01', 'last-page': '2027-01-01', uphill: '2027-01-01', harvest: '2027-01-01', 'eight-glasses': '2027-01-01' } };
const reading = { habits: [newHabit(0, { id: 'read', goal: 2 })], ...known };

describe('finishing a habit', () => {
  it('counts for the row, and no longer when it is undone', () => {
    const { p } = open(reading);
    p.setHabit('read', { val: 1 });
    p.setHabit('read', { val: 2 });
    p.setHabit('read', { val: 3 });
    p.setHabit('read', { val: 0 });
    expect(p.s.habits[0]?.streak).toBe(0);
    p.setHabit('unknown', { val: 1 });
  });

  it('is celebrated when it was the last one', () => {
    const { p, toasts } = open(reading);
    p.setHabit('read', { val: 2 });
    expect(toasts.map(({ title }) => title)).toEqual(['1 of 1 today']);
  });

});

describe('a new day', () => {
  it('is noticed by the clock and is not reported as an edit', () => {
    const { p, moveTo } = open(reading);
    p.setHabit('read', { val: 2 });
    const seen = vi.fn();
    const stop = p.subscribe((_next, _previous, origin) => seen(origin));
    moveTo('2027-01-05T00:01');
    p.tick();
    p.tick();
    expect(seen.mock.calls).toEqual([['clock']]);
    expect(p.s.heat).toEqual({ '2027-01-04': 1 });
    expect(p.s.habits[0]?.val).toBe(0);
    p.adopt({ ...p.s, name: 'Aria' });
    expect(seen).toHaveBeenLastCalledWith('sync');
    stop();
    p.set({ name: 'Noor' });
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

describe('lists', () => {
  const board = ['a', 'b', 'c'].map((id) => ({ id, x: 0, y: 0, w: 20, r: 0, cap: id }));
  const ids = (p: Planner) => p.s.board.map(({ id }) => id).join('');

  it('replace what changes and keep the rest', () => {
    const { p } = open({ board });
    p.upd('board', 'b', { cap: 'B' });
    p.upd('board', 'c', ({ cap = '' }) => ({ cap: cap + cap }));
    expect(p.s.board.map(({ cap }) => cap)).toEqual(['a', 'B', 'cc']);
    expect(p.s.board[0]).toBe(board[0]);
    p.add('board', { ...board[0]!, id: 'x' }, 'first');
    expect(ids(p)).toBe('xabc');
  });

  it('bring a removed item back to its place, once', () => {
    const { p, toasts } = open({ board });
    p.removeWithUndo('board', 'b', 'Pin removed');
    expect(ids(p)).toBe('ac');
    expect(toasts[0]).toMatchObject({ title: 'Pin removed', action: { label: 'Undo' } });
    toasts[0]!.action!.run();
    toasts[0]!.action!.run();
    expect(ids(p)).toBe('abc');
    p.removeWithUndo('board', 'unknown');
    expect(toasts).toHaveLength(1);
  });
});

describe('water', () => {
  it('is poured into the water habit, up to four glasses more than planned', () => {
    const { p } = open({ habits: [newHabit(0, { id: 'mine', unit: 'glasses', goal: 2 })], ...known });
    const pour = vi.fn();
    p.on('pour', pour);
    p.pour();
    p.pour(9);
    expect(p.s.habits[0]!.val).toBe(6);
    p.pour(-1);
    expect(p.s.habits[0]!.val).toBe(5);
    expect(pour).toHaveBeenCalledTimes(2);
    open().p.pour();
  });
});

describe('finished tasks of todopia', () => {
  const [SUNDAY, MONDAY] = ['2027-01-03', '2027-01-04'];

  it('are counted wherever they were ticked, and no longer when they are opened again', () => {
    const { p } = open(known);
    p.countTasks({ [MONDAY]: 2 });
    expect(p.s).toMatchObject({ doneTasks: { [MONDAY]: 2 } });
    p.countTasks({ [MONDAY]: 1 });
    expect(p.s).toMatchObject({ doneTasks: { [MONDAY]: 1 } });
    p.countTasks({});
    expect(p.s).toMatchObject({ doneTasks: { [MONDAY]: 0 } });
  });

  it('of another day than the one on this clock are not taken for none', () => {
    // A device further east is a day ahead already, and this one shows its day.
    const { p } = open({ ...known, day: '2027-01-05', doneTasks: { '2027-01-05': 3 } });
    const before = p.s;
    p.countTasks({ [MONDAY]: 0 });
    expect(p.s.doneTasks).toEqual(before.doneTasks);
  });

  it('are written down by a count, once, and nothing is for nothing', () => {
    const { p } = open(known);
    const before = p.s;
    p.countTasks({});
    expect(p.s).toBe(before);
    const origins: string[] = [];
    p.subscribe((_next, _previous, origin) => origins.push(origin));
    p.countTasks({ [MONDAY]: 2 });
    expect(origins).toEqual(['count']);
  });

  it('of a day that is over only gain: the trash and the archive take nothing back', () => {
    const { p } = open({ ...known, doneTasks: { [SUNDAY]: 3 } });
    p.countTasks({ [SUNDAY]: 1 });
    expect(p.s).toMatchObject({ doneTasks: { [SUNDAY]: 3 } });
    p.countTasks({ [SUNDAY]: 5 });
    expect(p.s).toMatchObject({ doneTasks: { [SUNDAY]: 5 } });
  });

  it('are not counted by a planner that may only be read', () => {
    const { p } = open(known);
    p.locked = true;
    p.countTasks({ [MONDAY]: 2 });
    expect(p.s).toMatchObject({ doneTasks: {} });
  });
});

describe('the journal', () => {
  it('thanks for the first mood of a day', () => {
    const { p, toasts } = open();
    p.setMood(3);
    p.setMood(0);
    p.writeToday({ text: 'Rain' });
    expect(p.s.today).toMatchObject({ mood: 0, checked: true, text: 'Rain' });
    expect(toasts).toHaveLength(1);
  });

  it('counts the weekly check-in once a week', () => {
    const { p, moveTo } = open();
    p.writeCheckIn({ well: 'Soup' });
    p.finishCheckIn();
    p.finishCheckIn();
    expect(p.s).toMatchObject({ counters: { checkIns: 1 }, reset: { week: '2027-01-04', well: 'Soup', closed: true } });
    moveTo('2027-01-11T10:00');
    p.tick();
    p.finishCheckIn();
    expect(p.s).toMatchObject({ counters: { checkIns: 2 }, reset: { week: '2027-01-11' } });
    expect(p.s.reset.well).toBeUndefined();
  });

  it('counts a minute of breathing', () => {
    const { p } = open();
    p.finishBreath();
    expect(p.s).toMatchObject({ counters: { breaths: 1 } });
  });
});

describe('goals', () => {
  const goal = (share: number): PlanGoal => ({ id: 'g', title: 'Swim', why: '', share });
  it('are celebrated when they are reached here, not when they were reached before', () => {
    const { p, toasts } = open(known);
    p.noticeGoals([goal(1)]);
    expect(toasts).toEqual([]);
    p.noticeGoals([goal(0.9)]);
    p.noticeGoals([goal(1)]);
    expect(toasts).toMatchObject([{ title: 'Goal reached', text: 'Swim' }]);
    p.noticeGoals([goal(1)]);
    expect(toasts).toHaveLength(1);
  });
  it('win a keepsake that is no step of its own: ⌘Z takes back the tick that moved the goal', () => {
    const { p, toasts } = open();
    p.noticeGoals([goal(0)]);
    const origins: string[] = [];
    p.subscribe((_next, _previous, origin) => void origins.push(origin));
    p.noticeGoals([goal(0.5)]);
    expect(Object.keys(p.s.keepsakes)).not.toEqual([]);
    expect(toasts).toHaveLength(1);
    expect(origins).toEqual(['count']);
  });
});

describe('books', () => {
  const book: Book = { id: 'b', title: 'Emma', author: '', c: '', art: 'sun', shelf: 'want', page: 0, pages: 100, stars: 0 };
  it('move between shelves with their pages', () => {
    const { p, toasts } = open({ books: [book], ...known });
    p.turnPage('b', 0);
    expect(p.s.books[0]!.shelf).toBe('want');
    p.turnPage('b', 40.4);
    expect(p.s.books[0]).toMatchObject({ shelf: 'now', page: 40 });
    p.turnPage('b', 400);
    expect(p.s.books[0]).toMatchObject({ shelf: 'done', page: 100, done: '2027-01-04' });
    expect(toasts[0]!.text).toBe('You finished Emma.');
    p.turnPage('b', 90);
    expect(p.s.books[0]).toMatchObject({ shelf: 'now', page: 90 });
    expect(p.s.books[0]).not.toHaveProperty('done');
    p.putOnShelf('b', 'done');
    p.putOnShelf('b', 'want');
    expect(p.s.books[0]).toMatchObject({ shelf: 'want', page: 0 });
    p.putOnShelf('b', 'now');
    p.putOnShelf('unknown', 'done');
    p.turnPage('unknown', 1);
  });

  it('stand where they are put; a new page leaves them there', () => {
    const books = ['a', 'b', 'c'].map((id) => ({ ...book, id, title: id }));
    const { p } = open({ books, ...known });
    const ids = (shelf: Book['shelf']) => p.s.books.filter((one) => one.shelf === shelf).map(({ id }) => id).join('');
    p.putOnShelf('a', 'want', 2);
    expect(ids('want')).toBe('bca');
    p.putOnShelf('a', 'want', 1);
    expect(ids('want')).toBe('bac');
    p.turnPage('c', 10);
    p.putOnShelf('b', 'now', 1);
    expect([ids('now'), ids('want')]).toEqual(['cb', 'a']);
    p.turnPage('b', 20);
    expect(ids('now')).toBe('cb');
    p.turnPage('a', 5);
    expect(ids('now')).toBe('acb');
  });
});

describe('a book of the person\'s own', () => {
  const own = (more: Partial<Book> = {}): Book => ({ id: 'b', title: 'Walden', author: '', c: '#000', art: 'hill', shelf: 'want', page: 0, pages: 100, stars: 0, file: { id: 'f', type: 'epub', size: 1, name: 'w.epub' }, ...more });
  const other = own({ id: 'x', shelf: 'now' });
  it('keeps the place it is read to, and nobody takes that back', () => {
    const { p } = open({ books: [other, own()], ...known });
    const heard: string[] = [];
    p.subscribe((_next, _was, origin) => heard.push(origin));
    p.readTo('b', { page: 12, s: 3, o: 40 });
    expect(p.s.books.map(({ id }) => id)).toEqual(['b', 'x']);
    expect(p.s.books[0]).toMatchObject({ shelf: 'now', page: 12, spot: { s: 3, o: 40, p: 12 } });
    p.readTo('b', { page: 12, s: 3, o: 40 });
    expect(heard).toEqual(['reading']);
  });
  it('is not finished by its last page, nor begun again once it was finished', () => {
    const { p } = open({ books: [own({ shelf: 'now' })], ...known });
    p.readTo('b', { page: 100, s: 9, o: 0 });
    expect(p.s.books[0]).toMatchObject({ shelf: 'now', page: 99 });
    p.putOnShelf('b', 'done');
    p.readTo('b', { page: 3, s: 1, o: 5 });
    expect(p.s.books[0]).toMatchObject({ shelf: 'done', page: 100, spot: { s: 1, o: 5, p: 100 } });
  });
  it('goes with its marks and comes back with them; those of other books stay', () => {
    const { p, toasts } = open({ books: [other, own()], ...known });
    p.addMark({ book: 'b', s: 1, o: 2, e: 5, text: 'a word', c: 'blue', p: 3 });
    p.addMark({ book: 'x', s: 0, o: 0, text: 'here', p: 1 });
    p.removeBook('b', 'Gone');
    expect([p.s.books.length, p.s.marks.map(({ book }) => book)]).toEqual([1, ['x']]);
    toasts[0]!.action!.run();
    expect([p.s.books.length, p.s.marks.length]).toEqual([2, 2]);
  });
  it('is not written by a planner that may only be read', () => {
    const { p } = open({ books: [own()] });
    p.locked = true;
    p.readTo('b', { page: 12, s: 3, o: 40 });
    expect(p.s.books[0]).toEqual(own());
  });
});

describe('jotting down', () => {
  it('puts everything into its place', () => {
    const { p, plan, toasts } = open();
    p.addJots([
      { kind: 'task', title: 'Call' },
      { kind: 'expense', title: 'Coffee', amount: 4, category: 'food' },
      { kind: 'habit', title: 'Ten pages' },
      { kind: 'note', title: 'x'.repeat(50) },
      { kind: 'event', title: 'Swim', date: '2027-01-05', start: 7 },
      { kind: 'event', title: 'Birthday', date: '2027-01-06' }
    ]);
    expect(p.s).toMatchObject({
      tx: [{ name: 'Coffee', amt: 4, cat: 'food', date: '2027-01-04' }],
      habits: [{ name: 'Ten pages', since: '2027-01-04' }],
      counters: { expenses: 1 }
    });
    expect(plan.three.map(({ t }) => t)).toEqual(['Call']);
    expect(plan.notes).toMatchObject([{ title: 'x'.repeat(50), text: '' }]);
    expect(plan.on('2027-01-05')).toMatchObject([{ title: 'Swim', s: 7, e: 8 }]);
    expect(plan.on('2027-01-06')).toMatchObject([{ title: 'Birthday', allDay: true }]);
    p.addJots([{ kind: 'task', title: 'One more' }]);
    p.addJots([]);
    expect(toasts.map(({ title }) => title)).toEqual(['6 things found their place', 'Found its place']);
  });
});

describe('keepsakes', () => {
  it('are won by a change, with the real day, and told once', () => {
    const { p, toasts } = open({ habits: [newHabit(0, { id: 'read' })] });
    p.setHabit('read', { val: 1 });
    p.setHabit('read', { val: 0 });
    p.setHabit('read', { val: 1 });
    expect(p.s.keepsakes).toEqual({ 'first-pot': '2027-01-04' });
    expect(toasts.filter(({ title }) => title === 'A keepsake: First pot')).toHaveLength(1);
    p.set({ streak: 100 });
    expect(toasts.at(-1)!.title).toBe('2 new keepsakes');
    expect(toasts.at(-1)!.text).toBe('They are on your shelf.');
  });
});

describe('a locked planner', () => {
  it('can be read and brought up to date, but not changed', () => {
    const { p } = open(reading);
    p.locked = true;
    p.setHabit('read', { val: 2 });
    p.addExpense({ cat: 'food', name: 'Soup', amt: 3 });
    expect(p.locked).toBe(true);
    expect(p.s).toMatchObject({ tx: [], habits: [{ val: 0 }] });
    p.adopt({ ...p.s, name: 'Aria' });
    expect(p.s.name).toBe('Aria');
  });
});

describe('photos', () => {
  it('are refused by a planner that keeps none', async () => {
    const { p } = open();
    await expect(p.photos.add(new Blob())).rejects.toThrow();
    await expect(p.photos.addFrom('https://example.com/a.png')).rejects.toThrow();
    expect(await p.photos.url('x')).toBeNull();
  });
});
