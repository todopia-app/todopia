import { t } from '../../../core/i18n';
import { newId } from '../../../life/domain/misc';
import type { Book, BookFile } from '../../../life/domain/types';
import type { Planner } from '../../../life/planner.svelte';
import { BookError, type BookProblem } from '../../../life/reading/types';
import { freshLook } from './book-look';
import type { NewFile } from './take-file';

// A person's own file on the shelf (ADR 0114): read once for what the shelf says of it, kept, and sent in the background.

/** Chosen by name in the window of the system; what it is the bytes say. */
export const BOOK_FILES = '.epub,.fb2,.zip,.pdf,.txt,application/epub+zip,application/pdf,text/plain';

export const BOOK_PROBLEMS: Record<BookProblem, string> = {
  unknown: t('This file is not a book we can open. EPUB, FB2, PDF and TXT are.'),
  protected: t('This book is protected by its publisher and cannot be opened here.'),
  damaged: t('This file is damaged and cannot be opened.'),
  'too-large': t('This file is too large: a book can have up to 200 MB.')
};
export const problemOf = (error: unknown): string => (error instanceof BookError ? BOOK_PROBLEMS[error.reason] : t('The book could not be read. Check the connection and try again.'));

/** Rejects with a `BookError` when it is no book. What reads it is a chunk of its own: most people never add a file. */
export const takeFile = async (planner: Planner, file: File): Promise<NewFile> => (await import('./take-file')).takeFile(planner, file);

/** A new book from a file, first among those that wait. */
export function bookFrom(planner: Planner, taken: NewFile): Book {
  return { ...taken, id: newId(), ...freshLook(planner.s.books), shelf: 'want', page: 0, stars: 0, at: planner.now().getTime() };
}

/** What a file changes in a book that is on the shelf: its pages are now the file's, and it is as far in them as before. */
export function withFile(book: Book, { file, pages, cover }: NewFile): Partial<Book> {
  const page = book.shelf === 'done' ? pages : Math.min(pages - 1, Math.round((book.page / book.pages) * pages));
  return { file, pages, page, spot: undefined, ...(!book.cover && cover && { cover }) };
}

async function saveFile(planner: Planner, { id, name, type }: BookFile): Promise<boolean> {
  const answer = await planner.files.read(id);
  if ('missing' in answer) return false;
  const url = URL.createObjectURL(answer.file);
  const link = Object.assign(document.createElement('a'), { href: url, download: name || `book.${type}` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

/** Gives the person their file back, as it came; says so when it is not here. */
export async function saveBookFile(planner: Planner, file: BookFile): Promise<void> {
  if (!(await saveFile(planner, file))) planner.toast({ icon: 'book', title: t('This book is not on this device yet. Connect to the internet to get it.') });
}
