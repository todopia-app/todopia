import { wrap, type IDBPDatabase } from "idb";

// The device store (M5d A17): the IndexedDB database `todopia-blobs`, owned by this directory.
// Store `bytes` (key `[attachmentId, rendition]`, value `{blob, addedAt, lastUsedAt}`; the mime is
// the Blob's own type): the uploader's original and preview until `ready`, then the preview (and a
// small voice note's original), and every prefetched preview and voice note. Store `local` (key
// `id`): one record per attachment this device is uploading. Opened with the raw API and wrapped by
// `idb`'s `wrap` (already in the shell through `sync/persistence.ts`: `openDB` would add to it).

/**
 * The device store's IndexedDB database, separate from `todopia` (owned by `sync/persistence.ts`).
 * `name.ts` holds the same literal for the shell (the account controller's wipe): importing it here
 * would make it one more export of the shell's shared chunk (R-S1); `db.test.ts` checks they agree.
 */
export const BLOBS_DB = "todopia-blobs";

/** `o` the original as uploaded, `p` the preview (an own-preview original is stored as `p` too). */
export type Rendition = "o" | "p";

/** Why an upload failed; `quota` and `invalid` (a rejected CREATE) are kept across reloads. */
export type FailReason = "quota" | "invalid" | "device-full" | "gone" | "network";

/**
 * An attachment this device is uploading. `previewMime` / `width` / `height` / `own` are set once
 * the preview is decided (`previewMime` `""`: none; `own`: the original is its own preview, A14),
 * so a reload resumes without decoding the original again.
 */
export interface LocalRecord {
  id: string;
  state: "preparing" | "uploading" | "failed";
  reason?: FailReason;
  progress?: number;
  previewMime?: string;
  width?: number;
  height?: number;
  own?: boolean;
}

export interface BlobsDb {
  /** Stores a rendition; an IndexedDB `QuotaExceededError` is thrown through as itself (A19). */
  put(id: string, r: Rendition, b: Blob): Promise<void>;
  /**
   * A pasted original and its record in one transaction over both stores: both or neither (a reload
   * between two writes left an original no queue walks, Review Focus 1). A `QuotaExceededError` aborts
   * the whole transaction and is thrown through as itself.
   */
  putOriginal(rec: LocalRecord, b: Blob): Promise<void>;
  get(id: string, r: Rendition): Promise<Blob | undefined>;
  /** With `r`, that rendition; without, both renditions and the local record. */
  drop(id: string, r?: Rendition): Promise<void>;
  local(id: string): Promise<LocalRecord | undefined>;
  setLocal(rec: LocalRecord): Promise<void>;
  /** Removes the local record only (an upload that finished keeps its preview). */
  forget(id: string): Promise<void>;
  /** Every local record, by id. */
  locals(): Promise<LocalRecord[]>;
  /** Every attachment id with bytes or a local record, once, sorted. */
  ids(): Promise<string[]>;
  close(): void;
}

interface Bytes {
  blob: Blob;
  addedAt: number;
  /** LRU eviction by it is a seam (A19); written as `addedAt` for now. */
  lastUsedAt: number;
}

const VERSION = 1;

const bytes = (blob: Blob): Bytes => {
  const now = Date.now();
  return { blob, addedAt: now, lastUsedAt: now };
};

/**
 * Deletes `todopia-blobs` (the account controller does it through `sync`'s `deleteLocalData`, the
 * shell's one deleter). An open connection closes itself on the version change (`openBlobs`), so the
 * deletion is never blocked for long. Resolves when there was none, or no IndexedDB.
 */
export function deleteBlobsDatabase(factory?: IDBFactory): Promise<void> {
  const f = factory ?? (typeof indexedDB === "undefined" ? undefined : indexedDB);
  if (!f) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const req = f.deleteDatabase(BLOBS_DB);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error("could not delete the device store"));
  });
}

function open(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("bytes");
      db.createObjectStore("local", { keyPath: "id" });
    };
    req.onsuccess = () => {
      const db = req.result;
      // A deletion (sign-out) or a newer version in any tab: close, never block it. Later calls reject.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error("could not open the device store"));
    req.onblocked = () => {}; // another tab's old connection closes itself on the version change
  });
}

/** Opens `todopia-blobs` (`name` for tests) on `factory` (the global `indexedDB` by default). */
export async function openBlobs(factory: IDBFactory = indexedDB, name = BLOBS_DB): Promise<BlobsDb> {
  const db = wrap(await open(factory, name)) as unknown as IDBPDatabase;
  const range = (id: string) => IDBKeyRange.bound([id], [id, []]);
  /** A rendition, with `rec` in the same transaction: both or neither. */
  async function store(id: string, r: Rendition, blob: Blob, rec?: LocalRecord): Promise<void> {
    const tx = db.transaction(rec ? ["bytes", "local"] : ["bytes"], "readwrite");
    const done = tx.done; // the outcome of the writes; the requests' own rejections are its too
    try {
      if (rec) tx.objectStore("local").put(rec).catch(() => {});
      tx.objectStore("bytes").put(bytes(blob), [id, r]).catch(() => {});
      await done;
    } catch (err) {
      done.catch(() => {});
      try {
        tx.abort(); // a request that threw before the commit must not leave the other one behind
      } catch {
        // already finished (aborted)
      }
      throw err;
    }
  }
  return {
    put: (id, r, blob) => store(id, r, blob),
    putOriginal: (rec, blob) => store(rec.id, "o", blob, rec),
    async get(id, r) {
      return ((await db.get("bytes", [id, r])) as Bytes | undefined)?.blob;
    },
    async drop(id, r) {
      if (r !== undefined) return db.delete("bytes", [id, r]);
      const tx = db.transaction(["bytes", "local"], "readwrite");
      await Promise.all([tx.objectStore("bytes").delete(range(id)), tx.objectStore("local").delete(id), tx.done]);
    },
    async local(id) {
      return (await db.get("local", id)) as LocalRecord | undefined;
    },
    async setLocal(rec) {
      await db.put("local", rec);
    },
    forget: (id) => db.delete("local", id),
    async locals() {
      return (await db.getAll("local")) as LocalRecord[];
    },
    async ids() {
      const [bytes, local] = await Promise.all([db.getAllKeys("bytes"), db.getAllKeys("local")]);
      const ids = new Set<string>(local as string[]);
      for (const k of bytes as unknown as [string, Rendition][]) ids.add(k[0]);
      return [...ids].sort();
    },
    close: () => db.close(),
  };
}
