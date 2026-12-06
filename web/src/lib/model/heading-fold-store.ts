// The device's entry of folded headings (`heading-folds.ts`): task id → fold keys in one `localStorage`
// value, at most `MAX_FOLDED_TASKS` tasks, least recently changed dropped first. Apart from the fold
// rules so the shell, which owns the storage (`app/heading-folds.ts`), carries only this.

export const HEADING_FOLDS_KEY = "tp.headingFolds";
export const MAX_FOLDED_TASKS = 200;

/** The stored folds: task id → fold keys, least recently changed first. */
export type HeadingFoldMap = Map<string, string[]>;

/** Reads the stored entry; anything malformed reads as no folds. */
export function parseHeadingFolds(raw: string | null): HeadingFoldMap {
  const out: HeadingFoldMap = new Map();
  if (!raw) return out;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!Array.isArray(data)) return out;
  for (const e of data) {
    if (!Array.isArray(e) || typeof e[0] !== "string" || !Array.isArray(e[1])) continue;
    const keys = (e[1] as unknown[]).filter((k): k is string => typeof k === "string");
    if (keys.length > 0) out.set(e[0], keys);
  }
  return out;
}

export function serializeHeadingFolds(m: HeadingFoldMap): string {
  return JSON.stringify([...m]);
}

/** `m` with `taskId`'s folds set to `keys` (none removes the task), most recent last, at most `MAX_FOLDED_TASKS`. */
export function withHeadingFolds(m: HeadingFoldMap, taskId: string, keys: readonly string[]): HeadingFoldMap {
  const out: HeadingFoldMap = new Map(m);
  out.delete(taskId);
  if (keys.length > 0) out.set(taskId, [...keys]);
  for (const id of out.keys()) {
    if (out.size <= MAX_FOLDED_TASKS) break;
    out.delete(id);
  }
  return out;
}
