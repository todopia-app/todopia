import { evenKeys, keyBetween } from "../core/order";
import type { Task } from "../core/pb/todopia/sync/v1/entities_pb";

/** A rebalance replaces a key that would grow beyond this many characters (ADR 0006). */
export const MAX_KEY_LENGTH = 24;

export interface Keyed {
  id: string;
  sortKey: string;
}

export type DropKeys =
  | { kind: "key"; sortKey: string }
  // sortKey is the moved item's; changed excludes it and every row whose key stays as it is.
  | { kind: "rebalance"; sortKey: string; changed: Keyed[] };

/**
 * The key for dropping `movedId` at `index` among `siblings`: the live set in order, which may
 * contain `movedId`; `index` counts the set without it. An index past the end appends
 * (`END_INDEX` in `drop.ts` relies on it); a negative index clamps to 0. A plain key between the neighbours when
 * one exists and is short enough, otherwise a rebalance of the whole set (ADR 0006): neighbours
 * that are equal or out of order (two devices appended concurrently) or a key past
 * MAX_KEY_LENGTH.
 */
export function keyForDrop(siblings: readonly Keyed[], movedId: string, index: number): DropKeys {
  const others = siblings.filter((s) => s.id !== movedId);
  const at = Math.max(0, Math.min(index, others.length));
  const a = others[at - 1]?.sortKey ?? null;
  const b = others[at]?.sortKey ?? null;
  if (a === null || b === null || a < b) {
    const key = keyBetween(a, b);
    if (key.length <= MAX_KEY_LENGTH) return { kind: "key", sortKey: key };
  }
  const order = [...others.slice(0, at), { id: movedId, sortKey: "" }, ...others.slice(at)];
  const keys = evenKeys(order.length);
  const changed: Keyed[] = [];
  order.forEach((row, i) => {
    if (row.id !== movedId && row.sortKey !== keys[i]) changed.push({ id: row.id, sortKey: keys[i]! });
  });
  return { kind: "rebalance", sortKey: keys[at]!, changed };
}

/**
 * The keys a drop writes into an ordered group whose items may be unkeyed (item id → key; ADR 0021's materialization,
 * the calendar's header order and a goal's steps): `group` in its shown order (the keyed items first, by key, then the
 * never-ordered ones), `moved` (in the group or not yet) stands right after the item `after` (`null`: the top; an
 * `after` not in the group: the bottom). The unkeyed items ABOVE the drop get keys after the last keyed one, in their
 * order, so the group reads exactly as dropped; unkeyed items below it stay unkeyed (they already sort after every keyed
 * one). Keyed items keep theirs unless `keyForDrop` rebalances the group (ADR 0006). `null` when `moved` is already there.
 */
export function orderDropKeys(group: readonly { id: string; key?: string }[], moved: string, after: string | null): Map<string, string> | null {
  let last: string | null = null;
  const unkeyed = new Map<string, string>();
  const keyed: Keyed[] = group.map((i) => {
    if (i.key !== undefined) return { id: i.id, sortKey: (last = i.key) };
    last = keyBetween(last, null);
    unkeyed.set(i.id, last);
    return { id: i.id, sortKey: last };
  });
  const others = keyed.filter((k) => k.id !== moved);
  const found = after === null ? -1 : others.findIndex((k) => k.id === after);
  const index = after === null ? 0 : found < 0 ? others.length : found + 1;
  // Among the others, the moved item stands at its own index in the group: there already.
  if (keyed.findIndex((k) => k.id === moved) === index) return null;
  const drop = keyForDrop(keyed, moved, index);
  const out = new Map<string, string>();
  for (const k of others.slice(0, index)) {
    const key = unkeyed.get(k.id);
    if (key !== undefined) out.set(k.id, key);
  }
  if (drop.kind === "rebalance") for (const c of drop.changed) out.set(c.id, c.sortKey);
  out.set(moved, drop.sortKey);
  return out;
}

/**
 * The live children of one task, order kept: the sibling set of a subtask drop (`childrenOf`
 * includes trashed rows, and a rebalance never writes one).
 */
export function liveChildren(children: readonly Task[]): Task[] {
  return children.filter((t) => !t.deletedAt);
}
