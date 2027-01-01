import { describe, expect, it } from 'vitest';
import { accountsAt, accountsNow, beginsAside, isMistake, isOpen, isUntouched, myMoney, unwrittenSpending, worthOf } from './accounts';
import { blankState } from './blank';
import type { CurrencyId } from './currencies';
import type { Market, RatesKnown } from './rates';
import { monthOfSpending, UNWRITTEN } from './spending';
import type { Account, Move, Spend, State } from './types';

const TODAY = '2027-01-20';
const MARKET: Market = { base: 'USD', date: '2027-01-20', rates: { USD: 1, EUR: 0.8, MDL: 20, JPY: 150 } };
const RATES: RatesKnown = { own: {}, market: MARKET };

const account = (id: string, patch: Partial<Account> = {}): Account => ({ id, name: id, kind: 'card', currency: 'USD', aside: false, ...patch });
let count = 0;
const base = (date: string, at: number) => ({ id: `r${String(++count).padStart(4, '0')}`, date, at });
const check = (account: string, date: string, at: number, sum: number, more: { id?: string; rate?: number } = {}): Move => ({ ...base(date, at), kind: 'check', account, sum, ...more });
const income = (account: string, date: string, at: number, amt: number): Move => ({ ...base(date, at), kind: 'income', account, amt, name: 'Salary' });
const transfer = (from: string, to: string, date: string, at: number, out: number, into = out): Move => ({ ...base(date, at), kind: 'transfer', from, to, out, in: into });
const spend = (account: string, date: string, at: number, own: number, amt = own): Spend => ({ ...base(date, at), cat: 'food', name: 'Bread', amt, account, own });

const now = (patch: Partial<State>, today = TODAY) => accountsNow({ ...blankState(new Date(2027, 0, 20)), accounts: [account('card')], ...patch }, today);
const balance = (patch: Partial<State>, today = TODAY) => now(patch, today)[0]!.balance;
const lines = (patch: Partial<State>) => now(patch)[0]!.entries.map(({ kind, amount }) => `${kind} ${amount}`);

describe('a balance', () => {
  it('is the last check and what was written down after it', () => {
    const moves = [check('card', '2027-01-10', 100, 500), income('card', '2027-01-12', 1, 1000)];
    expect(balance({ moves, tx: [spend('card', '2027-01-11', 5, 30.1), spend('card', '2027-01-13', 5, 20.2)] })).toBe(1449.7);
  });

  it('counts an entry of the check’s own day only when it was written down later', () => {
    const moves = [check('card', '2027-01-10', 100, 500)];
    expect(balance({ moves, tx: [spend('card', '2027-01-10', 99, 30)] })).toBe(500);
    expect(balance({ moves, tx: [spend('card', '2027-01-10', 100, 30)] })).toBe(500);
    expect(balance({ moves, tx: [spend('card', '2027-01-10', 101, 30)] })).toBe(470);
  });

  it('does not move when something is written down for a day before the check', () => {
    expect(balance({ moves: [check('card', '2027-01-10', 100, 500)], tx: [spend('card', '2027-01-09', 9999, 30)] })).toBe(500);
  });

  it('does not count what is dated ahead before its day', () => {
    const patch = { moves: [check('card', '2027-01-10', 100, 500)], tx: [spend('card', '2027-01-25', 200, 30)] };
    expect(balance(patch, '2027-01-24')).toBe(500);
    expect(balance(patch, '2027-01-25')).toBe(470);
  });

  it('may be below zero, and is told apart from none at all', () => {
    expect(balance({ moves: [check('card', '2027-01-10', 1, -20)], tx: [spend('card', '2027-01-11', 1, 5)] })).toBe(-25);
    expect(Object.is(balance({ moves: [check('card', '2027-01-10', 1, 5)], tx: [spend('card', '2027-01-11', 1, 5)] }), 0)).toBe(true);
    // Its check is not here yet: what it spent says nothing about what it has.
    expect(now({ tx: [spend('card', '2027-01-11', 1, 5)] })[0]).toMatchObject({ balance: null, checked: null });
  });

  it('is in cents after every step', () => {
    const tx = Array.from({ length: 30 }, (_, i) => spend('card', '2027-01-11', i, 0.1));
    expect(balance({ moves: [check('card', '2027-01-10', 1, 10)], tx })).toBe(7);
  });

  it('is one on every device: two checks of one day order by the moment, then by id', () => {
    const [a, b] = [check('card', '2027-01-10', 100, 500), check('card', '2027-01-10', 200, 480)];
    expect(balance({ moves: [a, b] })).toBe(480);
    expect(balance({ moves: [b, a] })).toBe(480);
    const [x, y] = [check('card', '2027-01-10', 100, 1, { id: 'x' }), check('card', '2027-01-10', 100, 2, { id: 'y' })];
    expect([balance({ moves: [x, y] }), balance({ moves: [y, x] })]).toEqual([2, 2]);
  });

  it('a transfer leaves one account and comes to the other, each in its own currency', () => {
    const accounts = [account('card', { currency: 'MDL' }), account('wallet', { currency: 'EUR' })];
    const moves = [check('card', '2027-01-10', 1, 5000), check('wallet', '2027-01-10', 1, 10), transfer('card', 'wallet', '2027-01-11', 1, 1000, 49.5)];
    const [card, wallet] = now({ accounts, moves });
    expect([card!.balance, wallet!.balance]).toEqual([4000, 59.5]);
    expect(card!.entries[0]).toMatchObject({ kind: 'transfer', amount: -1000, other: 'wallet' });
    expect(wallet!.entries[0]).toMatchObject({ kind: 'transfer', amount: 49.5, other: 'card' });
  });

  it('is not touched by moves of an account that is gone, or by an expense without its own sum', () => {
    const { own: _own, ...broken } = spend('card', '2027-01-11', 1, 7);
    const moves = [check('card', '2027-01-10', 1, 100), check('gone', '2027-01-10', 1, 9), income('gone', '2027-01-11', 1, 9), transfer('gone', 'card', '2027-01-11', 1, 5), transfer('card', 'gone', '2027-01-12', 1, 3)];
    expect(balance({ moves, tx: [broken, spend('gone', '2027-01-11', 1, 4)] })).toBe(102);
  });
});

describe('not written down', () => {
  const moves = [check('card', '2027-01-05', 1, 500), check('card', '2027-01-10', 1, 400)];

  it('is what the second check found missing beside the entries between them', () => {
    expect(lines({ moves, tx: [spend('card', '2027-01-07', 1, 30)] })).toEqual(['unwritten -70', 'spend -30', 'opening 500']);
    expect(now({ moves })[0]!.entries[0]).toMatchObject({ date: '2027-01-10', checks: [moves[1]!.id] });
  });

  it('shrinks by itself when a purchase is written down later, and is not shown at zero', () => {
    expect(lines({ moves, tx: [spend('card', '2027-01-07', 9999, 60)] })[0]).toBe('unwritten -40');
    expect(lines({ moves, tx: [spend('card', '2027-01-07', 9999, 100)] })).toEqual(['spend -100', 'opening 500']);
  });

  it('is found too much as well', () => {
    expect(lines({ moves: [moves[0]!, check('card', '2027-01-10', 1, 520)] })).toEqual(['unwritten 20', 'opening 500']);
  });

  it('a sum mistyped and mended on the same day has neither found nor lost anything', () => {
    const mistyped = [moves[0]!, check('card', '2027-01-10', 1, 4000), check('card', '2027-01-10', 2, 400)];
    expect(lines({ moves: mistyped })).toEqual(['unwritten -100', 'opening 500']);
    expect(now({ moves: mistyped })[0]!.entries[0]!.checks).toEqual(mistyped.slice(1).map(({ id }) => id));
    expect(lines({ moves: [check('card', '2027-01-10', 1, 4000), check('card', '2027-01-10', 2, 400)] })).toEqual(['opening 400']);
  });

  it('two checks of one day with something written between them are two', () => {
    const day = [moves[0]!, check('card', '2027-01-10', 10, 450), check('card', '2027-01-10', 30, 420)];
    expect(lines({ moves: day, tx: [spend('card', '2027-01-10', 20, 30)] })).toEqual(['spend -30', 'unwritten -50', 'opening 500']);
    // The day it was opened, too: 60 of 1000 are missing beside the 140 written down.
    const first = [check('card', '2027-01-10', 1, 1000), check('card', '2027-01-10', 9, 800)];
    expect(lines({ moves: first, tx: [spend('card', '2027-01-10', 5, 140)] })).toEqual(['unwritten -60', 'spend -140', 'opening 1000']);
  });
});

describe('the month', () => {
  const missing = (patch: Partial<State>, main: CurrencyId = 'USD', rates = RATES) => unwrittenSpending(now(patch), main, rates).map(({ date, amt }) => [date, amt]);
  const moves = [check('card', '2027-01-05', 1, 500), check('card', '2027-01-10', 1, 400)];

  it('has what a check found missing at hand, on the day of the check, in the main currency', () => {
    expect(missing({ moves })).toEqual([['2027-01-10', 100]]);
    expect(missing({ moves, accounts: [account('card', { currency: 'MDL' })] })).toEqual([['2027-01-10', 5]]);
  });

  it('keeps the worth it had at the check', () => {
    const rated = [moves[0]!, { ...moves[1]!, rate: 0.1 } as Move];
    expect(missing({ moves: rated, accounts: [account('card', { currency: 'MDL' })] })).toEqual([['2027-01-10', 10]]);
  });

  it('has nothing of money that turned up, of shares that fell, and of what has no rate', () => {
    expect(missing({ moves: [moves[0]!, check('card', '2027-01-10', 1, 520)] })).toEqual([]);
    expect(missing({ moves, accounts: [account('card', { aside: true })] })).toEqual([]);
    expect(missing({ moves, accounts: [account('card', { currency: 'MDL' })] }, 'USD', { own: {}, market: null })).toEqual([]);
  });

  it('counts an expense once: in the month by what it was worth, on the account by what left it', () => {
    const tx = [spend('card', '2027-01-07', 1, 60, 3)];
    const patch = { moves, tx, accounts: [account('card', { currency: 'MDL' })] };
    const all = [...tx, ...unwrittenSpending(now(patch), 'USD', RATES)];
    const month = monthOfSpending(all, [], '2027-01', new Date(2027, 0, 20));
    expect(month.total).toBe(5); // 3 written down, and 40 lei of 100 were missing
    expect(month.byCategory).toEqual({ food: 3, [UNWRITTEN]: 2 });
  });
});

describe('my money', () => {
  const accounts = [account('usd'), account('mdl', { currency: 'MDL' }), account('eur', { currency: 'EUR' }), account('shares', { kind: 'invest', aside: true })];
  const moves = [check('usd', '2027-01-19', 1, 10.01), check('mdl', '2027-01-12', 1, 0.1), check('eur', '2027-01-15', 1, 0.01), check('shares', '2026-12-01', 1, 300)];

  it('converts first and rounds last; what is set aside is a sum of its own', () => {
    const { onHand, aside } = myMoney(now({ accounts, moves }), 'USD', RATES);
    expect(onHand.sum).toBe(10.03); // 10.01 + 0.005 + 0.0125
    expect(aside.sum).toBe(300);
    expect(myMoney(now({ accounts, moves }), 'JPY', RATES).onHand.sum).toBe(1504);
  });

  it('is as old as the oldest check in it', () => {
    expect(myMoney(now({ accounts, moves }), 'USD', RATES).onHand.checked).toBe('2027-01-12');
  });

  it('leaves out an account without a rate, and says which', () => {
    const { onHand } = myMoney(now({ accounts, moves }), 'USD', { own: {}, market: { ...MARKET, rates: { USD: 1, EUR: 0.8 } } });
    expect(onHand).toMatchObject({ sum: 10.02, checked: '2027-01-15' });
    expect(onHand.uncounted.map(({ account }) => account.id)).toEqual(['mdl']);
    const none = myMoney(now({ accounts: [accounts[1]!], moves }), 'USD', { own: {}, market: null });
    expect(none.onHand).toMatchObject({ sum: null, checked: null });
    expect(none.aside.sum).toBe(0);
  });

  it('changes at once with the main currency', () => {
    const [usd] = now({ accounts: [account('usd')], moves: [check('usd', '2027-01-19', 1, 100)] });
    expect([worthOf(usd!, 'USD', RATES), worthOf(usd!, 'MDL', RATES)]).toEqual([100, 2000]);
  });
});

it('savings and shares begin set aside', () => {
  expect((['cash', 'card', 'savings', 'invest'] as const).map(beginsAside)).toEqual([false, false, true, true]);
});

it('an account is untouched while it has its first check only', () => {
  const opening = check('card', '2027-01-10', 1, 100);
  expect(isUntouched(now({ moves: [opening] })[0]!)).toBe(true);
  expect(isUntouched(now({ moves: [opening, income('card', '2027-01-11', 1, 5)] })[0]!)).toBe(false);
});

describe('the accounts at the end of a past day', () => {
  const at = (patch: Partial<State>, day: string) => accountsAt({ ...blankState(new Date(2027, 0, 20)), accounts: [account('card')], ...patch }, day);
  const past = check('card', '2026-12-10', 1, 500);

  it('stand as if the rest had not happened yet', () => {
    const patch = { moves: [past, check('card', '2027-01-05', 1, 90)], tx: [spend('card', '2026-12-31', 2, 30), spend('card', '2027-01-01', 1, 50)] };
    expect(at(patch, '2026-12-31')[0]).toMatchObject({ balance: 470, checked: '2026-12-10' });
    expect(at(patch, '2026-12-31')[0]!.entries.map(({ kind }) => kind)).toEqual(['spend', 'opening']);
    expect(at(patch, '2027-01-20')[0]!.balance).toBe(90);
  });

  it('have no balance before anybody counted them', () => {
    expect(at({ moves: [past] }, '2026-12-09')[0]).toMatchObject({ balance: null, checked: null, entries: [] });
  });

  it('a balance filled in for an earlier month is its balance, and what is missing since is spent in the month after', () => {
    const opened = check('card', '2027-01-10', 5, 500);
    const spent = (moves: Move[], month: string) => monthOfSpending(unwrittenSpending(now({ moves }), 'USD', RATES), [], month, new Date(2027, 0, 20)).total;
    expect(spent([opened], '2027-01')).toBe(0);
    // Written down later than the check it comes before: the day decides.
    const filled = check('card', '2026-12-31', 99, 700);
    expect(at({ moves: [opened, filled] }, '2026-12-31')[0]!.balance).toBe(700);
    expect(balance({ moves: [opened, filled] })).toBe(500);
    expect([spent([opened, filled], '2026-12'), spent([opened, filled], '2027-01')]).toEqual([0, 200]);
  });

  it('a closed account is there until the day before it was closed, and its spending for ever', () => {
    const accounts = [account('card'), account('old', { closed: '2027-01-15' })];
    const moves = [past, check('old', '2026-12-10', 1, 100), check('old', '2027-01-05', 1, 60)];
    const idsAt = (day: string) => at({ accounts, moves }, day).map(({ account }) => account.id);
    expect([idsAt('2026-12-31'), idsAt('2027-01-14'), idsAt('2027-01-15'), idsAt('2027-02-28')]).toEqual([['card', 'old'], ['card', 'old'], ['card'], ['card']]);
    expect(accounts.map((one) => isOpen(one))).toEqual([true, false]);
    expect(unwrittenSpending(now({ accounts, moves }), 'USD', RATES)).toMatchObject([{ date: '2027-01-05', amt: 40 }]);
  });
});

it('an account is a mistake while it has nothing but the day it was opened', () => {
  const opening = check('card', '2027-01-10', 1, 100);
  expect(isMistake(now({ moves: [opening, check('card', '2027-01-10', 9, 90)] })[0]!)).toBe(true);
  expect(isMistake(now({})[0]!)).toBe(true);
  // Counted again and found right: it has been there all the time.
  expect(isMistake(now({ moves: [opening, check('card', '2027-01-15', 1, 100)] })[0]!)).toBe(false);
  expect(isMistake(now({ moves: [opening], tx: [spend('card', '2027-01-09', 1, 5)] })[0]!)).toBe(false);
});

it('all of it is added up first and rounded last', () => {
  const accounts = [account('a', { currency: 'MDL' }), account('b', { currency: 'MDL', aside: true })];
  const { all, onHand, aside } = myMoney(now({ accounts, moves: [check('a', '2027-01-10', 1, 0.08), check('b', '2027-01-10', 1, 0.08)] }), 'USD', RATES);
  expect([onHand.sum, aside.sum, all.sum]).toEqual([0, 0, 0.01]);
});
