import { describe, expect, it } from 'vitest';
import { blankState } from '../domain/blank';
import { newHabit } from '../domain/habits';
import { seeded } from '../domain/misc';
import { rollOver } from '../domain/roll';
import { sampleState } from '../domain/sample';
import type { State } from '../domain/types';
import { shuffled } from '../../../../test/random-texts';
import { keyOf, type Entry } from './entries';
import { assemble, blankRecords, draftsOf, keepUnchanged, rememberItem } from './records';
import type { Rec } from './rec';

const at = (iso: string) => new Date(iso);
const MONDAY = at('2027-01-04T09:00');

/** The records of one device: what `book.ts` keeps, without an engine. Of two devices' records the one written later wins. */
class Replica {
  static #writes = 0;
  readonly entries = new Map<string, Entry>();
  constructor(readonly now: () => Date) {
    for (const rec of blankRecords(now())) this.entries.set(keyOf(rec), { rec });
  }
  state(): State {
    return assemble(this.entries, this.now());
  }
  edit(previous: State, next: State): string[] {
    return draftsOf(previous, next, this.entries).map((draft) => {
      const rec: Rec = { k: draft.k, id: draft.id, u: ++Replica.#writes, ...(draft.d ? { d: draft.d } : { x: true as const }) };
      if (draft.d && draft.item) rememberItem(rec, draft.item);
      this.entries.set(keyOf(rec), { rec });
      return keyOf(rec);
    });
  }
  /** Everything a person wrote here or that came from another device. */
  written(): Entry[] {
    return [...this.entries.values()].filter(({ rec }) => rec.u > 0);
  }
  merge(entries: Entry[]): void {
    for (const entry of entries) if (entry.rec.u > (this.entries.get(keyOf(entry.rec))?.rec.u ?? -1)) this.entries.set(keyOf(entry.rec), entry);
  }
}

/** One device without a server: edits go in, time passes, and the planner is put together again. */
function device(start = MONDAY) {
  let now = start;
  const replica = new Replica(() => now);
  const self = {
    replica,
    state: replica.state(),
    moveTo: (iso: string) => {
      now = at(iso);
      self.state = replica.state();
    },
    set: (patch: Partial<State> | ((state: State) => Partial<State>)) => {
      const next = { ...self.state, ...(typeof patch === 'function' ? patch(self.state) : patch) };
      const keys = replica.edit(self.state, next);
      self.state = next;
      return keys;
    },
    finish: (id: string) => self.set((state) => ({ habits: state.habits.map((habit) => (habit.id === id ? { ...habit, val: habit.goal, streak: habit.streak + 1 } : habit)) }))
  };
  return self;
}
const habit = (id: string) => newHabit(0, { id, name: id });

describe('cutting a planner into records', () => {
  it('starts as a blank planner and sends nothing for it', () => {
    const { replica, state } = device();
    expect(state).toEqual(blankState(MONDAY));
    expect(replica.written()).toEqual([]);
  });

  it('puts Aria’s whole planner together again', () => {
    const one = device();
    const sample = sampleState(MONDAY);
    one.set(sample);
    expect(one.replica.state()).toEqual(sample);
    expect(keepUnchanged(one.state, one.replica.state())).toBe(one.state);
  });

  it('sends only what an edit touched', () => {
    const one = device();
    one.set({ habits: [habit('read'), habit('swim')], board: [{ id: 'n', x: 3, y: 30, w: 20, r: 0, cap: 'Soup' }] });
    expect(one.finish('read')).toEqual(['habits/read']);
    expect(one.set({ name: 'Aria' })).toEqual(['doc/profile']);
    expect(one.set((state) => ({ today: { ...state.today, text: 'Rain' } }))).toEqual(['moods/2027-01-04']);
    expect(one.set((state) => ({ budgets: state.budgets.map((b) => (b.id === 'food' ? { ...b, max: 300 } : b)) }))).toEqual(['budgets/food']);
    expect(one.set({ trip: { t: 'Kyoto', date: '2027-04-01' } })).toEqual(['doc/trip']);
    expect(one.set({ trip: null })).toEqual(['doc/trip']);
    expect(one.set({ board: [] })).toEqual(['board/n']);
    expect(one.set((state) => ({ habits: [...state.habits] }))).toEqual([]);
    expect(one.replica.state()).toEqual(one.state);
  });

  it('moves one item with one record', () => {
    const one = device();
    one.set({ board: ['a', 'b', 'c', 'd'].map((id) => ({ id, x: 0, y: 0, w: 10, r: 0 })) });
    const [a, b, c, d] = one.state.board;
    expect(one.set({ board: [b!, c!, d!, a!] })).toEqual(['board/a']);
    expect(one.replica.state().board.map((pin) => pin.id)).toEqual(['b', 'c', 'd', 'a']);
  });

  it('empties a planner completely when a person starts over', () => {
    const one = device();
    one.set(sampleState(MONDAY));
    one.moveTo('2027-01-05T09:00');
    one.set(blankState(at('2027-01-05T09:00')));
    expect(one.replica.state()).toEqual(blankState(at('2027-01-05T09:00')));
  });

  it('does not write an item again that another device removed while its list was edited', () => {
    const one = device();
    one.set({ habits: [habit('read'), habit('swim')] });
    one.replica.entries.delete('habits/swim');
    expect(one.finish('read')).toEqual(['habits/read']);
    expect(one.replica.state().habits.map(({ id }) => id)).toEqual(['read']);
  });

  it('leaves records alone that it cannot read', () => {
    const one = device();
    const broken: Entry = { rec: { k: 'tx', id: 'odd', u: 5, d: { name: 'No amount and no day' } } };
    const future: Entry = { rec: { k: 'doc', id: 'from-a-newer-version', u: 5, d: { a: 1 } } };
    one.replica.merge([broken, future, { rec: { k: 'moods', id: 'someday', u: 5, d: {} } }]);
    one.state = one.replica.state();
    expect(one.set({ tx: [{ id: 'soup', date: '2027-01-04', cat: 'food', name: 'Soup', amt: 3 }] })).toEqual(['tx/soup']);
    expect(one.replica.entries.get('tx/odd')).toBe(broken);
    expect(one.replica.entries.get('doc/from-a-newer-version')).toBe(future);
    expect(one.replica.state().tx).toHaveLength(1);
  });
});

describe('money', () => {
  const account = { id: 'card', name: '', kind: 'card', currency: 'MDL', aside: false } as const;
  const check = { id: 'c1', date: '2027-01-04', at: 5, kind: 'check', account: 'card', sum: 100, rate: 0.05 } as const;

  it('writes an account, its moves and the person’s rates as records of their own', () => {
    const one = device();
    expect(one.set({ accounts: [account], moves: [check] })).toEqual(['accounts/card', 'moves/c1']);
    expect(one.set((state) => ({ moves: [...state.moves, { id: 'm1', date: '2027-01-04', at: 6, kind: 'transfer', from: 'card', to: 'cash', out: 10, in: 0.5 }] }))).toEqual(['moves/m1']);
    expect(one.set({ rates: { 'USD/MDL': 20 } })).toEqual(['doc/rates']);
    expect(one.replica.state()).toEqual(one.state);
    expect(one.set({ rates: {} })).toEqual(['doc/rates']);
    expect(one.replica.state().rates).toEqual({});
  });

  it('reads what is broken without a wrong sum, and leaves it where it is', () => {
    const one = device();
    const at = { date: '2027-01-04', at: 1 };
    const records = {
      accounts: { ok: { name: 7, kind: 'vault', currency: 'MDL', aside: 'yes', closed: 'soon' }, 'a-new-currency': { name: 'x', kind: 'card', currency: 'XAU' }, nothing: {} },
      moves: {
        ok: { ...at, kind: 'check', account: 'ok', sum: '12.5', rate: -1 },
        'no-sum': { ...at, kind: 'check', account: 'ok', sum: 'much' },
        'no-day': { kind: 'check', account: 'ok', sum: 1 },
        'no-account': { ...at, kind: 'income', amt: 1 },
        'half-a-transfer': { ...at, kind: 'transfer', from: 'ok', to: 'b', out: 1 },
        'a-new-kind': { ...at, kind: 'loan', account: 'ok', sum: 1 }
      },
      tx: { soup: { ...at, cat: 'food', name: 'Soup', amt: 3, account: 'ok', own: null }, tea: { date: '2027-01-04', cat: 'food', name: 'Tea', amt: 2, account: 'ok', own: 40 } },
      budgets: { food: { name: 'Food', max: 300, since: { '2026-12': 200, '2027-13': 1, '2027-01': 'much', '2027-02': -1 } }, fun: { name: 'Fun', max: 5, since: 'often' } },
      doc: { rates: { 'USD/MDL': 20, 'USD/USD': 1, 'USD/EUR': 0, nonsense: 3 } }
    };
    one.replica.merge(Object.entries(records).flatMap(([k, rows]) => Object.entries(rows).map(([id, d]): Entry => ({ rec: { k, id, u: 5, d } }))));
    one.state = one.replica.state();
    expect(one.state.accounts).toEqual([{ id: 'ok', name: '7', kind: 'card', currency: 'MDL', aside: false }]);
    expect(one.state.moves).toEqual([{ ...at, id: 'ok', kind: 'check', account: 'ok', sum: 12.5 }]);
    expect(one.state.tx.find(({ id }) => id === 'soup')).toEqual({ ...at, id: 'soup', cat: 'food', name: 'Soup', amt: 3 });
    expect(one.state.tx.find(({ id }) => id === 'tea')).toMatchObject({ account: 'ok', own: 40 });
    expect(one.state.budgets.find(({ id }) => id === 'food')!.since).toEqual({ '2026-12': 200 });
    expect(one.state.budgets.find(({ id }) => id === 'fun')).not.toHaveProperty('since');
    expect(one.state.rates).toEqual({ 'USD/MDL': 20 });
    expect(one.set({ accounts: [...one.state.accounts, account], moves: [...one.state.moves, check] })).toEqual(expect.arrayContaining(['accounts/card', 'moves/c1']));
    expect(one.replica.entries.has('moves/a-new-kind') && one.replica.entries.has('accounts/a-new-currency')).toBe(true);
  });
});

describe('midnight', () => {
  it('is worked out, never written down', () => {
    const one = device();
    one.set({ habits: [habit('read')] });
    one.finish('read');
    const written = one.replica.written().length;
    one.moveTo('2027-01-05T00:01');
    expect(one.state).toMatchObject({ day: '2027-01-05', streak: 1, heat: { '2027-01-04': 1 } });
    expect(one.state.habits[0]).toMatchObject({ val: 0, streak: 1, week: [0, 0, 0, 0, 0, 1] });
    expect(one.replica.written()).toHaveLength(written);
  });

  it('agrees with the planner’s own midnight', () => {
    const one = device();
    one.set(sampleState(MONDAY));
    one.set((state) => ({ sleep: [...state.sleep.slice(0, 6), [2, 10]], today: { ...state.today, mood: 3, text: 'Good' } }));
    one.finish('cook');
    const before = one.state;
    one.moveTo('2027-01-05T07:00');
    expect(one.state).toEqual(rollOver(before, '2027-01-05'));
  });

  it('still counts an evening that arrives late, after this device began the new day', () => {
    const laptop = device();
    laptop.set({ habits: [habit('read')], streak: 9, freezes: 0 });
    const phone = device();
    phone.replica.merge(laptop.replica.written());
    phone.moveTo('2027-01-04T22:00');
    phone.finish('read');

    laptop.moveTo('2027-01-05T08:00');
    expect(laptop.state.streak).toBe(0);
    laptop.set({ name: 'Aria' });
    laptop.replica.merge(phone.replica.written());
    laptop.state = laptop.replica.state();
    expect(laptop.state).toMatchObject({ streak: 10, heat: { '2027-01-04': 1 } });
    expect(laptop.state.habits[0]).toMatchObject({ val: 0, week: [0, 0, 0, 0, 0, 1] });
  });

  it('uses days off for missed days, or keeps them when there are not enough', () => {
    const one = device();
    one.set({ habits: [habit('read')], streak: 5, freezes: 2 });
    one.finish('read');
    one.moveTo('2027-01-07T09:00');
    expect(one.state).toMatchObject({ streak: 6, freezes: 0 });
    one.moveTo('2027-01-08T09:00');
    expect(one.state).toMatchObject({ streak: 0, freezes: 2 });
  });

  it('gives every new planner one day off, on all its devices', () => {
    const one = device();
    one.set({ habits: [habit('read')] });
    one.finish('read');
    const other = device(at('2027-01-06T09:00'));
    other.replica.merge(one.replica.written());
    one.moveTo('2027-01-06T09:00');
    expect(one.state).toMatchObject({ streak: 1, freezes: 0 });
    expect(other.replica.state()).toMatchObject({ streak: 1, freezes: 0 });
  });

  it('settles the streak before the habits forget, and keeps counting for months', () => {
    const one = device();
    one.set({ habits: [habit('read')] });
    for (let day = 0; day < 60; day++) {
      const date = new Date(2027, 0, 4 + day, 9);
      one.moveTo(date.toISOString());
      expect(one.state.streak).toBe(day);
      one.finish('read');
    }
    expect(Object.keys(one.replica.state().heat)).toHaveLength(59);
    expect(one.replica.state().freezes).toBe(9); // the one of a new planner and eight full weeks
  });

  it('does not lose the streak with a deleted habit', () => {
    const one = device();
    one.set({ habits: [habit('read'), habit('swim')] });
    one.finish('read');
    one.moveTo('2027-01-05T09:00');
    one.set((state) => ({ habits: state.habits.filter((h) => h.id === 'swim') }));
    expect(one.replica.state()).toMatchObject({ streak: 1, heat: { '2027-01-04': 0.5 } });
  });

  it('follows a device that is a day ahead, and ignores a broken clock', () => {
    const here = device(at('2027-01-04T20:00'));
    const ahead = device(at('2027-01-05T08:00'));
    ahead.set({ habits: [habit('read')] });
    here.replica.merge(ahead.replica.written());
    expect(here.replica.state().day).toBe('2027-01-05');

    const broken = device(at('2031-01-01T08:00'));
    broken.set({ habits: [habit('swim')] });
    const other = device();
    other.replica.merge(broken.replica.written());
    other.state = other.replica.state();
    expect(other.state.day).toBe('2027-01-04');
    other.finish('swim');
    expect(other.replica.entries.get('doc/progress')?.rec.d).toMatchObject({ day: '2027-01-04' });
    expect(other.replica.state().habits[0]).toMatchObject({ val: 1 });
  });
});

describe('drawing only what changed', () => {
  it('keeps every object that is still the same', () => {
    const one = device();
    one.set(sampleState(MONDAY));
    const other = device();
    other.replica.merge(one.replica.written());
    const before = other.replica.state();
    one.set((state) => ({ board: state.board.map((pin, index) => (index ? pin : { ...pin, cap: 'New' })) }));
    other.replica.merge(one.replica.written());
    const after = keepUnchanged(before, other.replica.state());
    expect(after.habits).toBe(before.habits);
    expect(after.moods).toBe(before.moods);
    expect(after.board[1]).toBe(before.board[1]);
    expect(after.board[0]!.cap).toBe('New');
    expect(keepUnchanged(after, other.replica.state())).toBe(after);
  });
});

describe('the same records', () => {
  it('make the same planner everywhere, whatever order they arrive in', () => {
    const one = device();
    one.set(sampleState(MONDAY));
    const entries = one.replica.written();
    const random = seeded(3);
    for (let round = 0; round < 10; round++) {
      const map = new Map(shuffled(entries, random).map((entry) => [keyOf(entry.rec), entry]));
      expect(assemble(map, MONDAY)).toEqual(one.state);
    }
  });
});

describe('a streak from a damaged record', () => {
  it('that began long ago is over, and costs no walk through a thousand years', () => {
    const { replica } = device();
    const rec: Rec = { k: 'doc', id: 'progress', u: 9_000, d: { day: '1000-01-01', streak: 12, freezes: 2 } };
    replica.merge([{ rec }]);
    const from = performance.now();
    const state = replica.state();
    expect(performance.now() - from).toBeLessThan(100);
    expect(state).toMatchObject({ streak: 0, freezes: 2 });
  });
});
