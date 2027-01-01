import { describe, expect, it } from 'vitest';
import { accountsNow, unwrittenSpending } from './domain/accounts';
import { blankState } from './domain/blank';
import { readJotsIn } from './domain/jots';
import type { Market } from './domain/rates';
import { UNWRITTEN } from './domain/spending';
import type { State } from './domain/types';
import { Planner, type ToastMessage } from './planner.svelte';
import { ENGLISH_PLANNER } from './words/en/speech';
import { grammar } from './words/en/capture';

// The accounts as a person uses them (ADR 0099): every form is one change, and no sum is stored.

const MARKET: Market = { base: 'USD', date: '2027-01-20', rates: { USD: 1, EUR: 0.8, MDL: 20 } };

function open(patch: Partial<State> = {}) {
  let time = new Date('2027-01-20T10:00');
  const p = new Planner({ initial: { ...blankState(time), ...patch }, now: () => time, speech: ENGLISH_PLANNER });
  p.market = MARKET;
  const toasts: ToastMessage[] = [];
  p.on('toast', (toast) => toasts.push(toast));
  let changes = 0;
  p.subscribe(() => changes++);
  /** How many changes `act` made. */
  const changesOf = (act: () => void): number => {
    const before = changes;
    act();
    return changes - before;
  };
  const wait = (minutes = 1) => (time = new Date(time.getTime() + minutes * 60_000));
  const now = (id: string) => accountsNow(p.s, p.s.day).find(({ account }) => account.id === id);
  const balances = () => accountsNow(p.s, p.s.day).map(({ balance }) => balance);
  const card = p.openAccount({ name: '', kind: 'card', currency: 'MDL', aside: false, sum: 1000 });
  wait();
  return { p, card, toasts, changesOf, wait, now, balances, undo: () => toasts.at(-1)!.action!.run(), moveTo: (iso: string) => (time = new Date(iso)) };
}

describe('accounts', () => {
  it('open with their first check, as one change', () => {
    const { p, changesOf, balances } = open();
    expect(changesOf(() => p.openAccount({ name: 'Wallet', kind: 'cash', currency: 'EUR', aside: false, sum: 50.004 }))).toBe(1);
    expect(balances()).toEqual([1000, 50]);
    expect(p.s.moves[1]).toMatchObject({ kind: 'check', sum: 50, date: '2027-01-20', rate: 1.25 });
  });

  it('pay, earn, transfer and are corrected, each as one change', () => {
    const { p, card, changesOf, balances, wait } = open();
    const wallet = p.openAccount({ name: '', kind: 'cash', currency: 'USD', aside: false, sum: 10 });
    wait();
    const steps = [
      () => p.addExpense({ cat: 'food', name: 'Soup', amt: 5, account: card.id, own: 100 }),
      () => p.addIncome({ account: card.id, amt: 300, name: 'Salary' }),
      () => p.transfer({ from: card.id, to: wallet.id, out: 200, in: 9.5 }),
      () => p.checkBalance(wallet.id, 15)
    ];
    expect(steps.map(changesOf)).toEqual([1, 1, 1, 1]);
    expect(balances()).toEqual([1000, 15]);
    expect(p.s.counters.expenses).toBe(1);
    expect(changesOf(() => p.transfer({ from: card.id, to: card.id, out: 1, in: 1 }))).toBe(0);
  });

  it('give back what is removed from their history, both ends of a transfer', () => {
    const { p, card, now, balances, undo, wait } = open();
    const wallet = p.openAccount({ name: '', kind: 'cash', currency: 'MDL', aside: false, sum: 0 });
    wait();
    p.transfer({ from: card.id, to: wallet.id, out: 200, in: 200 });
    p.addExpense({ cat: 'food', name: 'Soup', amt: 5, account: card.id, own: 100 });
    const entry = (kind: string) => now(card.id)!.entries.find((one) => one.kind === kind)!;
    p.removeEntry(entry('transfer'), 'Removed');
    expect(balances()).toEqual([900, 0]);
    undo();
    expect(balances()).toEqual([700, 200]);
    p.removeEntry(entry('spend'), 'Removed');
    expect(balances()).toEqual([800, 200]);
    // The first check is the account itself.
    p.removeEntry(entry('opening'), 'Removed');
    expect(balances()).toEqual([800, 200]);
  });

  it('forget a correction with all checks of its day', () => {
    const { p, card, now, balances, undo, wait, moveTo } = open();
    moveTo('2027-01-22T10:00');
    p.tick();
    p.checkBalance(card.id, 9000);
    wait();
    p.checkBalance(card.id, 900);
    p.removeEntry(now(card.id)!.entries.find(({ kind }) => kind === 'unwritten')!, 'Removed');
    expect(balances()).toEqual([1000]);
    undo();
    expect(balances()).toEqual([900]);
  });

  it('change their currency only while nothing but the first check is written', () => {
    const { p, card, now } = open();
    p.changeAccount(card.id, { name: 'Main', kind: 'savings', currency: 'EUR', aside: true });
    expect(now(card.id)).toMatchObject({ account: { name: 'Main', kind: 'savings', currency: 'EUR', aside: true }, balance: 1000 });
    expect(p.s.moves[0]).toMatchObject({ rate: 1.25 });
    p.addIncome({ account: card.id, amt: 1, name: '' });
    p.changeAccount(card.id, { currency: 'USD', name: 'Other' });
    expect(now(card.id)!.account).toMatchObject({ name: 'Other', currency: 'EUR' });
  });
});

const SAID = { removed: 'Account removed', closed: 'Account closed' };

describe('removing an account', () => {
  it('closes one that was used: its past stays as it is, and Undo opens it again', () => {
    const { p, card, toasts, changesOf, undo, wait } = open();
    const wallet = p.openAccount({ name: '', kind: 'cash', currency: 'MDL', aside: false, sum: 0 });
    wait();
    p.addIncome({ account: card.id, amt: 300, name: 'Salary' });
    p.addExpense({ cat: 'food', name: 'Soup', amt: 5, account: card.id, own: 100 });
    p.transfer({ from: card.id, to: wallet.id, out: 200, in: 200 });
    const before = p.s;
    expect(changesOf(() => p.removeAccount(card.id, SAID))).toBe(1);
    expect(p.s).toEqual({ ...before, accounts: [{ ...card, closed: '2027-01-20' }, wallet] });
    expect(toasts.at(-1)!.title).toBe('Account closed');
    expect(p.accounts).toEqual([wallet]);
    expect(p.usualAccount()).toEqual(wallet);
    undo();
    expect(p.s).toEqual(before);
  });

  it('keeps in the months what its checks found missing', () => {
    const { p, card, moveTo } = open();
    moveTo('2027-01-22T10:00');
    p.tick();
    p.checkBalance(card.id, 800);
    p.removeAccount(card.id, SAID);
    expect(p.s.tx).toEqual([]);
    expect(unwrittenSpending(accountsNow(p.s, p.s.day), 'USD', p.rates)).toMatchObject([{ date: '2027-01-22', cat: UNWRITTEN, amt: 10 }]);
  });

  it('erases one that was opened by mistake, and brings it back', () => {
    const { p, card, toasts, undo } = open();
    const before = p.s;
    p.removeAccount(card.id, SAID);
    expect(p.s).toMatchObject({ accounts: [], moves: [] });
    expect(toasts.at(-1)!.title).toBe('Account removed');
    undo();
    expect(p.s).toEqual(before);
  });

  it('a closed one pays for nothing and is not found in a line, and can be opened again', () => {
    const { p, card } = open();
    const euros = p.openAccount({ name: 'Pocket', kind: 'cash', currency: 'EUR', aside: false, sum: 100 });
    p.addExpense({ cat: 'food', name: 'Soup', amt: 5, account: euros.id, own: 4 });
    p.removeAccount(euros.id, SAID);
    expect(p.readExpense('soup 5 pocket')).toEqual({ title: 'Soup pocket', amount: 5, category: 'food' });
    expect(p.settleExpense({ title: 'Lunch', amount: 8, currency: 'EUR' })).toMatchObject({ account: card.id, amt: 10 });
    expect(p.settleJot({ kind: 'expense', title: 'Lunch', amount: 8, currency: 'EUR', category: 'food' })).toMatchObject({ from: { account: card.id } });
    p.openAgain(euros.id);
    expect(p.s.accounts[1]).toEqual(euros);
    expect(p.readExpense('soup 5 pocket').account).toBe(euros.id);
  });
});

describe('the rates of a past day', () => {
  const THEN: Market = { base: 'USD', date: '2026-12-31', rates: { USD: 1, MDL: 25 } };
  function past(kept: Market | null = null) {
    let answer: (market: Market | null) => void = () => {};
    const p = new Planner({ initial: blankState(new Date('2027-01-20T10:00')), now: () => new Date('2027-01-20T10:00'), speech: ENGLISH_PLANNER, pastRates: { on: () => kept, askFor: () => new Promise((resolve) => (answer = resolve)) } });
    p.market = MARKET;
    return { p, answer: async (market: Market | null) => (answer(market), await Promise.resolve()) };
  }

  it('are those of today until they come, and nobody waits', async () => {
    const { p, answer } = past();
    expect(p.ratesOn('2026-12-31').market).toBe(MARKET);
    p.askRatesOn('2026-12-31');
    expect(p.ratesOn('2026-12-31').market).toBe(MARKET);
    await answer(THEN);
    expect(p.ratesOn('2026-12-31').market).toBe(THEN);
    expect(p.ratesOn(null).market).toBe(MARKET);
  });

  it('are on the device at once when they were asked for before, and an own rate goes first', () => {
    const { p } = past(THEN);
    expect(p.ratesOn('2026-12-31').market).toBe(THEN);
    p.setOwnRate('USD', 'MDL', 30);
    expect(p.ratesOn('2026-12-31').own).toEqual({ 'USD/MDL': 30 });
  });

  it('say what a balance filled in later was worth', () => {
    const { p } = past(THEN);
    const card = p.openAccount({ name: '', kind: 'card', currency: 'MDL', aside: false, sum: 100 });
    p.checkBalance(card.id, 500, '2026-12-31');
    expect(p.s.moves).toMatchObject([{ date: '2027-01-20', rate: 0.05 }, { date: '2026-12-31', rate: 0.04 }]);
  });
});

describe('categories', () => {
  const own = (p: Planner) => p.add('budgets', { id: 'kids', name: 'Kids', icon: 'x', c: '#000', max: 120 });

  it('one that is removed is marked, its limit ends with it, and Undo brings both back', () => {
    const { p, undo } = open();
    own(p);
    const before = p.s.budgets;
    p.removeCategory('kids');
    expect(p.s.budgets.at(-1)).toMatchObject({ id: 'kids', name: 'Kids', gone: true, max: 0, since: { '2026-12': 120, '2027-01': 0 } });
    undo();
    expect(p.s.budgets).toEqual(before);
  });

  it('change places: before another, or behind all', () => {
    const { p } = open();
    own(p);
    const order = () => p.s.budgets.map(({ id }) => id);
    const [first, second] = order();
    p.place('budgets', 'kids', first!);
    expect(order().slice(0, 3)).toEqual(['kids', first, second]);
    p.place('budgets', 'kids', null);
    expect(order().at(-1)).toBe('kids');
    const before = p.s.budgets;
    p.place('budgets', 'kids', 'kids');
    p.place('budgets', 'nobody', first!);
    expect(p.s.budgets).toBe(before);
  });

  it('are found by what was chosen before, then by their own names, then by the words', () => {
    const { p } = open();
    own(p);
    expect(p.readExpense('toys kids 20').category).toBe('kids');
    expect(p.readExpense('dog food 20').category).toBe('home');
    expect(p.readExpense('bread 20').category).toBe('food');
    p.addExpense({ cat: 'kids', name: 'Bread', amt: 1 });
    expect(p.readExpense('bread 20').category).toBe('kids');
    p.removeCategory('kids');
    // What was chosen is gone: the words say it again.
    expect(p.readExpense('bread 20').category).toBe('food');
  });

  it('a removed one is never picked: the thing has none', () => {
    const { p } = open();
    p.removeCategory('food');
    expect(p.readExpense('bread 20').category).toBe('');
    expect(p.settleExpense(p.readExpense('bread 20'))).toMatchObject({ cat: '' });
    expect(p.settleJot({ kind: 'expense', title: 'Bread', amount: 20, category: 'food' })).toMatchObject({ category: '' });
    expect(p.settleExpense(p.readExpense('whatever 20'))).toMatchObject({ cat: 'fun' });
  });
});

describe('the account of this device', () => {
  it('is the one used last, else the first at hand', () => {
    const { p, card } = open();
    const savings = p.openAccount({ name: '', kind: 'savings', currency: 'MDL', aside: true, sum: 1 });
    const wallet = p.openAccount({ name: '', kind: 'cash', currency: 'MDL', aside: false, sum: 1 });
    expect(p.usualAccount()).toBe(p.s.accounts[0]);
    p.addIncome({ account: wallet.id, amt: 1, name: '' });
    expect(p.usualAccount()!.id).toBe(wallet.id);
    p.addExpense({ cat: 'food', name: 'Soup', amt: 1, account: savings.id, own: 1 });
    expect(p.usualAccount()!.id).toBe(savings.id);
    expect(p.usualAccount({ atHand: true })!.id).toBe(card.id);
  });

  it('is none where there is none', () => {
    const { p, card } = open();
    p.changeAccount(card.id, { aside: true });
    expect([p.usualAccount()!.id, p.usualAccount({ atHand: true })]).toEqual([card.id, undefined]);
  });
});

describe('quick add with accounts', () => {
  const read = (p: Planner, text: string) => {
    const usual = p.usualAccount({ atHand: true })!;
    const signed = (currency: typeof usual.currency) => ({ currency, sign: p.f.symbol(currency) });
    const own = { ...signed(usual.currency), others: [p.s.currency, ...p.s.accounts.map(({ currency }) => currency)].map(signed) };
    return readJotsIn(grammar, text, p.now(), own).map((jot) => p.settleJot(jot));
  };

  it('pays from the account used last, in its money', () => {
    const { p, card, balances } = open();
    const jots = read(p, 'coffee 40');
    expect(jots).toEqual([{ kind: 'expense', title: 'Coffee', amount: 2, category: 'food', from: { account: card.id, own: 40 } }]);
    p.addJots(jots);
    expect(balances()).toEqual([960]);
    expect(p.s.tx).toMatchObject([{ name: 'Coffee', amt: 2, own: 40, account: card.id }]);
  });

  it('takes a price in another currency from an account that has it, else by the rate', () => {
    const { p, card } = open();
    expect(read(p, '$4 coffee')).toMatchObject([{ amount: 4, from: { account: card.id, own: 80 } }]);
    const euros = p.openAccount({ name: '', kind: 'cash', currency: 'EUR', aside: false, sum: 100 });
    expect(read(p, 'lunch €12')).toMatchObject([{ amount: 15, from: { account: euros.id, own: 12 } }]);
  });

  it('keeps what has no rate as a note, with what was paid', () => {
    const { p } = open();
    expect(read(p, 'lunch £12')).toEqual([{ kind: 'note', title: 'Lunch, £12' }]);
    p.market = null;
    expect(read(p, 'coffee 40')).toEqual([{ kind: 'note', title: `Coffee, ${p.f.money(40, 'MDL')}` }]);
  });

  it('a number behind something that costs nothing, or a time, is no price', () => {
    const { p } = open();
    for (const text of ['Chapter 12', 'call room 40', 'dinner 19.30', 'train 7.15', '40']) expect(read(p, text)[0]!.kind, text).not.toBe('expense');
    expect(readJotsIn(grammar, 'coffee 40', p.now())).toMatchObject([{ kind: 'task' }]);
  });
});

it('one’s own rate is used at once and taken away again', () => {
  const { p } = open();
  p.setOwnRate('USD', 'MDL', 25);
  expect(p.s.rates).toEqual({ 'USD/MDL': 25 });
  expect(p.settleJot({ kind: 'expense', title: 'Coffee', amount: 50, category: 'food' })).toMatchObject({ amount: 2 });
  p.setOwnRate('MDL', 'USD', null);
  expect(p.s.rates).toEqual({});
});

it('nothing of it changes a locked planner', () => {
  const { p, card, now } = open();
  p.addIncome({ account: card.id, amt: 5, name: '' });
  const before = p.s;
  p.locked = true;
  p.openAccount({ name: '', kind: 'card', currency: 'USD', aside: false, sum: 1 });
  p.checkBalance(card.id, 1);
  p.removeEntry(now(card.id)!.entries[0]!, 'Removed');
  p.removeAccount(card.id, SAID);
  p.setOwnRate('USD', 'MDL', 3);
  expect(p.s).toBe(before);
});
