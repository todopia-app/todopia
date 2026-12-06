import { fromBinary, toBinary } from "@bufbuild/protobuf";
import { unwrap, wrap } from "idb";
import type { IDBPDatabase } from "idb";
import type { Task, TaskTag } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { KINDS, kindOf, type Entity, type Kind } from "./rebase";

export type MetaValue = string | number | bigint;

/** The kinds the device archive holds (ADR 0014): old done tasks and their links. */
export type ArchiveKind = "task" | "task_tag";
/** A position in one workspace's archive (key order: kind, then id). */
export interface ArchiveKey {
  kind: ArchiveKind;
  id: string;
}
/** An archived row; `rev` is the `sync_id` of the archive page it came from. */
export interface ArchiveRow {
  kind: ArchiveKind;
  row: Entity;
  rev: bigint;
}

/**
 * `rev` is the sync_id of the change that produced the row (snapshot rows: the snapshot's
 * sync_id). Several tabs share one database, so a commit never overwrites a row with a lower rev
 * (a lagging tab must not undo a newer tab), and a delete with a rev leaves a tombstone of that rev
 * so an older put cannot resurrect the row. `monotonic` meta values (the cursor) never move
 * backwards. Both checks happen inside the commit transaction. `workspaceId` scopes outbox entries:
 * tabs of different workspaces share the same `outbox` store.
 */
export type Write =
  | { type: "putEntity"; kind: Kind; row: Entity; rev?: bigint }
  | { type: "delEntity"; kind: Kind; id: string; rev?: bigint; workspaceId?: string }
  /** Drop a tombstone, but only while the stored record is still that very tombstone (same rev). */
  | { type: "pruneTombstone"; kind: Kind; id: string; rev: bigint }
  | { type: "putOutbox"; mutation: Mutation; workspaceId?: string }
  | { type: "delOutbox"; clientMutId: string }
  | { type: "putMeta"; key: string; value: MetaValue; monotonic?: boolean; ifMeta?: IfMeta }
  /**
   * Store an archived row (ADR 0014), guarded in the commit transaction: skipped while `entities`
   * holds a live row for it or a tombstone newer than `rev`, or the archive a higher rev, or
   * `ifMeta` no longer holds.
   */
  | { type: "putArchive"; kind: ArchiveKind; row: Entity; rev: bigint; ifMeta?: IfMeta };

/**
 * A write that lands only while meta `key` still equals `value` (an absent value equals `""`),
 * checked in the commit transaction. The archive pull's writes carry the generation of the pass
 * (`archiveGen:<ws>`, which `replaceWorkspace` sets): a pass that started before another tab's
 * replace writes nothing afterwards.
 */
export interface IfMeta {
  key: string;
  value: string;
}

export interface Loaded {
  entities: { kind: Kind; row: Entity }[];
  /** Ordered by clientMutId (code units). */
  outbox: Mutation[];
  meta: Map<string, MetaValue>;
}

export interface PersistenceOptions {
  /**
   * Called when durability is lost (IndexedDB unavailable, a commit failed, the connection was
   * closed or upgraded by another tab) and when a write or a stored record could not be encoded
   * or decoded. Never throws into the persistence layer.
   */
  onDurabilityLost?: (err: unknown) => void;
}

export interface Persistence {
  /** Everything stored; with `workspaceId`, only that workspace's outbox entries. */
  load(workspaceId?: string): Promise<Loaded>;
  /**
   * Replace everything stored for one workspace with a snapshot, in ONE transaction and bypassing
   * the rev/cursor guards: deletes the workspace's rows and tombstones, writes `rows` with
   * rev = `cursor`, tombstones (at that rev) the rows that were removed, and sets
   * `cursor:<workspaceId>` to `cursor` even if it moves backwards. Used by every bootstrap (first
   * start and after ResetRequired); delta writes keep the guards. It also clears the workspace's
   * archive and its pull state (meta `archive:<workspaceId>`) and sets meta
   * `archiveGen:<workspaceId>` to `archiveGen`: the pull's writes are conditioned on it (`IfMeta`),
   * so a pass another tab started before this replace stores nothing afterwards. Pending queued
   * writes are flushed first. Never rejects.
   */
  replaceWorkspace(
    workspaceId: string,
    rows: readonly { kind: Kind; row: Entity }[],
    cursor: bigint,
    archiveGen: string,
  ): Promise<void>;
  /**
   * One workspace's archive in key order (every task, then every link), at most `limit` records
   * per call; `next` (absent on the last call) continues after them. Flushes queued writes first.
   * An undecodable record is reported and skipped. Never rejects.
   */
  readArchive(
    workspaceId: string,
    after: ArchiveKey | undefined,
    limit: number,
  ): Promise<{ rows: ArchiveRow[]; next?: ArchiveKey }>;
  /** The archived rows of these keys, in the order asked; missing keys are skipped. As `readArchive`. */
  archiveGet(workspaceId: string, keys: readonly ArchiveKey[]): Promise<ArchiveRow[]>;
  /**
   * The archived rows owned by these ids: a task's links and its direct subtasks (`""`: the
   * top-level tasks), per owner in key order. As `readArchive`.
   */
  archiveByOwner(workspaceId: string, owners: readonly string[]): Promise<ArchiveRow[]>;
  /** Buffer a write; writes to the same key coalesce (last wins) and flush once per frame. */
  queue(write: Write): void;
  /** Write everything buffered; resolves when it is stored. Never rejects. */
  flush(): Promise<void>;
  /**
   * The page-hide path (ADR 0010 amendment): the page may be unloaded right after the event, so
   * the local changes still buffered (the newest `putOutbox` of every outbox entry not yet stored,
   * including batches whose commit is still running or waiting) are written at once, inside the
   * caller's event handler: one transaction created synchronously, blind puts, no read before
   * them, committed explicitly. Then everything (those puts again, idempotent) goes through the
   * normal guarded `flush()`. Synchronous; never throws.
   */
  flushOnHide(): void;
  /**
   * False for the in-memory fallback, or once IndexedDB failed. After the first failure no more
   * writes go to IndexedDB (a later batch must never land without an earlier one); the rest of
   * the session lives in memory.
   */
  readonly durable: boolean;
  /** Flush, then release the IndexedDB connection. Later writes are ignored. Never rejects. */
  close(): Promise<void>;
}

const DB_NAME = "todopia";
const DB_VERSION = 2;
const OPEN_TIMEOUT_MS = 2000;
// rAF is paused in background tabs, so a timer backs it up to avoid holding writes indefinitely.
const FRAME_FALLBACK_MS = 16;
const BACKGROUND_FLUSH_MS = 250;
// A tombstone is only pruned at load once the stored cursor is this many sync ids past it.
const TOMBSTONE_MARGIN = 1000n;

// Stored form: protobuf binary, encoded once in queue(), so the stored value is an immutable
// snapshot independent of the caller's object.
// `data: null` is a tombstone (a delete that carried a rev).
type EntityRec = { kind: Kind; id: string; data: Uint8Array | null; rev?: bigint; ws?: string };
type OutboxRec = { id: string; ws?: string; data: Uint8Array };
// Key `[ws, kind, id]`; index `byOwner` `[ws, owner]`: a link's task, a task's parent ("" at the
// top level), so one index read answers a task's links and its direct subtasks.
type ArchiveRec = { ws: string; kind: ArchiveKind; id: string; owner: string; rev: bigint; data: Uint8Array };
type OutboxPut = { type: "putOutbox"; id: string; ws: string; data: Uint8Array };
type Stored =
  | { type: "putEntity"; kind: Kind; id: string; data: Uint8Array; rev: bigint; ws: string }
  | { type: "delEntity"; kind: Kind; id: string; rev?: bigint; ws: string }
  | { type: "pruneTombstone"; kind: Kind; id: string; rev: bigint }
  | { type: "putArchive"; rec: ArchiveRec; ifMeta?: IfMeta }
  | OutboxPut
  | { type: "delOutbox"; id: string }
  | { type: "putMeta"; key: string; value: MetaValue; monotonic?: boolean; ifMeta?: IfMeta };

/** What `load` reads. The archive is never part of it (never hydrated, ADR 0014). */
interface Raw {
  entities: EntityRec[];
  outbox: OutboxRec[];
  meta: Map<string, MetaValue>;
}

function isArchiveKind(kind: string): kind is ArchiveKind {
  return kind === "task" || kind === "task_tag";
}

/** Code-unit order of `(kind, id)`: IndexedDB's key order within one workspace. */
function compareArchive(a: ArchiveRec, b: ArchiveRec): number {
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** What a guarded write competes with, read in the commit's transaction before any write. */
interface Seen {
  entity?: EntityRec;
  archive?: ArchiveRec;
  meta?: unknown;
  /** The stored value of the write's `ifMeta` key. */
  guard?: unknown;
}

/** One request of a guarded commit, decided by `planWrites`. */
type Op =
  | { store: "entities"; put: EntityRec }
  | { store: "entities"; del: [Kind, string] }
  | { store: "archive"; put: ArchiveRec }
  | { store: "archive"; del: [string, ArchiveKind, string] }
  | { store: "outbox"; put: OutboxRec }
  | { store: "outbox"; del: string }
  | { store: "meta"; put: MetaValue; key: string };

/**
 * The guard rules, shared by IndexedDB and memory: `seen[i]` is what `writes[i]` competes with,
 * read before any write of the batch. A row is never overwritten by a lower rev; a delete with a
 * rev leaves a tombstone; a monotonic meta value never moves backwards; every entity write of a
 * task or link that happens drops its archive row (ADR 0014: `archive` and `entities` are
 * disjoint), and a `putArchive` lands only without a live entity row, a newer tombstone or a
 * higher archive rev; a write with `ifMeta` (the pull's cursor and rows) lands only while that meta
 * value still holds. Coalescing leaves one write per entity key and one per archive key in a
 * batch, but a row's entity write and its `putArchive` may share one: whichever comes second sees
 * what the first did.
 */
function planWrites(writes: readonly Stored[], seen: readonly Seen[]): Op[] {
  const ops: Op[] = [];
  const entityNow = new Map<string, EntityRec | undefined>(); // `kind:id`, after this batch's writes
  const archiveNow = new Map<string, ArchiveRec | undefined>(); // `ws:kind:id`
  const entityOf = (kind: Kind, id: string, i: number) => {
    const k = `${kind}:${id}`;
    return entityNow.has(k) ? entityNow.get(k) : seen[i]?.entity;
  };
  const putEntity = (rec: EntityRec) => {
    ops.push({ store: "entities", put: rec });
    entityNow.set(`${rec.kind}:${rec.id}`, rec);
    dropArchive(rec.ws ?? "", rec.kind, rec.id);
  };
  const dropArchive = (ws: string, kind: Kind, id: string) => {
    if (!isArchiveKind(kind)) return;
    ops.push({ store: "archive", del: [ws, kind, id] });
    archiveNow.set(`${ws}:${kind}:${id}`, undefined);
  };
  for (const [i, w] of writes.entries()) {
    if ((w.type === "putArchive" || w.type === "putMeta") && w.ifMeta && (seen[i]?.guard ?? "") !== w.ifMeta.value) continue;
    switch (w.type) {
      case "putEntity": {
        const cur = seen[i]?.entity;
        if (cur && (cur.rev ?? 0n) > w.rev) break; // a newer tab already wrote this row
        putEntity({ kind: w.kind, id: w.id, data: w.data, rev: w.rev, ws: w.ws });
        break;
      }
      case "pruneTombstone": {
        const cur = seen[i]?.entity;
        if (cur && cur.data === null && cur.rev === w.rev) {
          ops.push({ store: "entities", del: [w.kind, w.id] });
          entityNow.set(`${w.kind}:${w.id}`, undefined);
        }
        break;
      }
      case "delEntity": {
        if (w.rev === undefined) {
          ops.push({ store: "entities", del: [w.kind, w.id] });
          entityNow.set(`${w.kind}:${w.id}`, undefined);
          dropArchive(w.ws, w.kind, w.id);
          break;
        }
        const cur = seen[i]?.entity;
        if (cur && (cur.rev ?? 0n) > w.rev) break;
        putEntity({ kind: w.kind, id: w.id, data: null, rev: w.rev, ws: w.ws });
        break;
      }
      case "putArchive": {
        const r = w.rec;
        const ent = entityOf(r.kind, r.id, i);
        if (ent && (ent.data !== null || (ent.rev ?? 0n) > r.rev)) break; // a live row or a newer tombstone
        const k = `${r.ws}:${r.kind}:${r.id}`;
        const arc = archiveNow.has(k) ? archiveNow.get(k) : seen[i]?.archive;
        if (arc && arc.rev > r.rev) break; // a newer page already stored it
        ops.push({ store: "archive", put: r });
        archiveNow.set(k, r);
        break;
      }
      case "putOutbox":
        ops.push({ store: "outbox", put: { id: w.id, ws: w.ws, data: w.data } });
        break;
      case "delOutbox":
        ops.push({ store: "outbox", del: w.id });
        break;
      case "putMeta": {
        const cur = seen[i]?.meta;
        if (w.monotonic && typeof cur === "bigint" && typeof w.value === "bigint" && cur > w.value) {
          break;
        }
        ops.push({ store: "meta", put: w.value, key: w.key });
        break;
      }
    }
  }
  return ops;
}

function encodeEntity(e: Entity): Uint8Array {
  return toBinary(KINDS[kindOf(e)].schema, e);
}

function decodeEntity(kind: Kind, data: Uint8Array): Entity {
  return fromBinary(KINDS[kind].schema, data) as Entity;
}

function encode(w: Write): Stored {
  switch (w.type) {
    case "putEntity":
      return {
        type: "putEntity",
        kind: w.kind,
        id: w.row.id,
        data: encodeEntity(w.row),
        rev: w.rev ?? 0n,
        ws: w.row.workspaceId,
      };
    case "pruneTombstone":
      return w;
    case "delEntity":
      return { type: "delEntity", kind: w.kind, id: w.id, rev: w.rev, ws: w.workspaceId ?? "" };
    case "putOutbox":
      return {
        type: "putOutbox",
        id: w.mutation.clientMutId,
        ws: w.workspaceId ?? "",
        data: toBinary(MutationSchema, w.mutation),
      };
    case "delOutbox":
      return { type: "delOutbox", id: w.clientMutId };
    case "putMeta":
      return w;
    case "putArchive": {
      const kind = kindOf(w.row);
      if (kind !== w.kind) throw new Error(`putArchive: a ${kind} row stored as ${w.kind}`);
      const owner = w.kind === "task" ? (w.row as Task).parentTaskId : (w.row as TaskTag).taskId;
      return {
        type: "putArchive",
        rec: { ws: w.row.workspaceId, kind: w.kind, id: w.row.id, owner, rev: w.rev, data: encodeEntity(w.row) },
        ifMeta: w.ifMeta,
      };
    }
  }
}

function storedKey(s: Stored): string {
  switch (s.type) {
    case "putEntity":
    case "delEntity":
    case "pruneTombstone":
      return `e:${s.kind}:${s.id}`;
    case "putOutbox":
    case "delOutbox":
      return `o:${s.id}`;
    case "putMeta":
      return `m:${s.key}`;
    case "putArchive":
      return `a:${s.rec.kind}:${s.rec.id}`;
  }
}

function decodeRaw(
  raw: Raw,
  report: (e: unknown) => void,
  workspaceId?: string,
  prune?: (kind: Kind, id: string, rev: bigint) => void,
): Loaded {
  if (workspaceId !== undefined && prune) {
    // Bound the tombstones: one the stored cursor has passed by more than TOMBSTONE_MARGIN no
    // longer guards anything this tab could still receive. (A tab lagging further behind than
    // that could resurrect the row: residual.) The delete is conditioned on the stored rev.
    const cur = raw.meta.get(`cursor:${workspaceId}`);
    if (typeof cur === "bigint") {
      for (const r of raw.entities) {
        if (r.data === null && r.ws === workspaceId && (r.rev ?? 0n) <= cur - TOMBSTONE_MARGIN) {
          prune(r.kind, r.id, r.rev ?? 0n);
        }
      }
    }
  }
  const entities: Loaded["entities"] = [];
  for (const r of raw.entities) {
    if (r.data === null) continue; // tombstone
    // Written by a build that knows more kinds: its stored kind set differs from this build's,
    // so the engine re-bootstraps and the replace turns the row into a tombstone.
    if (!Object.hasOwn(KINDS, r.kind)) continue;
    try {
      entities.push({ kind: r.kind, row: decodeEntity(r.kind, r.data) });
    } catch (e) {
      report(new Error(`corrupt entity record ${r.kind}:${r.id}`, { cause: e }));
    }
  }
  const outbox: Mutation[] = [];
  for (const r of raw.outbox) {
    if (workspaceId !== undefined && (r.ws ?? "") !== workspaceId) continue;
    try {
      outbox.push(fromBinary(MutationSchema, r.data));
    } catch (e) {
      report(new Error(`corrupt outbox record ${r.id}`, { cause: e }));
    }
  }
  outbox.sort((a, b) => (a.clientMutId < b.clientMutId ? -1 : a.clientMutId > b.clientMutId ? 1 : 0));
  return { entities, outbox, meta: new Map(raw.meta) };
}

/**
 * The in-memory stores (the fallback, and IndexedDB's state after a degrade). Writes follow the
 * same guard rules as IndexedDB (`planWrites`), tombstones included, so a session that lost
 * IndexedDB keeps the archive and entities disjoint and stale rows out.
 */
class MemoryStore {
  #entities = new Map<string, EntityRec>(); // `kind:id`
  #outbox = new Map<string, OutboxRec>();
  #meta = new Map<string, MetaValue>();
  #archive = new Map<string, ArchiveRec>(); // `ws:kind:id`

  apply(writes: readonly Stored[]): void {
    const seen = writes.map((w): Seen => {
      switch (w.type) {
        case "putEntity":
        case "delEntity":
        case "pruneTombstone":
          return { entity: this.#entities.get(`${w.kind}:${w.id}`) };
        case "putArchive":
          return {
            entity: this.#entities.get(`${w.rec.kind}:${w.rec.id}`),
            archive: this.#archive.get(`${w.rec.ws}:${w.rec.kind}:${w.rec.id}`),
            guard: w.ifMeta && this.#meta.get(w.ifMeta.key),
          };
        case "putMeta":
          return { meta: w.monotonic ? this.#meta.get(w.key) : undefined, guard: w.ifMeta && this.#meta.get(w.ifMeta.key) };
        default:
          return {};
      }
    });
    for (const op of planWrites(writes, seen)) {
      switch (op.store) {
        case "entities":
          if ("put" in op) this.#entities.set(`${op.put.kind}:${op.put.id}`, op.put);
          else this.#entities.delete(`${op.del[0]}:${op.del[1]}`);
          break;
        case "archive":
          if ("put" in op) this.#archive.set(`${op.put.ws}:${op.put.kind}:${op.put.id}`, op.put);
          else this.#archive.delete(op.del.join(":"));
          break;
        case "outbox":
          if ("put" in op) this.#outbox.set(op.put.id, op.put);
          else this.#outbox.delete(op.del);
          break;
        case "meta":
          this.#meta.set(op.key, op.put);
          break;
      }
    }
  }

  /** As `IdbPersistence.#replace`. */
  replace(ws: string, rows: readonly Stored[], cursor: bigint, archiveGen: string): void {
    const keep = new Set(rows.map((w) => (w.type === "putEntity" ? `${w.kind}:${w.id}` : "")));
    for (const [k, r] of this.#entities) {
      if (r.ws !== ws || keep.has(k)) continue;
      if (r.data !== null) this.#entities.set(k, { kind: r.kind, id: r.id, data: null, rev: cursor, ws });
      else this.#entities.delete(k);
    }
    for (const w of rows) {
      if (w.type === "putEntity") {
        this.#entities.set(`${w.kind}:${w.id}`, { kind: w.kind, id: w.id, data: w.data, rev: w.rev, ws: w.ws });
      }
    }
    for (const [k, r] of this.#archive) if (r.ws === ws) this.#archive.delete(k);
    this.#meta.delete(`archive:${ws}`);
    this.#meta.set(`cursor:${ws}`, cursor);
    this.#meta.set(`archiveGen:${ws}`, archiveGen);
  }

  /** A degrade: everything IndexedDB held, the archive included. */
  seed(raw: Raw, archive: readonly ArchiveRec[]): void {
    for (const r of raw.entities) this.#entities.set(`${r.kind}:${r.id}`, r); // tombstones too: they guard
    for (const r of raw.outbox) this.#outbox.set(r.id, r);
    for (const [k, v] of raw.meta) this.#meta.set(k, v);
    for (const r of archive) this.#archive.set(`${r.ws}:${r.kind}:${r.id}`, r);
  }

  /** For `load`: without the archive. */
  raw(): Raw {
    return {
      entities: [...this.#entities.values()],
      outbox: [...this.#outbox.values()],
      meta: new Map(this.#meta),
    };
  }

  // Archive reads: a scan per call (fine for a fallback; IndexedDB uses its key range and index).

  archiveRange(ws: string, after: ArchiveKey | undefined, count: number): ArchiveRec[] {
    const from = after && ({ kind: after.kind, id: after.id } as ArchiveRec);
    const recs = [...this.#archive.values()].filter(
      (r) => r.ws === ws && (!from || compareArchive(r, from) > 0),
    );
    return recs.sort(compareArchive).slice(0, count);
  }

  archiveGet(ws: string, keys: readonly ArchiveKey[]): ArchiveRec[] {
    const out: ArchiveRec[] = [];
    for (const k of keys) {
      const r = this.#archive.get(`${ws}:${k.kind}:${k.id}`);
      if (r) out.push(r);
    }
    return out;
  }

  archiveOwned(ws: string, owners: readonly string[]): ArchiveRec[] {
    const all = [...this.#archive.values()].filter((r) => r.ws === ws).sort(compareArchive);
    return owners.flatMap((o) => all.filter((r) => r.owner === o));
  }
}

/** Coalescing buffer + frame scheduling shared by both implementations. */
abstract class Buffered implements Persistence {
  #pending = new Map<string, Stored>();
  // Batches handed to `#chain` whose commit has not settled yet (running or waiting), oldest first.
  #unsettled = new Set<Stored[]>();
  #scheduled = false;
  #chain: Promise<void> = Promise.resolve();
  protected readonly report: (e: unknown) => void;
  abstract get durable(): boolean;

  constructor(opts: PersistenceOptions) {
    const cb = opts.onDurabilityLost;
    this.report = (e) => {
      try {
        cb?.(e);
      } catch {
        // a faulty callback must not break persistence
      }
    };
  }

  protected closed = false;

  abstract load(workspaceId?: string): Promise<Loaded>;
  async close(): Promise<void> {
    this.closed = true; // writes queued from now on are late; what is buffered is flushed below
    await this.flush();
    await this.release();
  }
  protected async release(): Promise<void> {}
  protected abstract commit(writes: Stored[]): Promise<void>;
  protected abstract commitReplace(ws: string, rows: Stored[], cursor: bigint, archiveGen: string): Promise<void>;
  /** Write these outbox puts now, synchronously and blindly (`flushOnHide`). Must not throw. */
  protected writeOutboxNow(_puts: readonly OutboxPut[]): void {}
  /** Up to `count` archive records of `ws` after `after`, in key order. */
  protected abstract archiveRange(ws: string, after: ArchiveKey | undefined, count: number): Promise<ArchiveRec[]>;
  protected abstract archiveRecs(ws: string, keys: readonly ArchiveKey[]): Promise<ArchiveRec[]>;
  protected abstract archiveOwned(ws: string, owners: readonly string[]): Promise<ArchiveRec[]>;

  async readArchive(
    workspaceId: string,
    after: ArchiveKey | undefined,
    limit: number,
  ): Promise<{ rows: ArchiveRow[]; next?: ArchiveKey }> {
    await this.flush();
    if (this.closed) return { rows: [] }; // the connection is (being) released
    const n = Math.max(1, Math.floor(limit));
    const recs = await this.archiveRange(workspaceId, after, n + 1); // one more: is there a next?
    const page = recs.slice(0, n);
    const last = page.at(-1);
    const rows = this.#decodeArchive(page);
    // `next` follows the last record read, decodable or not.
    return recs.length > n && last ? { rows, next: { kind: last.kind, id: last.id } } : { rows };
  }

  async archiveGet(workspaceId: string, keys: readonly ArchiveKey[]): Promise<ArchiveRow[]> {
    await this.flush();
    if (this.closed || keys.length === 0) return [];
    return this.#decodeArchive(await this.archiveRecs(workspaceId, keys));
  }

  async archiveByOwner(workspaceId: string, owners: readonly string[]): Promise<ArchiveRow[]> {
    await this.flush();
    if (this.closed || owners.length === 0) return [];
    return this.#decodeArchive(await this.archiveOwned(workspaceId, [...new Set(owners)]));
  }

  #decodeArchive(recs: readonly ArchiveRec[]): ArchiveRow[] {
    const rows: ArchiveRow[] = [];
    for (const r of recs) {
      // A kind this build does not archive was written by a newer one (its key carries the kind).
      if (!isArchiveKind(r.kind)) continue;
      try {
        rows.push({ kind: r.kind, row: decodeEntity(r.kind, r.data), rev: r.rev });
      } catch (e) {
        this.report(new Error(`corrupt archive record ${r.kind}:${r.id}`, { cause: e }));
      }
    }
    return rows;
  }

  replaceWorkspace(
    workspaceId: string,
    rows: readonly { kind: Kind; row: Entity }[],
    cursor: bigint,
    archiveGen: string,
  ): Promise<void> {
    const stored: Stored[] = [];
    for (const r of rows) {
      try {
        stored.push(encode({ type: "putEntity", kind: r.kind, row: r.row, rev: cursor }));
      } catch (e) {
        this.report(e);
      }
    }
    void this.flush(); // earlier queued writes land first
    this.#chain = this.#chain.then(async () => {
      try {
        await this.commitReplace(workspaceId, stored, cursor, archiveGen);
      } catch (e) {
        this.report(e);
      }
    });
    return this.#chain;
  }

  queue(write: Write): void {
    if (this.closed) return;
    try {
      const s = encode(write);
      this.#pending.set(storedKey(s), s);
    } catch (e) {
      this.report(e); // the write is dropped, but never silently
      return;
    }
    this.#schedule();
  }

  flush(): Promise<void> {
    const writes = [...this.#pending.values()];
    this.#pending.clear();
    if (writes.length > 0) this.#unsettled.add(writes);
    this.#chain = this.#chain.then(async () => {
      if (writes.length === 0) return;
      try {
        await this.commit(writes);
      } catch (e) {
        this.report(e);
      } finally {
        this.#unsettled.delete(writes);
      }
    });
    return this.#chain;
  }

  flushOnHide(): void {
    // Only local changes are written blindly: a put of an outbox entry is keyed by its clientMutId
    // and an entry is put once, before its delete, so no older write can overtake a newer one.
    // An entry whose newest write is a delete (acked or rejected) is left out, and deletes are not
    // written here at all: an acked entry must not leave IndexedDB before the guarded batch with
    // the rows that cover it (an entry that comes back after a reload is resent; the server
    // dedupes). Rows, tombstones and meta (the cursor, the kind set) stay on the guarded path:
    // they are server-derived and re-fetched while the cursor has not advanced past them.
    const puts = new Map<string, OutboxPut>();
    const take = (w: Stored) => {
      if (w.type === "putOutbox") puts.set(w.id, w);
      else if (w.type === "delOutbox") puts.delete(w.id);
    };
    for (const batch of this.#unsettled) for (const w of batch) take(w);
    for (const w of this.#pending.values()) take(w);
    if (puts.size > 0) this.writeOutboxNow([...puts.values()]);
    void this.flush();
  }

  #schedule(): void {
    if (this.#scheduled) return;
    this.#scheduled = true;
    const run = () => {
      if (!this.#scheduled) return;
      this.#scheduled = false;
      void this.flush();
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(run);
      setTimeout(run, BACKGROUND_FLUSH_MS);
    } else {
      setTimeout(run, FRAME_FALLBACK_MS);
    }
  }
}

class MemoryPersistence extends Buffered {
  readonly durable = false;
  #store = new MemoryStore();

  async load(workspaceId?: string): Promise<Loaded> {
    await this.flush();
    return decodeRaw(this.#store.raw(), this.report, workspaceId, (kind, id, rev) =>
      this.queue({ type: "pruneTombstone", kind, id, rev }),
    );
  }

  protected async commit(writes: Stored[]): Promise<void> {
    this.#store.apply(writes);
  }

  protected async commitReplace(ws: string, rows: Stored[], cursor: bigint, archiveGen: string): Promise<void> {
    this.#store.replace(ws, rows, cursor, archiveGen);
  }

  protected async archiveRange(ws: string, after: ArchiveKey | undefined, count: number): Promise<ArchiveRec[]> {
    return this.#store.archiveRange(ws, after, count);
  }

  protected async archiveRecs(ws: string, keys: readonly ArchiveKey[]): Promise<ArchiveRec[]> {
    return this.#store.archiveGet(ws, keys);
  }

  protected async archiveOwned(ws: string, owners: readonly string[]): Promise<ArchiveRec[]> {
    return this.#store.archiveOwned(ws, owners);
  }
}

class IdbPersistence extends Buffered {
  #db: IDBPDatabase;
  #mem: MemoryStore | null = null;
  #degrading: Promise<void> | null = null;
  // The guarded commit while it waits for its reads (`#write`, phase 1); `yielded` once the hide
  // path aborted it so that the hide transaction is not queued behind it.
  #reading: { tx: IDBTransaction; yielded: boolean } | null = null;

  constructor(db: IDBPDatabase, opts: PersistenceOptions) {
    super(opts);
    this.#db = db;
    db.addEventListener("close", () => void this.#degrade(new Error("indexedDB connection closed")));
    db.addEventListener("versionchange", () => {
      void this.#degrade(new Error("indexedDB upgraded by another tab"));
    });
  }

  get durable(): boolean {
    return this.#mem === null;
  }

  /**
   * Stop using IndexedDB for good: seed memory from what is stored (best effort), then close.
   * Idempotent; the first error is the one reported.
   */
  #degrade(err: unknown): Promise<void> {
    this.#degrading ??= (async () => {
      const mem = new MemoryStore();
      this.#mem = mem; // from now on `durable` is false and no write goes to IndexedDB
      try {
        // The one full read of the archive: a degrade carries it into memory (never `load`).
        const raw = await this.#readRaw();
        mem.seed(raw, (await this.#db.getAll("archive")) as ArchiveRec[]);
      } catch {
        // connection already unusable: start from what is queued from here on
      }
      try {
        this.#db.close();
      } catch {
        // already closed
      }
      this.report(err);
    })();
    return this.#degrading;
  }

  async #readRaw(): Promise<Raw> {
    const tx = this.#db.transaction(["meta", "entities", "outbox"], "readonly");
    const metaStore = tx.objectStore("meta");
    // Issue `outbox` after `entities` in the same transaction: IndexedDB runs requests in order
    // without JS round-trips between them, and `outbox` still completes last.
    const [keys, vals, entities, outbox] = await Promise.all([
      metaStore.getAllKeys(),
      metaStore.getAll(),
      tx.objectStore("entities").getAll(),
      tx.objectStore("outbox").getAll(),
    ]);
    const meta = new Map<string, MetaValue>();
    for (let i = 0; i < keys.length; i++) meta.set(keys[i] as string, vals[i] as MetaValue);
    return { entities: entities as EntityRec[], outbox: outbox as OutboxRec[], meta };
  }

  /** An archive read: from IndexedDB, or from memory once it degraded (a read failure degrades too). */
  async #readArchiveStore(idb: () => Promise<ArchiveRec[]>, mem: (m: MemoryStore) => ArchiveRec[]): Promise<ArchiveRec[]> {
    if (!this.#degrading) {
      try {
        return await idb();
      } catch (e) {
        await this.#degrade(e);
      }
    }
    await this.#degrading;
    return mem(this.#mem!);
  }

  protected archiveRange(ws: string, after: ArchiveKey | undefined, count: number): Promise<ArchiveRec[]> {
    return this.#readArchiveStore(
      async () => {
        // [ws] sorts before every [ws, kind, id], [ws, []] after them (arrays sort after strings).
        const range = after
          ? IDBKeyRange.bound([ws, after.kind, after.id], [ws, []], true)
          : IDBKeyRange.bound([ws], [ws, []]);
        return (await this.#db.getAll("archive", range, count)) as ArchiveRec[];
      },
      (m) => m.archiveRange(ws, after, count),
    );
  }

  protected archiveRecs(ws: string, keys: readonly ArchiveKey[]): Promise<ArchiveRec[]> {
    return this.#readArchiveStore(
      async () => {
        const store = this.#db.transaction("archive").store;
        const recs = await Promise.all(keys.map((k) => store.get([ws, k.kind, k.id])));
        return recs.filter((r): r is ArchiveRec => r !== undefined);
      },
      (m) => m.archiveGet(ws, keys),
    );
  }

  protected archiveOwned(ws: string, owners: readonly string[]): Promise<ArchiveRec[]> {
    return this.#readArchiveStore(
      async () => {
        const index = this.#db.transaction("archive").store.index("byOwner");
        const per = await Promise.all(owners.map((o) => index.getAll([ws, o])));
        return per.flat() as ArchiveRec[];
      },
      (m) => m.archiveOwned(ws, owners),
    );
  }

  async load(workspaceId?: string): Promise<Loaded> {
    await this.flush();
    if (!this.#degrading) {
      try {
        return decodeRaw(await this.#readRaw(), this.report, workspaceId, (kind, id, rev) =>
          this.queue({ type: "pruneTombstone", kind, id, rev }),
        );
      } catch (e) {
        await this.#degrade(e);
      }
    }
    await this.#degrading;
    return decodeRaw(this.#mem!.raw(), this.report, workspaceId, (kind, id, rev) =>
      this.queue({ type: "pruneTombstone", kind, id, rev }),
    );
  }

  protected async release(): Promise<void> {
    try {
      this.#db.close();
    } catch {
      // already closed
    }
  }

  protected async commit(writes: Stored[]): Promise<void> {
    if (!this.#degrading) {
      try {
        await this.#write(writes);
        return;
      } catch (e) {
        await this.#degrade(e);
      }
    }
    await this.#degrading;
    this.#mem!.apply(writes);
  }

  protected async commitReplace(ws: string, rows: Stored[], cursor: bigint, archiveGen: string): Promise<void> {
    if (!this.#degrading) {
      try {
        await this.#replace(ws, rows, cursor, archiveGen);
        return;
      } catch (e) {
        await this.#degrade(e);
      }
    }
    await this.#degrading;
    this.#mem!.replace(ws, rows, cursor, archiveGen);
  }

  /**
   * The hide transaction: created and filled synchronously, blind outbox puts only, committed
   * explicitly so the browser has the whole transaction before the page goes away. Its scope
   * overlaps the guarded commits, so it runs after the one already running and before the ones
   * created later. Measured in Chromium (an immediate reload): a transaction queued behind one
   * that still waits for its reads is lost with it, while one queued behind a committed or an
   * aborted transaction survives. So a guarded commit still in its read phase is aborted first
   * and starts over behind this one (`#write`); a guarded commit past its reads is already
   * committed explicitly. A failure here loses nothing: every put is also in a guarded batch
   * (or the pending buffer), which reports and degrades as usual; so errors are swallowed.
   */
  protected writeOutboxNow(puts: readonly OutboxPut[]): void {
    if (this.#degrading) return; // memory only from now on: nothing may land in IndexedDB
    // Aborted before the hide transaction exists. Safe: creating that one can only fail on a
    // closing connection (after `#degrading`, checked above, or `stop()`), where the retried batch
    // degrades to memory like every other write.
    const reading = this.#reading;
    if (reading) {
      reading.yielded = true;
      this.#reading = null; // a second hide before its retry starts has nothing to abort
      try {
        reading.tx.abort();
      } catch {
        // already finished
      }
    }
    let tx: IDBTransaction | undefined;
    try {
      // The raw connection: idb would wrap every request in a promise nobody awaits.
      tx = unwrap(this.#db).transaction("outbox", "readwrite");
      const store = tx.objectStore("outbox");
      for (const w of puts) store.put({ id: w.id, ws: w.ws, data: w.data });
      if (typeof tx.commit === "function") tx.commit();
    } catch {
      try {
        tx?.abort(); // a partial hide transaction must not commit
      } catch {
        // already finished
      }
    }
  }

  async #replace(ws: string, rows: readonly Stored[], cursor: bigint, archiveGen: string): Promise<void> {
    const tx = this.#db.transaction(["entities", "meta", "archive"], "readwrite");
    const ops: Promise<unknown>[] = [];
    try {
      const store = tx.objectStore("entities");
      const keep = new Set(rows.flatMap((w) => (w.type === "putEntity" ? [`${w.kind}:${w.id}`] : [])));
      let cur = await store.openCursor();
      while (cur) {
        const rec = cur.value as EntityRec;
        if (rec.ws === ws && !keep.has(`${rec.kind}:${rec.id}`)) {
          if (rec.data !== null) {
            // A removed live row: leave a tombstone at the snapshot rev against older lagging writes.
            ops.push(cur.update({ kind: rec.kind, id: rec.id, data: null, rev: cursor, ws }));
          } else ops.push(cur.delete()); // an old tombstone of this workspace
        }
        cur = await cur.continue();
      }
      for (const w of rows) {
        if (w.type !== "putEntity") continue;
        ops.push(store.put({ kind: w.kind, id: w.id, data: w.data, rev: w.rev, ws: w.ws }));
      }
      // The archive complements the snapshot it was pulled against: the pull starts over (ADR 0014).
      ops.push(tx.objectStore("archive").delete(IDBKeyRange.bound([ws], [ws, []])));
      ops.push(tx.objectStore("meta").delete(`archive:${ws}`));
      ops.push(tx.objectStore("meta").put(cursor, `cursor:${ws}`));
      ops.push(tx.objectStore("meta").put(archiveGen, `archiveGen:${ws}`));
    } catch (e) {
      try {
        tx.abort();
      } catch {
        // already finished
      }
      for (const op of ops) op.catch(() => {});
      tx.done.catch(() => {});
      throw e;
    }
    await Promise.all([...ops, tx.done]);
  }

  async #write(writes: readonly Stored[]): Promise<void> {
    // Aborted by the hide path while it waited for its reads: start over, behind the hide
    // transaction. Otherwise one attempt.
    while (!(await this.#writeOnce(writes))) {
      // retry
    }
  }

  /** One guarded commit; false if the hide path aborted it during its reads (nothing written). */
  async #writeOnce(writes: readonly Stored[]): Promise<boolean> {
    const tx = this.#db.transaction(["entities", "outbox", "meta", "archive"], "readwrite");
    const reading = { tx: unwrap(tx), yielded: false };
    const ops: Promise<unknown>[] = [];
    try {
      // Phase 1: read what the guarded writes compete with, inside the same transaction.
      const entities = tx.objectStore("entities");
      const metaStore = tx.objectStore("meta");
      const guardRead = (g: IfMeta | undefined) => (g ? metaStore.get(g.key) : undefined);
      const reads = writes.map((w): Promise<Seen> | Seen => {
        switch (w.type) {
          case "putEntity":
          case "delEntity":
          case "pruneTombstone":
            return entities.get([w.kind, w.id]).then((entity) => ({ entity: entity as EntityRec | undefined }));
          case "putArchive": {
            const r = w.rec;
            const entity = entities.get([r.kind, r.id]);
            const archive = tx.objectStore("archive").get([r.ws, r.kind, r.id]);
            return Promise.all([entity, archive, guardRead(w.ifMeta)]).then(([e, a, guard]) => ({
              entity: e as EntityRec | undefined,
              archive: a as ArchiveRec | undefined,
              guard,
            }));
          }
          case "putMeta":
            return Promise.all([w.monotonic ? metaStore.get(w.key) : undefined, guardRead(w.ifMeta)]).then(
              ([meta, guard]) => ({ meta, guard }),
            );
          default:
            return {};
        }
      });
      let seen: Seen[];
      this.#reading = reading; // until the reads are back, the hide path may abort this attempt
      try {
        seen = await Promise.all(reads);
      } finally {
        if (this.#reading === reading) this.#reading = null;
      }
      if (reading.yielded) throw new Error("yielded to the hide transaction");
      // Phase 2: the writes.
      for (const op of planWrites(writes, seen)) {
        const store = tx.objectStore(op.store);
        if ("del" in op) ops.push(store.delete(op.del));
        else if (op.store === "meta") ops.push(store.put(op.put, op.key));
        else ops.push(store.put(op.put));
      }
      // Every request is issued: commit now rather than once their results are back, so the
      // batch completes even if the page is gone by then.
      if (typeof reading.tx.commit === "function") reading.tx.commit();
    } catch (e) {
      // A request threw synchronously (bad key, not cloneable): without an abort the requests
      // already issued would still auto-commit and the batch would land partially.
      try {
        tx.abort();
      } catch {
        // the transaction already finished
      }
      // The aborted requests and `tx.done` reject; nobody awaits them any more.
      for (const op of ops) op.catch(() => {});
      tx.done.catch(() => {});
      if (reading.yielded) return false; // aborted by the hide path: nothing was written
      throw e;
    }
    await Promise.all([...ops, tx.done]);
    return true;
  }
}

function openDb(factory: IDBFactory): Promise<IDBPDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (e: unknown) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(e);
    };
    const timer = setTimeout(
      () => fail(new Error("indexedDB open timed out (blocked?)")),
      OPEN_TIMEOUT_MS,
    );
    try {
      const r = factory.open(DB_NAME, DB_VERSION);
      // The only place stores are created. Each step upgrades from the version before it, so a
      // database at any older version keeps its data (v1 -> v2 adds the archive, ADR 0014).
      r.addEventListener("upgradeneeded", (e) => {
        const old = (e as IDBVersionChangeEvent).oldVersion;
        const db = r.result;
        if (old < 1) {
          db.createObjectStore("entities", { keyPath: ["kind", "id"] });
          db.createObjectStore("outbox", { keyPath: "id" });
          db.createObjectStore("meta");
        }
        if (old < 2) {
          const archive = db.createObjectStore("archive", { keyPath: ["ws", "kind", "id"] });
          archive.createIndex("byOwner", ["ws", "owner"]);
        }
      });
      r.addEventListener("error", () => fail(r.error ?? new Error("indexedDB open failed")));
      r.addEventListener("success", () => {
        clearTimeout(timer);
        if (settled) {
          // Opened after we gave up: release the connection so it does not block other tabs.
          r.result.close();
          return;
        }
        settled = true;
        resolve(wrap(r.result));
      });
    } catch (e) {
      fail(e);
    }
  });
}

/**
 * Open the `todopia` database. Never throws: without IndexedDB, or if opening fails, errors,
 * or is blocked for ~2 s, it returns an in-memory implementation with `durable === false` (and
 * reports why through `onDurabilityLost`).
 */
/** `factory` null = memory by intent (a local engine, ADR 0042): no IndexedDB and no durability report. */
export async function openPersistence(
  factory?: IDBFactory | null,
  opts: PersistenceOptions = {},
): Promise<Persistence> {
  if (factory === null) return new MemoryPersistence(opts);
  const f = factory ?? (typeof indexedDB === "undefined" ? undefined : indexedDB);
  if (!f) {
    const p = new MemoryPersistence(opts);
    try {
      opts.onDurabilityLost?.(new Error("indexedDB is not available"));
    } catch {
      // ignore
    }
    return p;
  }
  try {
    return new IdbPersistence(await openDb(f), opts);
  } catch (e) {
    try {
      opts.onDurabilityLost?.(e);
    } catch {
      // ignore
    }
    return new MemoryPersistence(opts);
  }
}

/**
 * Delete the `todopia` database (sign-out wipe), or the database `name` (the account controller
 * deletes the attachments' device store `todopia-blobs` with it, M5d A17: one deleter in the
 * shell), and resolve when it is gone. Resolves at once without IndexedDB. Rejects only if the
 * browser reports an error.
 *
 * It never hangs on a connection of this or another tab: every `Persistence` closes its connection
 * on `versionchange` (which a delete fires) and carries on in memory, so the delete proceeds. If
 * the browser reports `blocked` anyway (a connection still draining its transactions, or a foreign
 * one that ignores `versionchange`) the request stays pending and completes on its own the moment
 * that connection closes: `blocked` is deliberately not an error.
 */
export function deleteLocalData(factory?: IDBFactory, name = DB_NAME): Promise<void> {
  const f = factory ?? (typeof indexedDB === "undefined" ? undefined : indexedDB);
  if (!f) return Promise.resolve();
  return new Promise((resolve, reject) => {
    try {
      const r = f.deleteDatabase(name);
      r.addEventListener("success", () => resolve());
      r.addEventListener("error", () => reject(r.error ?? new Error("indexedDB delete failed")));
    } catch (e) {
      reject(e);
    }
  });
}
