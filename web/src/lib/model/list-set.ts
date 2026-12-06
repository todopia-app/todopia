import { evenKeys, keyBetween } from "../core/order";
import { listTreeOrder, topmostLists, trashCounts, type ListTree } from "./list";
import { MAX_KEY_LENGTH, type Keyed } from "./order";

// The builders only the list set forms' step uses (list multi-selection, ADR 0039): reached only through the lazy
// `list-set` chunk (`commands/list-set-step.ts`, loaded by `commands/list-set-chunk.ts`), never by the shell
// (`scripts/check-entry.mjs` `listSetSources`), as `duplicate.ts` is duplicate tasks' and `note.ts` convert's.

/**
 * The keys for dropping `n` items together at `index` among `others`: the target siblings without any
 * moved item, in order; `index` counts them and clamps to `[0, others.length]`. `keys` are `n` ascending
 * keys between `others[index - 1]` and `others[index]`, `changed` empty. Equal or out-of-order neighbours,
 * or a key past MAX_KEY_LENGTH, rebalance (ADR 0006): `evenKeys` over the merged order, `keys` the moved
 * slots', `changed` every `others` row whose key changes.
 */
export function keysForGroupDrop(others: readonly Keyed[], n: number, index: number): { keys: string[]; changed: Keyed[] } {
  const at = Math.max(0, Math.min(index, others.length));
  const a = others[at - 1]?.sortKey ?? null;
  const b = others[at]?.sortKey ?? null;
  if (a === null || b === null || a < b) {
    const keys: string[] = [];
    let lo = a;
    for (let i = 0; i < n; i++) {
      lo = keyBetween(lo, b);
      keys.push(lo);
    }
    if (keys.every((k) => k.length <= MAX_KEY_LENGTH)) return { keys, changed: [] };
  }
  const all = evenKeys(others.length + n);
  const changed: Keyed[] = [];
  others.forEach((row, i) => {
    const key = all[i < at ? i : i + n]!;
    if (row.sortKey !== key) changed.push({ id: row.id, sortKey: key });
  });
  return { keys: all.slice(at, at + n), changed };
}

/**
 * What deleting a list set takes along: the selected lists, their live sublists that are not selected
 * themselves, and the live tasks (subtasks included) of every topmost subtree, each once (the topmost
 * subtrees are disjoint).
 */
export function setTrashCounts(e: ListTree, ids: readonly string[]): { selected: number; lists: number; tasks: number } {
  const selected = listTreeOrder(e, ids).length;
  const top = topmostLists(e, ids);
  let lists = 0;
  let tasks = 0;
  for (const l of top) {
    const c = trashCounts(e, l.id);
    lists += c.lists;
    tasks += c.tasks;
  }
  return { selected, lists: lists - (selected - top.length), tasks };
}
