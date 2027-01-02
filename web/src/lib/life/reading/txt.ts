import { chapters } from "./chapters";
import { decodePlain } from "./letters";
import { BookError, type TextBook } from "./types";

// Plain text: paragraphs, and nothing else is guessed.

/** What is laid out at once. A long text breaks here, between two paragraphs. */
const PIECE = 60_000;

/** Lines that were broken by hand are joined when empty lines part the paragraphs; else every line is one. */
export function paragraphsOf(text: string): string[] {
  const clean = text.replace(/\r\n?/g, "\n").replaceAll("\0", "");
  const parted = (clean.match(/\n[ \t]*\n/g)?.length ?? 0) * 12 > (clean.match(/\n/g)?.length ?? 0);
  return clean
    .split(parted ? /\n[ \t]*\n+/ : /\n+/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export async function openTxt(file: Blob): Promise<TextBook> {
  const paragraphs = paragraphsOf(decodePlain(new Uint8Array(await file.arrayBuffer())));
  if (!paragraphs.length) throw new BookError("damaged");
  const pieces: string[][] = [[]];
  let size = 0;
  for (const paragraph of paragraphs) {
    if (size > PIECE) {
      pieces.push([]);
      size = 0;
    }
    pieces.at(-1)!.push(paragraph);
    size += paragraph.length;
  }
  return {
    kind: "text",
    title: "",
    author: "",
    lang: "",
    weights: pieces.map((piece) => piece.reduce((sum, { length }) => sum + length, 0)),
    toc: [],
    css: "",
    load: chapters((s) => {
      const root = document.createElement("div");
      for (const paragraph of pieces[s]!) {
        const p = document.createElement("p");
        p.textContent = paragraph;
        root.append(p);
      }
      return Promise.resolve(root);
    }),
    follow: () => null,
    note: () => Promise.resolve(null),
    cover: () => Promise.resolve(null),
    close() {},
  };
}
