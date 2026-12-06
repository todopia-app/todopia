/** A row key's kind: the part before `:` (`t`, `l`, `d`, `g`), or "" for `draft` / `new-list`. */
const kindOf = (key: string) => {
  const i = key.indexOf(":");
  return i < 0 ? "" : key.slice(0, i);
};

/**
 * Where keyboard focus goes when the row `held` (which had it) left the rendered rows: itself if it
 * only moved (e.g. un-completed into the open section), else the next row of the same kind that
 * is still there, else the previous one; undefined when none survives. `prev` and `next` are the
 * sidebar's row keys (`model/sidebar` `Row.key`) in order, before and after the change. "Same kind"
 * keeps a task's focus on tasks and a list's on lists (never a header, a toggle or "New list");
 * a key without a kind (the draft) may go to any row. O(n).
 */
export function focusTarget(prev: readonly string[], next: readonly string[], held: string): string | undefined {
  const at = prev.indexOf(held);
  if (at < 0) return undefined;
  const alive = new Set(next);
  if (alive.has(held)) return held;
  const kind = kindOf(held);
  const fits = (key: string) => alive.has(key) && (kind === "" || kindOf(key) === kind);
  for (let i = at + 1; i < prev.length; i++) if (fits(prev[i]!)) return prev[i];
  for (let i = at - 1; i >= 0; i--) if (fits(prev[i]!)) return prev[i];
  return undefined;
}
