import { TextIndex } from "./text-index";
import type { Chapter } from "./types";

/** The sections that were read last, each made once: turning back and forth over a border, and the three sheets of a turn. */
const KEPT = 8;

export function chapters(make: (s: number) => Promise<HTMLElement>): (s: number) => Promise<Chapter> {
  const kept = new Map<number, Promise<Chapter>>();
  return (s) => {
    let chapter = kept.get(s);
    if (chapter) kept.delete(s);
    else {
      chapter = make(s).then((root) => ({ root, length: new TextIndex(root).length }));
      chapter.catch(() => kept.delete(s));
    }
    kept.set(s, chapter);
    const [oldest] = kept.keys();
    if (kept.size > KEPT && oldest !== undefined) kept.delete(oldest);
    return chapter;
  };
}
