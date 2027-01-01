import { describe, expect, it } from 'vitest';
import { findLines } from './find';

const LINES = [
  { id: 'coffee', said: 'Coffee\nFood\nCash, lei', sums: [3.2, 60] },
  { id: 'tree', said: 'Ёлка\nДом\nКарта', sums: [1200, 1200] },
  { id: 'salary', said: 'Salary\nIncome\nMain card', sums: [9000] }
];
const found = (query: string) => findLines(LINES, query).map(({ id }) => id);

describe('a search of the expenses', () => {
  it('finds a line by its name, category and account, its words in any order', () => {
    expect([found('coffee'), found('food'), found('main card'), found('lei COFFEE'), found('coffee card')]).toEqual([['coffee'], ['coffee'], ['salary'], ['coffee'], []]);
  });

  it('reads ё as е, both ways', () => {
    expect([found('елка'), found('ёлка'), found('карта ел')]).toEqual([['tree'], ['tree'], ['tree']]);
  });

  it('finds a sum by how it begins, in either currency, with a comma or a dot', () => {
    expect([found('3,20'), found('3.2'), found('60'), found('12'), found('00'), found('food 60'), found('food 61')]).toEqual([['coffee'], ['coffee'], ['coffee'], ['tree'], [], ['coffee'], []]);
  });

  it('asks nothing of an empty one', () => expect(found('  ')).toHaveLength(3));
});
