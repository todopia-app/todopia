import { formatOf } from "./format";
import type { PdfBook } from "./pdf";
import { BookError, CHARS_PER_PAGE, type BookFacts, type BookFormat, type TextBook } from "./types";

export type OpenBook = TextBook | PdfBook;

/** Opens a book for reading. Rejects with a `BookError` when it cannot be read. */
export async function openBook(file: Blob, format?: BookFormat): Promise<OpenBook> {
  try {
    switch (format ?? (await formatOf(file))) {
      case "epub":
        return await (await import("./epub")).openEpub(file);
      case "fb2":
        return await (await import("./fb2")).openFb2(file);
      case "txt":
        return await (await import("./txt")).openTxt(file);
      case "pdf":
        return await (await import("./pdf")).openPdf(file);
    }
  } catch (cause) {
    // A chunk that did not come is the network's fault, not the book's.
    if (cause instanceof BookError || (cause instanceof TypeError && /import|module|fetch/i.test(cause.message))) throw cause;
    throw new BookError("damaged", { cause });
  }
}

/** `War_and_Peace.fb2.zip` → `War and Peace`: what a book is called when it does not say. */
export const titleOfFile = (name: string): string =>
  name
    .replace(/(\.fb2)?\.\w{2,5}$/i, "")
    .replace(/_+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** What the shelf says of a file: read once, when it is added. */
export async function factsOf(file: Blob, format: BookFormat, name: string): Promise<BookFacts> {
  const book = await openBook(file, format);
  try {
    const cover = await book.cover().catch(() => null);
    return { title: book.title || titleOfFile(name), author: book.author, pages: book.kind === "pdf" ? book.pages : await pagesOf(book), cover };
  } finally {
    book.close();
  }
}

async function pagesOf(book: TextBook): Promise<number> {
  let length = 0;
  for (let s = 0; s < book.weights.length; s++) length += await book.load(s).then((chapter) => chapter.length, () => 0);
  return Math.max(1, Math.ceil(length / CHARS_PER_PAGE));
}
