import { Op } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";

interface Entry {
  seq: number;
  mutation: Mutation;
}

const EMPTY: readonly Mutation[] = [];

const isBatchOp = (m: Mutation): boolean => (m.op === Op.RESTORE || m.op === Op.PURGE) && m.trashBatchId !== "";

/**
 * Pending mutations in send order. `seq` is a process-local counter that fixes the order within
 * this instance and is never persisted: several tabs share one IndexedDB, so the persisted key is
 * the mutation's `clientMutId` (UUIDv7: unique and time-ordered), and a restored outbox is ordered
 * by it (code-unit order). Indexed by entity id and trash batch id so overlay lookups stay O(1).
 */
export class Outbox {
  // Insertion-ordered Map preserves send order with O(1) lookup and deletion.
  #entries = new Map<string, Entry>();
  #byEntity = new Map<string, Entry[]>();
  #byBatch = new Map<string, Entry[]>();
  #next = 1;

  #push(map: Map<string, Entry[]>, key: string, e: Entry): void {
    const l = map.get(key);
    if (l) l.push(e);
    else map.set(key, [e]);
  }

  #drop(map: Map<string, Entry[]>, key: string, e: Entry): void {
    const l = map.get(key);
    if (!l) return;
    const i = l.indexOf(e);
    if (i >= 0) l.splice(i, 1);
    if (l.length === 0) map.delete(key);
  }

  enqueue(mutation: Mutation): number {
    const seq = this.#next++;
    const e: Entry = { seq, mutation };
    this.#entries.set(mutation.clientMutId, e);
    this.#push(this.#byEntity, mutation.id, e);
    if (isBatchOp(mutation)) this.#push(this.#byBatch, mutation.trashBatchId, e);
    return seq;
  }

  has(clientMutId: string): boolean {
    return this.#entries.has(clientMutId);
  }

  get(clientMutId: string): Mutation | undefined {
    return this.#entries.get(clientMutId)?.mutation;
  }

  get size(): number {
    return this.#entries.size;
  }

  /** Server accepted the mutation: drop it. Returns whether it was pending (duplicate acks are safe). */
  ack(clientMutId: string): boolean {
    return this.reject(clientMutId) !== undefined;
  }

  /** Drop the mutation and return it (undefined if it is not pending). */
  reject(clientMutId: string): Mutation | undefined {
    const e = this.#entries.get(clientMutId);
    if (e === undefined) return undefined;
    this.#entries.delete(clientMutId);
    this.#drop(this.#byEntity, e.mutation.id, e);
    if (isBatchOp(e.mutation)) this.#drop(this.#byBatch, e.mutation.trashBatchId, e);
    return e.mutation;
  }

  pendingFor(id: string): Mutation[] {
    const l = this.#byEntity.get(id);
    return l ? l.map((e) => e.mutation) : [];
  }

  /** Pending mutations for entity `id` plus any batch ops for `batch`, in send (`seq`) order without duplicates. */
  pendingForWithBatch(id: string, batch: string): readonly Mutation[] {
    const a = this.#byEntity.get(id);
    const b = batch !== "" ? this.#byBatch.get(batch) : undefined;
    if (!a && !b) return EMPTY;
    if (!b) return a!.map((e) => e.mutation);
    if (!a) return b.map((e) => e.mutation);
    const merged = [...a];
    for (const e of b) if (!a.includes(e)) merged.push(e);
    merged.sort((x, y) => x.seq - y.seq);
    return merged.map((e) => e.mutation);
  }

  all(): Mutation[] {
    return Array.from(this.#entries.values(), (e) => e.mutation);
  }

  /** Replace the contents with persisted mutations, ordered by `clientMutId`. */
  restore(mutations: readonly Mutation[]): void {
    const sorted = [...mutations].sort((a, b) =>
      a.clientMutId < b.clientMutId ? -1 : a.clientMutId > b.clientMutId ? 1 : 0,
    );
    this.#next = 1;
    this.#entries.clear();
    this.#byEntity.clear();
    this.#byBatch.clear();
    for (const mutation of sorted) this.enqueue(mutation);
  }
}
