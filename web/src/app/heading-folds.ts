import { HEADING_FOLDS_KEY, parseHeadingFolds, serializeHeadingFolds, withHeadingFolds, type HeadingFoldMap } from "../lib/model/heading-fold-store";
import type { HeadingFolds } from "../lib/model/heading-folds";

/**
 * The folded headings of descriptions on this device (`model/heading-folds.ts`), in `storage` (the
 * shell's: `localStorage`, or the demo's memory; `null` = nothing persists, folds last while the
 * page does). Read at the first use, written on every change; blocked storage keeps them in memory.
 */
export function createHeadingFolds(storage: Storage | null): HeadingFolds {
  let folds: HeadingFoldMap | undefined;
  const all = (): HeadingFoldMap => {
    if (folds) return folds;
    try {
      folds = parseHeadingFolds(storage?.getItem(HEADING_FOLDS_KEY) ?? null);
    } catch {
      folds = new Map();
    }
    return folds;
  };
  return {
    get: (taskId) => all().get(taskId) ?? [],
    set(taskId, keys) {
      const before = all().get(taskId) ?? [];
      if (before.length === keys.length && before.every((k, i) => k === keys[i])) return;
      folds = withHeadingFolds(all(), taskId, keys);
      try {
        storage?.setItem(HEADING_FOLDS_KEY, serializeHeadingFolds(folds));
      } catch {
        // Quota or blocked: the folds still hold for this page load.
      }
    },
  };
}
