import { describe, expect, it } from 'vitest';
import type { Book } from '../../../life/domain/types';
import { freshLook } from './book-look';

describe('the look of a new book', () => {
  const grow = (count: number) => {
    const books: Pick<Book, 'c' | 'art'>[] = [];
    for (let i = 0; i < count; i++) books.push(freshLook(books));
    return books;
  };

  it('has a colour no other has, as long as there is one', () => expect(new Set(grow(8).map(({ c }) => c)).size).toBe(8));
  it('takes the place of a book that is gone', () => {
    const books = grow(8);
    const [gone] = books.splice(3, 1);
    expect(freshLook(books).c).toBe(gone!.c);
  });
  it('comes back to every colour in turn', () => {
    const colours = grow(16).map(({ c }) => c);
    expect(colours.every((c) => colours.filter((other) => other === c).length === 2)).toBe(true);
  });
});
