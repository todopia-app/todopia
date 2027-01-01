import { describe, expect, it } from 'vitest';
import { cents, convert, dearerFirst, inCoins, isPair, rateOf, withOwnRate, type RatesKnown } from './rates';

const market = { base: 'USD', date: '2027-01-01', rates: { USD: 1, EUR: 0.8, MDL: 20, JPY: 150 } } as const;
const banks: RatesKnown = { own: {}, market };

describe('a rate', () => {
  it('goes through the base of the table', () => {
    expect(rateOf('EUR', 'MDL', banks)).toEqual({ rate: 25, source: 'market' });
    expect(convert(50, 'MDL', 'EUR', banks)).toBe(2);
    expect(rateOf('UZS', 'UZS', { own: {}, market: null })).toEqual({ rate: 1, source: 'same' });
  });

  it('is null where nobody knows it', () => {
    expect(convert(1, 'USD', 'UZS', banks)).toBeNull();
    expect(convert(1, 'USD', 'EUR', { own: {}, market: null })).toBeNull();
  });

  it('is the person’s own before the banks’, in both directions, and only for that pair', () => {
    const own = withOwnRate({}, 'USD', 'MDL', 25);
    expect(rateOf('USD', 'MDL', { own, market })).toEqual({ rate: 25, source: 'own' });
    expect(convert(100, 'MDL', 'USD', { own, market })).toBe(4);
    expect(convert(100, 'MDL', 'EUR', { own, market })).toBe(4);
    expect(rateOf('MDL', 'EUR', { own, market })?.source).toBe('market');
  });

  it('is kept once for a pair and taken away by nothing', () => {
    const own = withOwnRate(withOwnRate({ 'USD/EUR': 1 }, 'USD', 'MDL', 25), 'MDL', 'USD', 0.05);
    expect(own).toEqual({ 'USD/EUR': 1, 'MDL/USD': 0.05 });
    expect(withOwnRate(own, 'USD', 'MDL', null)).toEqual({ 'USD/EUR': 1 });
    expect(withOwnRate(own, 'USD', 'MDL', 0)).toEqual({ 'USD/EUR': 1 });
  });

  it('is asked for with the dearer money first', () => {
    expect(dearerFirst('MDL', 'USD', banks)).toEqual(['USD', 'MDL']);
    expect(dearerFirst('USD', 'MDL', banks)).toEqual(['USD', 'MDL']);
    expect(dearerFirst('USD', 'UZS', banks)).toEqual(['USD', 'UZS']);
  });
});

it('sums are cents, or whole where there are none, and never -0', () => {
  expect([cents(0.1 + 0.2), cents(-12.345678), inCoins(1234.56, 'JPY'), inCoins(1234.567, 'EUR')]).toEqual([0.3, -12.35, 1235, 1234.57]);
  expect([cents(-0.001), inCoins(-0.2, 'KRW')].map((sum) => Object.is(sum, 0))).toEqual([true, true]);
});

it('a pair is two different currencies we know', () => {
  expect(['USD/MDL', 'USD/USD', 'USD/XXX', 'USD', 'constructor'].map(isPair)).toEqual([true, false, false, false, false]);
});
