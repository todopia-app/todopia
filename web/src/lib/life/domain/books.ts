import type { Book } from './types';

/** The books of one shelf, as the person has put them there. */
export const onShelf = (books: Book[], shelf: Book['shelf']): Book[] => books.filter((book) => book.shelf === shelf);

/** The books with one of them at `index` of a shelf; the order on the other shelves stays. */
export function shelved(books: Book[], book: Book, index: number): Book[] {
  const others = books.filter((one) => one.id !== book.id);
  const after = onShelf(others, book.shelf)[index];
  const at = after ? others.indexOf(after) : others.length;
  return [...others.slice(0, at), book, ...others.slice(at)];
}

/** The page a book is at once it stands on `shelf`: a finished one is read to its end, and one taken up again starts anew. */
export const pageOn = (book: Book, shelf: Book['shelf']): number => (shelf === 'done' ? book.pages : book.page === book.pages ? 0 : book.page);

export const pagesRead = (books: Book[]): number => books.reduce((sum, book) => sum + book.page, 0);

/** Finished in `year`. A finished book without a date is one the person had read before. */
export const readIn = (books: Book[], year: number): number =>
  books.filter((book) => book.shelf === 'done' && book.done?.startsWith(`${year}-`)).length;
