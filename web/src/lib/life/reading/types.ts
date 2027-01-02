// A book as the reader sees it, whatever file it came from (own books spec §2).

export const BOOK_FORMATS = ["epub", "fb2", "pdf", "txt"] as const;
export type BookFormat = (typeof BOOK_FORMATS)[number];

/** What a book's file is sent as; the server knows the same four (`sync/lifephotos`). */
export const BOOK_MIME: Record<BookFormat, string> = {
  epub: "application/epub+zip",
  fb2: "application/x-fictionbook+xml",
  pdf: "application/pdf",
  txt: "text/plain",
};

/** The largest file of a book, in bytes; the server's own limit. */
export const MAX_BOOK_BYTES = 200 * 1024 * 1024;

/** What a quote is marked with. */
export const QUOTE_COLOURS = ["yellow", "green", "blue", "pink"] as const;
export type QuoteColour = (typeof QUOTE_COLOURS)[number];

/** Why a file is no book for us. */
export type BookProblem = "unknown" | "protected" | "damaged" | "too-large";
export class BookError extends Error {
  constructor(
    readonly reason: BookProblem,
    options?: ErrorOptions,
  ) {
    super(`book: ${reason}`, options);
  }
}

/** A place in a book: the section (a PDF's page) and a character of its text. */
export interface Spot {
  s: number;
  o: number;
}
export const isBefore = (a: Spot, b: Spot): boolean => a.s < b.s || (a.s === b.s && a.o < b.o);

/** Where to open: a place, a share of a section (0 to 1), or something of the book's own by its name. */
export type Target = Spot | { s: number; share: number } | { s: number; id: string };

export interface TocItem {
  title: string;
  depth: number;
  s: number;
  /** What inside the section it points to; without it, its beginning. */
  id?: string;
}

/** What the shelf learns from a file. */
export interface BookFacts {
  title: string;
  author: string;
  pages: number;
  cover: Blob | null;
}

/** One section of a text, ready to be shown: markup of ours only, which is cloned and never changed. */
export interface Chapter {
  readonly root: HTMLElement;
  /** How many characters it has, as `TextIndex` counts them. */
  readonly length: number;
}

export interface TextBook {
  readonly kind: "text";
  readonly title: string;
  readonly author: string;
  /** For the hyphens and the voice; "" when the book does not say. */
  readonly lang: string;
  /** The weight of each section in the whole: its size. */
  readonly weights: readonly number[];
  readonly toc: readonly TocItem[];
  /** What is left of the book's own stylesheets (`book-css.ts`). */
  readonly css: string;
  load(s: number): Promise<Chapter>;
  /** Where a link leads, as it stands in `data-href` of a section; null = nowhere we know. */
  follow(href: string, s: number): { s: number; id?: string } | null;
  /** The note a link asks for, to be shown in place; null when it leads to a part of the book. */
  note(href: string, s: number): Promise<HTMLElement | null>;
  cover(): Promise<Blob | null>;
  close(): void;
}

/** Characters on a page of a book without pages of its own: about a paperback's. */
export const CHARS_PER_PAGE = 1_800;
