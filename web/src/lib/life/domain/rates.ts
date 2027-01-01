import { CURRENCY_IDS, type CurrencyId } from './currencies';
import type { Day, OwnRates } from './types';

/** The day's rates from the server: how much of each currency one unit of `base` buys. */
export interface Market {
  base: CurrencyId;
  /** The day of the oldest rate in it. */
  date: Day;
  rates: Partial<Record<CurrencyId, number>>;
}

/** Everything a sum can be converted by. */
export interface RatesKnown {
  own: OwnRates;
  market: Market | null;
}

export interface Rate {
  /** How much of `to` one unit of `from` is. */
  rate: number;
  source: 'same' | 'own' | 'market';
}

/** The person's own rate first: in some places the one of the banks is not what money is worth in a shop. */
export function rateOf(from: CurrencyId, to: CurrencyId, { own, market }: RatesKnown): Rate | null {
  if (from === to) return { rate: 1, source: 'same' };
  const [there, back] = [own[pairOf(from, to)], own[pairOf(to, from)]];
  if (there) return { rate: there, source: 'own' };
  if (back) return { rate: 1 / back, source: 'own' };
  const [one, other] = [market?.rates[from], market?.rates[to]];
  return one && other ? { rate: other / one, source: 'market' } : null;
}

/** Not rounded: several are added up first. Null = nobody knows the rate. */
export function convert(amount: number, from: CurrencyId, to: CurrencyId, known: RatesKnown): number | null {
  const found = rateOf(from, to, known);
  return found && amount * found.rate;
}

/** Money nobody has in coins. */
const WHOLE: readonly CurrencyId[] = ['CLP', 'ISK', 'JPY', 'KRW'];
/** A converted sum as it is paid: cents, or whole yen. */
export const inCoins = (amount: number, currency: CurrencyId): number => (WHOLE.includes(currency) ? Math.round(amount) + 0 : cents(amount));
/** Cents, not floating-point dust, and no `-0`. */
export const cents = (amount: number): number => Math.round(amount * 100) / 100 + 0;

/** `USD/MDL`: how many lei one dollar is. */
export const pairOf = (one: CurrencyId, other: CurrencyId): string => `${one}/${other}`;

/** The person's rate for two currencies, kept once for both directions; null takes it away. */
export function withOwnRate(own: OwnRates, one: CurrencyId, other: CurrencyId, rate: number | null): OwnRates {
  const { [pairOf(one, other)]: _there, [pairOf(other, one)]: _back, ...rest } = own;
  return rate && rate > 0 ? { ...rest, [pairOf(one, other)]: rate } : rest;
}

/** Which of two currencies stands as the one in `1 USD = 18.76 MDL`: the dearer, so that the number is not 0.05. */
export function dearerFirst(one: CurrencyId, other: CurrencyId, known: RatesKnown): [CurrencyId, CurrencyId] {
  const found = rateOf(one, other, known);
  return found && found.rate < 1 ? [other, one] : [one, other];
}

const PAIR = new RegExp(`^(${CURRENCY_IDS.join('|')})/(${CURRENCY_IDS.join('|')})$`);
export const isPair = (name: string): boolean => PAIR.test(name) && name.slice(0, 3) !== name.slice(4);
