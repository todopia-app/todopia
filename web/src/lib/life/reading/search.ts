import type { OpenBook } from "./open";
import { readable, TextIndex } from "./text-index";

export interface Found {
  s: number;
  o: number;
  /** Where it ends. */
  e: number;
  /** How far into its section it is, 0 to 1. */
  inside: number;
  before: string;
  match: string;
  after: string;
}

/** Nobody reads through more. */
export const MOST_FOUND = 300;
const AROUND = 42;

/** What is typed, as it may stand in the text: any space, either ё, either quote, small or capital. */
export function patternOf(query: string): RegExp | null {
  const typed = query.trim().replace(/\s+/g, " ");
  if (typed.length < 2 && !/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u.test(typed)) return null;
  const source = typed
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/[её]/giu, "[её]")
    .replace(/['’‘]/g, "['’‘]")
    .replace(/["“”«»„]/g, '["“”«»„]')
    .replace(/[-–—]/g, "[-–—]")
    .replaceAll(" ", "\\s+");
  return new RegExp(source, "giu");
}

/** Finds in the whole book, from its beginning, telling as it goes. `signal` ends it. */
export async function* search(book: OpenBook, query: string, signal: AbortSignal): AsyncGenerator<Found> {
  const pattern = patternOf(query);
  if (!pattern) return;
  let count = 0;
  const sections = book.kind === "pdf" ? book.pages : book.weights.length;
  for (let s = 0; s < sections && !signal.aborted; s++) {
    const { text, origin, length } = await readableSection(book, s).catch(() => ({ text: "", origin: (i: number) => i, length: 1 }));
    for (const found of text.matchAll(pattern)) {
      if (signal.aborted || ++count > MOST_FOUND) return;
      const [from, to] = [found.index, found.index + found[0].length];
      yield { s, o: origin(from), e: origin(to - 1) + 1, inside: origin(from) / length, before: start(text.slice(Math.max(0, from - AROUND), from)), match: flat(found[0]), after: flat(text.slice(to, to + AROUND)) };
    }
  }
}

const flat = (text: string): string => text.replace(/\s+/g, " ");
/** Not from the middle of a word. */
const start = (text: string): string => (text.length < AROUND ? flat(text) : flat(text).replace(/^\S*\s/, ""));

/** The words of a section as they are read, with the way back to its characters. */
export async function readableSection(book: OpenBook, s: number) {
  if (book.kind === "text") {
    const index = new TextIndex((await book.load(s)).root);
    return { ...readable(index), length: index.length };
  }
  const lines = document.createElement("div");
  for (const line of await book.text(s)) lines.append(Object.assign(document.createElement("span"), { textContent: line }));
  const index = new TextIndex(lines);
  return { ...readable(index, true), length: index.length };
}
