import { isQuote } from "../../../life/reading/marks";
import type { Mark } from "../../../life/domain/types";
import type { Paper, Sheet } from "./paper";

// What is marked in the text is painted by the browser over it (CSS Custom Highlights, `reader.css`): the text itself is never
// changed, so its characters keep their numbers. A browser without them shows the marks in their list only.

export interface Passage {
  s: number;
  from: number;
  to: number;
}
export interface Ink {
  quotes: readonly Mark[];
  /** What the search has found and the person has gone to. */
  found: Passage | null;
  /** The sentence that is being read aloud. */
  spoken: Passage | null;
}

const NAMES = ["yellow", "green", "blue", "pink", "found", "spoken"] as const;
type Name = (typeof NAMES)[number];
const nameOf = (name: Name) => `tp-book-${name}`;

export function paint(paper: Paper, sheets: readonly Sheet[], { quotes, found, spoken }: Ink): void {
  if (typeof Highlight === "undefined" || !CSS.highlights) return;
  const ranges = Object.fromEntries(NAMES.map((name) => [name, [] as Range[]])) as Record<Name, Range[]>;
  for (const sheet of sheets) {
    for (const { s, index } of paper.texts(sheet)) {
      const add = (name: Name, passage: Passage) => {
        const range = passage.s === s ? index.range(passage.from, passage.to) : null;
        if (range) ranges[name].push(range);
      };
      for (const mark of quotes) if (isQuote(mark)) add(mark.c ?? "yellow", { s: mark.s, from: mark.o, to: mark.e });
      if (found) add("found", found);
      if (spoken) add("spoken", spoken);
    }
  }
  NAMES.forEach((name, priority) => {
    const highlight = new Highlight(...ranges[name]);
    highlight.priority = priority;
    CSS.highlights.set(nameOf(name), highlight);
  });
}

export function wipe(): void {
  for (const name of NAMES) CSS.highlights?.delete(nameOf(name));
}
