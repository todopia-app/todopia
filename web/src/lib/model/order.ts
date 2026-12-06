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
 * The live children of one task, order kept: the sibling set of a subtask drop (`childrenOf`
 * includes trashed rows, and a rebalance never writes one).
 */
export function liveChildren(children: readonly Task[]): Task[] {
  return children.filter((t) => !t.deletedAt);
}
