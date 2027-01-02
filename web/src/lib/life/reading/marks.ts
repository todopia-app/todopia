import type { Mark } from "../domain/types";
import { isBefore, type Spot } from "./types";

// Bookmarks and quotes of a book.

export const isQuote = (mark: Mark): mark is Mark & { e: number } => mark.e !== undefined;

/** The marks of one book, in the order of its pages. */
export const marksOf = (marks: readonly Mark[], book: string): Mark[] => marks.filter((mark) => mark.book === book).sort((a, b) => a.s - b.s || a.o - b.o || a.at - b.at);

/** The bookmarks on what is open: from `from` up to `to`. */
export const bookmarksWithin = (marks: readonly Mark[], from: Spot, to: Spot): Mark[] => marks.filter((mark) => !isQuote(mark) && !isBefore(mark, from) && (isBefore(mark, to) || (mark.s === from.s && mark.o === from.o)));

/** The quote a character belongs to, the last made one first. */
export const quoteAt = (marks: readonly Mark[], { s, o }: Spot): Mark | undefined => marks.filter((mark) => isQuote(mark) && mark.s === s && mark.o <= o && o < mark.e).sort((a, b) => b.at - a.at)[0];

/** What of a passage is kept with its mark; a record has an end (ADR 0096). */
export const LONGEST_QUOTE = 4_000;
