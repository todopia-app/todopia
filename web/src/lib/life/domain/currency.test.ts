import { describe, expect, it } from 'vitest';
import { CURRENCIES, CURRENCY_IDS, currencyFor, priceIn, symbolOf, type CurrencyId } from './currency';
import { money } from './misc';

describe('money in the currency a person lives with', () => {
  it.each([
    [12, 'USD', '$12'],
    [4.5, 'USD', '$4.50'],
    [1234.5, 'EUR', '€1,234.50'],
    [40, 'GBP', '£40'],
    [1500, 'JPY', '¥1,500'],
    [-3, 'EUR', '-€3']
  ] as [number, CurrencyId, string][])('%d %s is %s', (amount, currency, text) => expect(money(amount, currency)).toBe(text));

  it('has a sign for every currency', () => {
    for (const id of Object.keys(CURRENCIES) as CurrencyId[]) expect(symbolOf(id), id).toMatch(/^\S{1,3}$/);
  });
});

describe('the first guess', () => {
  it.each([
    ['en-US', 'USD'],
    ['en-GB', 'GBP'],
    ['de-DE', 'EUR'],
    ['ro-MD', 'MDL'],
    ['pt-BR', 'BRL'],
    ['bg-BG', 'EUR'], // since January 2026
    ['sr-Latn-ME', 'EUR'],
    ['ru-KZ', 'KZT'],
    ['fr', 'EUR'],
    ['de', 'EUR'],
    ['ru', 'RUB'],
    ['en', 'USD'],
    ['en-ZW', 'USD'],
    ['not a locale!', 'USD']
  ])('%s pays in %s', (locale, currency) => expect(currencyFor(locale)).toBe(currency));
});

describe('Aria’s prices', () => {
  it('are the same number in dollars, euros and pounds', () => {
    expect((['USD', 'EUR', 'GBP'] as const).map((currency) => priceIn(currency, 46.8))).toEqual([46.8, 46.8, 46.8]);
  });
  it.each([
    ['RUB', 9.4, 560],
    ['PLN', 9.4, 38],
    ['JPY', 46.8, 5600],
    ['UZS', 9.4, 75000],
    ['CHF', 9.4, 12]
  ] as [CurrencyId, number, number][])('in %s, %d becomes %d', (currency, dollars, price) => expect(priceIn(currency, dollars)).toBe(price));
  it('are never free', () => {
    for (const id of CURRENCY_IDS) expect(priceIn(id, 0.01), id).toBeGreaterThan(0);
  });
});
