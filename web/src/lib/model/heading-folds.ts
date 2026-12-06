// Folded headings of task descriptions (owner 2026-11-24): a heading of level 1–3 folds the blocks
// under it, up to the next heading of the same or a higher level. A fold is this device's view of a
// description, never part of it: the markdown does not change and nothing syncs. The device keeps
// the folds per task (`heading-fold-store.ts`).
//
// A heading is named by its level, its text and how many headings of that level and text come
// before it (`foldKeys`), not by its position: text typed above a folded heading (here or on another
// device) keeps it folded; renaming the heading unfolds it. Android names headings the same way
// (`HeadingFolds.kt`).

/** A heading of the description: its level (1–3) and its plain text. */
export interface FoldHeading {
  level: number;
  text: string;
}

/** The fold key of each heading, in document order: `level|n|text`, `n` counting earlier equal headings. */
export function foldKeys(headings: readonly FoldHeading[]): string[] {
  const seen = new Map<string, number>();
  return headings.map(({ level, text }) => {
    const id = `${level}|${text}`;
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return `${level}|${n}|${text}`;
  });
}

/**
 * Which top-level blocks a set of folded headings hides: `levels[i]` is block `i`'s heading level
 * (0 = not a heading), `folded[i]` whether it is a folded heading. A folded heading hides what
 * follows up to the next heading of its level or higher; a hidden heading stays hidden whatever its
 * own fold, and its fold still counts once it shows again.
 */
export function hiddenBlocks(levels: readonly number[], folded: readonly boolean[]): boolean[] {
  const hidden: boolean[] = [];
  let hiding = 0; // the level of the folded heading hiding blocks now; 0 = none
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i]!;
    if (hiding && level > 0 && level <= hiding) hiding = 0;
    hidden.push(hiding > 0);
    if (!hiding && level > 0 && folded[i]) hiding = level;
  }
  return hidden;
}

/** The device's folds, per task (`app/heading-folds.ts` keeps them in `localStorage`). */
export interface HeadingFolds {
  get(taskId: string): readonly string[];
  set(taskId: string, keys: readonly string[]): void;
}
