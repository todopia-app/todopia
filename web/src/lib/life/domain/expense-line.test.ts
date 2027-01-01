import { describe, expect, it } from 'vitest';
import { LANGUAGES, loadPlannerSpeech, type Language } from '../words/speech';
import { DEFAULT_BUDGETS } from './blank';
import { readExpenseLine, type ExpenseLine, type LineReader } from './expense-line';
import { categoryOf } from './jots';
import { categoryName } from './originals';
import type { Spend } from './types';

const NOW = new Date(2027, 0, 5);

/** A person with a card and cash nobody gave a name, in this language. */
async function reader(language: Language, patch: Partial<LineReader> = {}): Promise<LineReader> {
  const { pages, capture } = await loadPlannerSpeech(language);
  const { kinds } = pages.accounts;
  return {
    grammar: capture,
    now: NOW,
    accounts: [
      { id: 'card', name: kinds.card, currency: 'USD' },
      { id: 'cash', name: kinds.cash, currency: 'USD' }
    ],
    currency: 'USD',
    main: 'USD',
    sign: (currency) => ({ USD: '$', MDL: 'L', EUR: '€' })[currency as string] ?? currency,
    past: [],
    nameOf: ({ name }) => name,
    categories: DEFAULT_BUDGETS.map((budget) => ({ id: budget.id, name: categoryName(budget, pages) })),
    ...patch
  };
}

/** One thing for each account at least, and the traps. */
const LINES: [Language, string, ExpenseLine][] = [
  ['bg', 'риба 20 с картата', { title: 'Риба', amount: 20, category: 'food', account: 'card' }],
  ['bg', 'хляб 3 в брой', { title: 'Хляб', amount: 3, category: 'food', account: 'cash' }],
  ['cs', 'chleba 45 z karty', { title: 'Chleba', amount: 45, category: 'food', account: 'card' }],
  ['cs', 'ibuprofen lékárna 120 kartou', { title: 'Ibuprofen lékárna', amount: 120, category: 'care', account: 'card' }],
  ['da', 'laks 89 med kort', { title: 'Laks', amount: 89, category: 'food', account: 'card' }],
  ['da', 'firmafest 200 kontanter', { title: 'Firmafest', amount: 200, account: 'cash' }],
  ['de', 'Zahnpasta 3 mit der Karte', { title: 'Zahnpasta', amount: 3, category: 'care', account: 'card' }],
  ['de', 'Brot 4,50 Bargeld', { title: 'Brot', amount: 4.5, category: 'food', account: 'cash' }],
  ['de', 'Laptop 1.200 Karte', { title: 'Laptop', amount: 1200, account: 'card' }],
  ['el', 'ψωμί 2 από την κάρτα', { title: 'Ψωμί', amount: 2, category: 'food', account: 'card' }],
  ['el', 'φαρμακείο 12 μετρητά', { title: 'Φαρμακείο', amount: 12, category: 'care', account: 'cash' }],
  ['en', 'fish 100 from the card', { title: 'Fish', amount: 100, category: 'food', account: 'card' }],
  ['en', 'iphone 15 1200', { title: 'Iphone 15', amount: 1200 }],
  ['en', 'map 30', { title: 'Map', amount: 30 }],
  ['en', 'memory card 30 cash', { title: 'Memory card', amount: 30, account: 'cash' }],
  ['en', 'dog food 20 with my card', { title: 'Dog food', amount: 20, category: 'home', account: 'card' }],
  ['en', 'lunch 12 dollars cash', { title: 'Lunch', amount: 12, category: 'food', account: 'cash' }],
  ['en', 'leggings 40 card', { title: 'Leggings', amount: 40, category: 'style', account: 'card' }],
  ['es', 'pescado 15 con la tarjeta', { title: 'Pescado', amount: 15, category: 'food', account: 'card' }],
  ['es', 'gasolina 50 efectivo', { title: 'Gasolina', amount: 50, category: 'travel', account: 'cash' }],
  ['et', 'leib 2 kaardiga', { title: 'Leib', amount: 2, category: 'food', account: 'card' }],
  ['et', 'apteek 8 sularahas', { title: 'Apteek', amount: 8, category: 'care', account: 'cash' }],
  ['fi', 'leipä 3 kortilla', { title: 'Leipä', amount: 3, category: 'food', account: 'card' }],
  ['fi', 'bussi 4 käteisellä', { title: 'Bussi', amount: 4, category: 'travel', account: 'cash' }],
  ['fr', 'poisson 20 avec la carte', { title: 'Poisson', amount: 20, category: 'food', account: 'card' }],
  ['fr', 'cafe 2 en espèces', { title: 'Cafe', amount: 2, category: 'food', account: 'cash' }],
  ['hi', 'मछली 200 कार्ड से', { title: 'मछली', amount: 200, category: 'food', account: 'card' }],
  ['hi', 'petrol 500 नकद', { title: 'Petrol', amount: 500, category: 'travel', account: 'cash' }],
  ['hr', 'riba 12 s kartice', { title: 'Riba', amount: 12, category: 'food', account: 'card' }],
  ['hr', 'kruh 2 gotovinom', { title: 'Kruh', amount: 2, category: 'food', account: 'cash' }],
  ['hu', 'kenyér 900 kártyával', { title: 'Kenyér', amount: 900, category: 'food', account: 'card' }],
  ['hu', 'busz 450 készpénz', { title: 'Busz', amount: 450, category: 'travel', account: 'cash' }],
  ['it', 'pesce 18 con la carta', { title: 'Pesce', amount: 18, category: 'food', account: 'card' }],
  ['it', 'benzina 40 contanti', { title: 'Benzina', amount: 40, category: 'travel', account: 'cash' }],
  ['ja', '昼食800円カードで', { title: '昼食', amount: 800, category: 'food', account: 'card' }],
  ['ja', '魚 1200 現金', { title: '魚', amount: 1200, category: 'food', account: 'cash' }],
  ['ja', 'メモリーカード 300', { title: 'メモリーカード', amount: 300 }],
  ['ja', 'ランチ980円', { title: 'ランチ', amount: 980, category: 'food' }],
  ['ko', '점심 8000 카드로', { title: '점심', amount: 8000, category: 'food', account: 'card' }],
  ['ko', '택시 12000원 현금', { title: '택시', amount: 12000, category: 'travel', account: 'cash' }],
  ['lt', 'duona 2 kortele', { title: 'Duona', amount: 2, category: 'food', account: 'card' }],
  ['lt', 'vaistinė 9 grynaisiais', { title: 'Vaistinė', amount: 9, category: 'care', account: 'cash' }],
  ['lv', 'maize 2 no kartes', { title: 'Maize', amount: 2, category: 'food', account: 'card' }],
  ['lv', 'benzīns 30 skaidra nauda', { title: 'Benzīns', amount: 30, category: 'travel', account: 'cash' }],
  ['nb', 'fisk 120 med kort', { title: 'Fisk', amount: 120, category: 'food', account: 'card' }],
  ['nb', 'strømper 99 kontanter', { title: 'Strømper', amount: 99, category: 'style', account: 'cash' }],
  ['nl', 'kaas 7 met de kaart', { title: 'Kaas', amount: 7, category: 'food', account: 'card' }],
  ['nl', 'trein 12 contant', { title: 'Trein', amount: 12, category: 'travel', account: 'cash' }],
  ['pl', 'ryba 30 z karty', { title: 'Ryba', amount: 30, category: 'food', account: 'card' }],
  ['pl', 'maszynka 40 gotówką', { title: 'Maszynka', amount: 40, category: 'care', account: 'cash' }],
  ['pt', 'peixe 25 com o cartão', { title: 'Peixe', amount: 25, category: 'food', account: 'card' }],
  ['pt', 'farmacia 12 dinheiro vivo', { title: 'Farmacia', amount: 12, category: 'care', account: 'cash' }],
  ['ro', 'peste 40 de pe card', { title: 'Peste', amount: 40, category: 'food', account: 'card' }],
  ['ro', 'automobil 300 numerar', { title: 'Automobil', amount: 300, category: 'travel', account: 'cash' }],
  ['ru', 'рыба, $100 нал', { title: 'Рыба', amount: 100, category: 'food', account: 'cash' }],
  ['ru', 'карта памяти 300', { title: 'Карта памяти', amount: 300 }],
  ['ru', 'налог 500', { title: 'Налог', amount: 500 }],
  ['ru', 'рыба 100 с карты', { title: 'Рыба', amount: 100, category: 'food', account: 'card' }],
  ['ru', 'рыба с моей карты 100', { title: 'Рыба', amount: 100, category: 'food', account: 'card' }],
  ['ru', 'зубная паста 40 картой', { title: 'Зубная паста', amount: 40, category: 'care', account: 'card' }],
  ['ru', 'супруга 50', { title: 'Супруга', amount: 50 }],
  ['ru', 'ноутбук 12 500 нал', { title: 'Ноутбук', amount: 12500, account: 'cash' }],
  ['ru', 'картошка 30', { title: 'Картошка', amount: 30, category: 'food' }],
  ['ru', 'рыба картой 100 рублей', { title: 'Рыба', amount: 100, category: 'food', account: 'card' }],
  ['sk', 'chlieb 2 z karty', { title: 'Chlieb', amount: 2, category: 'food', account: 'card' }],
  ['sk', 'lekáreň 9 hotovosť', { title: 'Lekáreň', amount: 9, category: 'care', account: 'cash' }],
  ['sl', 'riba 12 s kartice', { title: 'Riba', amount: 12, category: 'food', account: 'card' }],
  ['sl', 'kuhanje 30 gotovina', { title: 'Kuhanje', amount: 30, account: 'cash' }],
  ['sr', 'riba 900 sa kartice', { title: 'Riba', amount: 900, category: 'food', account: 'card' }],
  ['sr', 'hleb 80 gotovina', { title: 'Hleb', amount: 80, category: 'food', account: 'cash' }],
  ['sv', 'fisk 90 med kort', { title: 'Fisk', amount: 90, category: 'food', account: 'card' }],
  ['sv', 'tåg 120 kontanter', { title: 'Tåg', amount: 120, category: 'travel', account: 'cash' }],
  ['uk', 'риба 100 з картки', { title: 'Риба', amount: 100, category: 'food', account: 'card' }],
  ['uk', 'пилосос 3000 готівка', { title: 'Пилосос', amount: 3000, category: 'home', account: 'cash' }]
];

it.each(LINES)('%s: %s', async (language, line, expected) => {
  const { currency: _said, ...read } = readExpenseLine(line, await reader(language));
  expect(read).toEqual(expected);
});

describe('the words of every language', () => {
  it('have a line above', () => expect([...new Set(LINES.map(([language]) => language))].sort()).toEqual([...LANGUAGES].sort()));

  it.each(LANGUAGES)('%s: every word is found in its own category, and none is part of a longer one of another', async (language) => {
    const { capture } = await loadPlannerSpeech(language);
    const astray = Object.entries(capture.categories).flatMap(([id, pieces]) => pieces.map((piece) => piece.replace(/^_|_$/g, '')).filter((word) => categoryOf(capture, word) !== id));
    expect(astray).toEqual([]);
  });
});

describe('the account', () => {
  const two = [
    { id: 'lei', name: 'Нал MDL', currency: 'MDL' },
    { id: 'dollars', name: 'Нал USD', currency: 'USD' }
  ] as const;

  it('is the one with the currency that was written: accounts of one name are told apart', async () => {
    const russian = await reader('ru', { accounts: two, usual: 'lei', currency: 'MDL' });
    expect(readExpenseLine('рыба, $100 нал USD', russian)).toMatchObject({ title: 'Рыба', amount: 100, account: 'dollars', category: 'food' });
    expect(readExpenseLine('рыба $100 нал', russian)).toMatchObject({ amount: 100, currency: 'USD', account: 'dollars' });
    expect(readExpenseLine('рыба 100 нал', russian)).toMatchObject({ amount: 100, account: 'lei' });
    expect(readExpenseLine('налог 500', russian)).toEqual({ title: 'Налог', amount: 500 });
  });

  it('of several that are called the same is the usual one', async () => {
    const accounts = ['a', 'b', 'c'].map((id) => ({ id, name: 'Card', currency: 'USD' as const }));
    expect(readExpenseLine('fish 10 card', await reader('en', { accounts, usual: 'b' })).account).toBe('b');
    expect(readExpenseLine('fish 10 card', await reader('en', { accounts })).account).toBe('a');
  });

  it('is found without its accents, and by a name of several words anywhere', async () => {
    const accounts = [{ id: 'x', name: 'Café fund', currency: 'USD' as const }];
    expect(readExpenseLine('fish 10 cafe', await reader('en', { accounts })).account).toBe('x');
    expect(readExpenseLine('from the cafe fund 10 for fish', await reader('en', { accounts }))).toMatchObject({ account: 'x', amount: 10 });
  });
});

describe('the category', () => {
  const spend = (name: string, cat: string, date: string): Spend => ({ id: date, name, cat, date, amt: 1 });

  it('is what the same thing was filed under the last time, before the words', async () => {
    const past = [spend('Fish', 'fun', '2027-01-02'), spend('fish', 'care', '2027-01-03'), spend('Fishing', 'home', '2027-01-04')];
    expect(readExpenseLine('fish 10', await reader('en', { past })).category).toBe('care');
  });

  it('is the person’s own when the line names it, and none when the kind it would be is gone', async () => {
    const categories = [{ id: 'kids', name: 'Kids' }];
    expect(readExpenseLine('shoes kids 30', await reader('en', { categories })).category).toBe('kids');
    expect(readExpenseLine('shoes 30', await reader('en', { categories })).category).toBe('');
    expect(readExpenseLine('whatever 30', await reader('en', { categories }))).toEqual({ title: 'Whatever', amount: 30 });
  });
});
