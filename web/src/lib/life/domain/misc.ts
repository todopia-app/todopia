import { ENGLISH } from '../words/english';
import type { CurrencyId } from './currency';

export const newId = (): string => crypto.randomUUID();

/** A small repeatable random source, so sample data looks the same on every visit. */
export function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Whole amounts without cents, in English: `$12`, `$4.50`, `€1,234.50`. The planner writes them with its own `f.money`. */
export const money = (amount: number, currency: CurrencyId): string => ENGLISH.f.money(amount, currency);

export const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

export const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
