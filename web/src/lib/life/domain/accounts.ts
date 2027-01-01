import type { CurrencyId } from './currencies';
import { ORIGINALS } from './originals';
import { cents, inCoins, rateOf, type RatesKnown } from './rates';
import { UNWRITTEN } from './spending';
import type { Account, AccountKind, Day, Move, Spend, State } from './types';

/*
 * What is on the accounts, worked out from what was written down (ADR 0099). No balance is ever stored: two devices with the
 * same records see the same sums.
 */

export const ACCOUNT_KINDS = ['cash', 'card', 'savings', 'invest'] as const satisfies readonly AccountKind[];
/** Savings and shares begin set aside: nobody buys bread with them. */
export const beginsAside = (kind: AccountKind): boolean => kind === 'savings' || kind === 'invest';

/** One line of an account's history. */
export interface Entry {
  /** The record it is made of; of several checks that count as one the last. */
  id: string;
  /** `opening`: what was there at first. `unwritten`: what a check found missing, or found too much. */
  kind: 'opening' | 'unwritten' | 'spend' | 'income' | 'transfer';
  date: Day;
  at: number;
  /** In the account's currency; minus = it left. */
  amount: number;
  /** As it is stored; see `spendName`. */
  name?: string;
  cat?: string;
  /** The account at the other end of a transfer. */
  other?: string;
  /** The checks behind `opening` and `unwritten`. */
  checks?: string[];
  /** What one unit of the account's currency was worth in the main one, at the check. */
  rate?: number;
}

export interface AccountNow {
  account: Account;
  /** Null while no check of it is here. */
  balance: number | null;
  /** The day of the last check. */
  checked: Day | null;
  /** Newest first. */
  entries: Entry[];
}

type Check = Extract<Move, { kind: 'check' }>;
type Book = Pick<State, 'accounts' | 'moves' | 'tx'>;

const inOrder = (a: { date: Day; at: number; id: string }, b: { date: Day; at: number; id: string }): number =>
  a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The person counted the money: what is dated before, or was written down earlier that day, is in the sum already. */
const isAfter = (entry: Entry, check: Check): boolean => entry.date > check.date || (entry.date === check.date && entry.at > check.at);

/** Closed ones are gone from today on; the day before still has them. */
export const isOpen = ({ closed }: Account, day?: Day): boolean => closed === undefined || (day !== undefined && closed > day);

/** Every account as it is on `today`, closed ones too: what their checks found missing was spent. */
export function accountsNow({ accounts, moves, tx }: Book, today: Day): AccountNow[] {
  if (!accounts.length) return [];
  const checks = new Map<string, Check[]>(accounts.map(({ id }) => [id, []]));
  const written = new Map<string, Entry[]>(accounts.map(({ id }) => [id, []]));
  // A move of an account that is gone, or has not arrived yet, is nobody's.
  for (const { id, date, at = 0, account, own, name, cat } of tx) {
    if (account !== undefined && own !== undefined) written.get(account)?.push({ id, kind: 'spend', date, at, amount: cents(-own), name, cat });
  }
  for (const move of moves) {
    const { id, date, at } = move;
    if (move.kind === 'check') checks.get(move.account)?.push(move);
    else if (move.kind === 'income') written.get(move.account)?.push({ id, kind: 'income', date, at, amount: move.amt, name: move.name });
    else {
      written.get(move.from)?.push({ id, kind: 'transfer', date, at, amount: cents(-move.out), other: move.to });
      written.get(move.to)?.push({ id, kind: 'transfer', date, at, amount: move.in, other: move.from });
    }
  }
  return accounts.map((account) => oneNow(account, checks.get(account.id)!.sort(inOrder), written.get(account.id)!.sort(inOrder), today));
}

function oneNow(account: Account, checks: Check[], written: Entry[], today: Day): AccountNow {
  const found: Entry[] = [];
  let counted = 0;
  /** The written entries up to a check, and their sum. */
  let sum = 0;
  let before: { check: Check; sum: number } | null = null;
  let ids: string[] = [];
  for (const [i, check] of checks.entries()) {
    while (counted < written.length && !isAfter(written[counted]!, check)) sum = cents(sum + written[counted++]!.amount);
    ids.push(check.id);
    // Two checks of one day with nothing between them are one, the last: whoever mistypes a sum and mends it has neither
    // found nor lost that money.
    const next = checks[i + 1];
    if (next?.date === check.date && !(counted < written.length && !isAfter(written[counted]!, next))) continue;
    const line = { id: check.id, date: check.date, at: check.at, checks: ids };
    ids = [];
    if (!before) found.push({ ...line, kind: 'opening', amount: check.sum });
    else {
      const amount = cents(check.sum - before.check.sum - (sum - before.sum));
      if (amount) found.push({ ...line, kind: 'unwritten', amount, ...(check.rate !== undefined && { rate: check.rate }) });
    }
    before = { check, sum };
  }
  const last = checks.at(-1);
  const since = written.slice(counted).filter(({ date }) => date <= today);
  return {
    account,
    // What is dated ahead leaves the account on its day, not before.
    balance: last ? since.reduce((total, { amount }) => cents(total + amount), last.sum) : null,
    checked: last?.date ?? null,
    entries: [...written, ...found].sort(inOrder).reverse()
  };
}

/**
 * The accounts there were at the end of `day`, as they stood: from what was counted and written down up to it, as if the
 * rest had not happened yet. One nobody had counted by then has no balance.
 */
export const accountsAt = ({ accounts, moves, tx }: Book, day: Day): AccountNow[] =>
  accountsNow({ accounts: accounts.filter((account) => isOpen(account, day)), moves: moves.filter(({ date }) => date <= day), tx: tx.filter(({ date }) => date <= day) }, day);

/** Nothing but its first check: its currency may still be changed. */
export const isUntouched = ({ entries }: AccountNow): boolean => entries.every(({ kind }) => kind === 'opening');

/** Nothing but the day it was opened: no month would miss it. */
export const isMistake = (now: AccountNow): boolean => isUntouched(now) && (now.entries[0]?.date ?? null) === now.checked;

/** In the main currency; null = no check or no rate. */
export function worthOf({ account, balance }: AccountNow, main: CurrencyId, rates: RatesKnown): number | null {
  const found = rateOf(account.currency, main, rates);
  return balance === null || !found ? null : balance * found.rate;
}

export interface Pile {
  accounts: AccountNow[];
  /** In the main currency; null when none of them could be counted. */
  sum: number | null;
  /** Those that are not in the sum. */
  uncounted: AccountNow[];
  /** The oldest check behind the sum. */
  checked: Day | null;
}

/** Converted first, rounded last. */
function pileOf(accounts: AccountNow[], main: CurrencyId, rates: RatesKnown): Pile {
  const worth = accounts.map((one) => ({ one, worth: worthOf(one, main, rates) }));
  const counted = worth.filter(({ worth }) => worth !== null);
  const days = counted.map(({ one }) => one.checked!).sort();
  return {
    accounts,
    sum: counted.length || !accounts.length ? inCoins(counted.reduce((sum, { worth }) => sum + worth!, 0), main) : null,
    uncounted: worth.filter(({ worth }) => worth === null).map(({ one }) => one),
    checked: days[0] ?? null
  };
}

/** All of it, what can be spent of it, and what is set aside. */
export function myMoney(accounts: AccountNow[], main: CurrencyId, rates: RatesKnown): { all: Pile; onHand: Pile; aside: Pile } {
  return {
    all: pileOf(accounts, main, rates),
    onHand: pileOf(accounts.filter(({ account }) => !account.aside), main, rates),
    aside: pileOf(accounts.filter(({ account }) => account.aside), main, rates)
  };
}

/**
 * What checks found missing on the accounts at hand, as spending of the day of the check: whoever only corrects their
 * balances has not “spent nothing”. Shares that fell are no spending, and money that turned up is none.
 */
export function unwrittenSpending(accounts: AccountNow[], main: CurrencyId, rates: RatesKnown): Spend[] {
  return accounts
    .filter(({ account }) => !account.aside)
    .flatMap(({ account, entries }) =>
      entries.flatMap(({ kind, id, date, at, amount, rate }) => {
        const by = rate ?? rateOf(account.currency, main, rates)?.rate;
        return kind === 'unwritten' && amount < 0 && by !== undefined
          ? [{ id: `unwritten:${id}`, date, at, cat: UNWRITTEN, name: ORIGINALS.unwritten, amt: inCoins(-amount * by, main) }]
          : [];
      })
    );
}
