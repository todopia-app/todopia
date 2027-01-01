import { ENGLISH } from '../words/english';
import type { CurrencyId } from './currencies';

// The list itself is a module of its own: the shell's commands read it, and need none of the words here.
export * from './currencies';

/**
 * What costs a dollar in Aria's planner, in other money: 4 for a coffee would be odd in roubles. Prices of daily life,
 * rounded to one or two signs; no exchange rate, and never used on what a person wrote. Missing means the same number.
 */
const ARIAS_PRICES: Partial<Record<CurrencyId, number>> = {
  AED: 4,
  AMD: 300,
  ARS: 1000,
  AUD: 1.5,
  AZN: 1.2,
  BAM: 1.5,
  BRL: 4,
  BYN: 2,
  CAD: 1.4,
  CHF: 1.3,
  CLP: 700,
  COP: 3000,
  CZK: 18,
  DKK: 7,
  GEL: 2,
  HUF: 300,
  ILS: 4,
  INR: 30,
  ISK: 150,
  JPY: 120,
  KGS: 60,
  KRW: 1200,
  KZT: 300,
  MDL: 12,
  MXN: 14,
  NOK: 10,
  NZD: 1.6,
  PEN: 3,
  PLN: 4,
  RON: 4,
  RSD: 90,
  RUB: 60,
  SEK: 10,
  SGD: 1.4,
  TRY: 30,
  UAH: 25,
  UZS: 8000,
  ZAR: 12
};

/** An amount of Aria's planner in another currency, as a price would be written there: whole kronor, tens of roubles. */
export function priceIn(currency: CurrencyId, dollars: number): number {
  const factor = ARIAS_PRICES[currency];
  if (!factor) return dollars;
  const step = 10 ** Math.floor(Math.log10(factor));
  return Math.max(step, Math.round((dollars * factor) / step) * step);
}

/** `$`, `€`, `kr` */
export const symbolOf = (currency: CurrencyId): string => ENGLISH.f.symbol(currency);
