// The attachments controller's effects (M5d spec §6.3, §7.1-§7.4, A17-A21, A24, R-S1): the reactive
// local state, ingest, the upload queue under the Web Lock `tp-blobs`, background prefetch, eviction
// on PURGE and the start-up reconciliation, and the object URLs. Lazy: `attachments.svelte.ts` (the
// shell part: `enabled`, `quota` and delegates) imports this module dynamically, and it is the only
// importer of `lib/blob` (but `blob/name.ts`), so both land in one chunk,
// `assets/attachments-effects-[hash].js`. It imports nothing from the shell part
// (dependency-cruiser's `no-circular` counts type imports): the shared types live here and the shell
// re-exports them.
import { SvelteMap } from "svelte/reactivity";
import { uuidv7 } from "../core/id";
import type { Attachment } from "../core/pb/todopia/sync/v1/entities_pb";
import * as blob from "../blob";
import type { BlobClient, BlobError, BlobsDb, FailReason, LocalRecord, PreviewResult, Rendition } from "../blob";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import type { SyncEngine } from "../sync";
import { ENTITY_ATTACHMENT, KIND_AUDIO, KIND_FILE, KIND_IMAGE, OP_CREATE, REJECT_QUOTA, UPLOAD_READY, classify, fits, markdownFor } from "./attachment";
import { createAttachment, type NewAttachment } from "./attachment-create";

export type { FailReason, Rendition };

/** What a block shows of an attachment this device knows locally (`ready` once its row is). */
export interface LocalAttachment {
  state: LocalRecord["state"] | "ready";
  reason?: FailReason;
  /** 0-1 over the bytes of both PUTs. */
  progress?: number;
  /** The pasted file's object URL (this page only), until the page goes. */
  objectUrl?: string;
  /**
   * An image's probed size in px, orientation applied (the preview's, known before the row has its
   * dimensions, which come with `complete`): the block reserves its box from it (A27).
   */
  width?: number;
  height?: number;
  /** An image this device could not make a preview of (undecodable, > 100 MP): its block is a file card (K7, A14). */
  noPreview?: boolean;
}

/** `unavailable`: `attachment.create` did not run (the owner task is not live in the store, e.g. archived). */
export type IngestResult =
  | { ok: true; id: string; markdown: string }
  | { ok: false; reason: "empty" | "quota" | "off" | "too-large" | "unavailable" };

/** The engine reads the controller needs (a fake in tests). */
export type AttachmentsEngine = Pick<SyncEngine, "attachment" | "attachments" | "isConfirmed" | "tasks" | "status" | "held" | "onChange" | "onReject">;

/** The browser and network the effects use; the globals and `lib/blob` unless a test passes its own. */
export interface AttachmentsEnv {
  openBlobs?: () => Promise<BlobsDb>;
  client?: BlobClient;
  put?: typeof blob.putBlob;
  /** Prefetch and `url`'s preview fetch. */
  fetch?: typeof fetch;
  makePreview?: (b: Blob) => Promise<PreviewResult | null>;
  /** The length of an audio file in ms (`probeDuration`); undefined when the browser cannot tell. */
  probeDuration?: (b: Blob) => Promise<number | undefined>;
  /** `navigator.locks` by default; null = no lock (one tab). */
  locks?: { request<T>(name: string, cb: () => Promise<T>): Promise<T> } | null;
  online?: () => boolean;
  visible?: () => boolean;
  /** The window's `online` event, the page's visibility changing; returns the unsubscribe. */
  on?: (ev: "online" | "visible", cb: () => void) => () => void;
  /** `navigator.storage.estimate()`. */
  estimate?: () => Promise<{ quota?: number; usage?: number }>;
  objectUrls?: { create(b: Blob): string; revoke(u: string): void };
  /**
   * The tabs' wake-up line (`BroadcastChannel("tp-blobs")` by default; undefined = none): a page pings
   * after it stored a pasted original, so the lock holder in another tab walks the records again even
   * when its engine saw the row before the record was written.
   */
  channel?: (onPing: () => void) => { ping(): void; close(): void } | undefined;
}

export interface EffectsOptions {
  engine: AttachmentsEngine;
  /** Runs `attachment.create`; false when it did not run (its `when` was false). */
  create(a: NewAttachment): boolean;
  /** The server stores attachments (`Me.attachments`, cached). */
  enabled(): boolean;
  /** Bytes (`Me.storageQuota`, cached). */
  quota(): number;
  now?: () => number;
  env?: AttachmentsEnv;
}

export interface Effects {
  /** Reactive: what a block shows of an attachment this device uploads; `ready` once its row is. */
  local(id: string): LocalAttachment | undefined;
  /** Preparing, uploading, or failed with its bytes on this device (not `gone` or `invalid`), once the device store's records are learnt. */
  pendingUploads(): Promise<number>;
  /** The CREATE of a new attachment (`attachment.create`'s run). */
  mutation(n: NewAttachment): Mutation;
  ingest(o: { taskId: string; file: File; durationMs?: number; waveform?: Uint8Array }): IngestResult;
  url(id: string, r: Rendition): Promise<string | undefined>;
  retry(id: string): void;
  /** Takes the lock and runs the queue and the prefetch while this page lives. */
  start(): void;
  dispose(): void;
}

/** The longest note the server takes (`duration_ms` ≤ 24 h) and how long the browser gets to read a file's length. */
const MAX_DURATION_MS = 86_400_000;
const PROBE_MS = 3_000;

/**
 * The length of an audio file, read from its metadata through an `<audio>` element (R-E1): a finite positive
 * duration in ms (rounded, at least 1, at most 24 h), else undefined (an unreadable file, a stream without a
 * length, no answer within 3 s).
 */
export function probeDuration(file: Blob): Promise<number | undefined> {
  return new Promise((resolve) => {
    const a = new Audio();
    const u = URL.createObjectURL(file);
    const done = (ms?: number) => {
      clearTimeout(t);
      URL.revokeObjectURL(u);
      resolve(ms);
    };
    const t = setTimeout(done, PROBE_MS);
    a.preload = "metadata";
    a.onerror = () => done();
    a.onloadedmetadata = () => done(a.duration > 0 && a.duration < Infinity ? Math.min(MAX_DURATION_MS, Math.round(a.duration * 1000) || 1) : undefined);
    a.src = u;
  });
}

/** S3's single-PUT ceiling (A5). */
const MAX_SIZE = 5 * 1024 ** 3;
/** A voice note up to this size is prefetched, and kept by its uploader (A18). */
const VOICE_MAX = 5 * 1024 ** 2;
/** Prefetch stops below max(10 %, this) free (A19). */
const FREE_FLOOR = 500 * 1024 ** 2;
/** An entry with no row is dropped at start once its UUIDv7 is older (another tab's CREATE may not have reached this store). */
const GRACE_MS = 24 * 3_600_000;
const BACKOFF_MIN = 1_000;
const BACKOFF_MAX = 300_000;
/** How often a waiting upload looks for its confirmed row (an ack changes no visible state). */
const POLL_MS = 2_000;
/** The same look while the engine holds edits for want of access (ADR 0064): an unconfirmed CREATE stays so until the account can edit. */
const HELD_POLL_MS = 60_000;
/**
 * Online tries of a renderer that does not load before the image is decided preview-less (a card, A14), each
 * counted at least RENDER_GAP_MS after the last: a short blip of a connection that only looks online is no reason.
 */
const RENDER_TRIES = 3;
const RENDER_GAP_MS = 30_000;
/** What `decideOnce` throws when no renderer loaded and nothing was decided: the record waits, the others go on. */
const UNRENDERED = Symbol("unrendered");
const URLS_MAX = 200;
const MAX_NAME = 255;
const LOCK = "tp-blobs";

const isQuota = (err: unknown) => (err as { name?: unknown } | null)?.name === "QuotaExceededError";
const kept = (r?: FailReason) => r === "quota" || r === "invalid"; // a rejected CREATE: kept, never uploaded

/** The time in a UUIDv7, undefined for any other id. */
function uuidTime(id: string): number | undefined {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(id) ? parseInt(id.slice(0, 8) + id.slice(9, 13), 16) : undefined;
}

/** `undefined`: this upload is over (done, failed for good, or not this page's); `wait`: its row is not confirmed yet; ms: back off. */
type Step = undefined | "wait" | number;

/**
 * The device store of an original this page holds in memory only (A19): nothing is stored or read, so a
 * database that rejects or never answers (a WebKit context that cannot store a Blob) cannot hold the
 * upload back. A preview it cannot store stays in memory too (`decide`).
 */
const NO_STORE = {
  local: async () => undefined,
  get: async () => undefined,
  put: () => Promise.reject(),
  setLocal: async () => {},
} as unknown as BlobsDb;

export function createEffects(o: EffectsOptions): Effects {
  /** The uploads this device knows, by attachment id (a `SvelteMap`: `local` is reactive). */
  const locals = new SvelteMap<string, LocalAttachment>();
  const e = o.engine;
  const env = o.env ?? {};
  const client = env.client ?? blob.blobClient();
  const put = env.put ?? blob.putBlob;
  const preview = env.makePreview ?? blob.makePreview;
  const probe = env.probeDuration ?? probeDuration;
  const get = env.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const online = env.online ?? (() => navigator.onLine);
  const visible = env.visible ?? (() => document.visibilityState === "visible");
  const urls = env.objectUrls ?? { create: (b: Blob) => URL.createObjectURL(b), revoke: (u: string) => URL.revokeObjectURL(u) };
  const estimate = env.estimate ?? (() => navigator.storage?.estimate?.() ?? Promise.resolve({}));
  const locks = env.locks === undefined ? ((globalThis.navigator?.locks as AttachmentsEnv["locks"]) ?? null) : env.locks;
  const now = o.now ?? Date.now;
  const on =
    env.on ??
    ((ev, cb) => {
      // Any visibility change wakes the queue (a hidden page's pass only skips the prefetch).
      const [target, type] = ev === "online" ? [window, "online"] : [document, "visibilitychange"];
      target.addEventListener(type, cb);
      return () => target.removeEventListener(type, cb);
    });

  const tabs = (
    env.channel ??
    ((cb) => {
      if (typeof BroadcastChannel === "undefined") return undefined;
      const ch = new BroadcastChannel(LOCK);
      ch.onmessage = cb;
      return { ping: () => ch.postMessage(0), close: () => ch.close() };
    })
  )(() => wake());

  let dbp: Promise<BlobsDb> | undefined;
  const db = () =>
    (dbp ??= (env.openBlobs ?? (() => blob.openBlobs()))().catch((err: unknown) => {
      dbp = undefined; // blocked or failing IndexedDB: the next call tries again
      throw err;
    }));

  let disposed = false;
  let started = false;
  let dirty = false;
  let reconciled = false;
  let backoff = BACKOFF_MIN;
  let prefetchUntil = 0;
  /** A back-off or `Retry-After` in force: no request before it, whatever wakes the queue (`retry` lifts it). */
  let holdUntil = 0;
  const abort = new AbortController();
  /** Originals this page holds in memory only: the device was full (A19), or IndexedDB failed. */
  const held = new Map<string, Blob>();
  /** Previews this page could not store. */
  const heldPreviews = new Map<string, Blob>();
  /** Preview decisions running, by attachment id. */
  const deciding = new Map<string, Promise<{ meta: LocalRecord; p?: Blob }>>();
  const renderFails = new Map<string, { n: number; at: number }>();
  /** Uploads this page retried: its own state, not a failure stored earlier, decides them. */
  const retried = new Set<string>();
  /** CREATEs the server rejected in this page: the rollback's change must not evict them. */
  const rejected = new Set<string>();
  /** Prefetches that failed for good in this page. */
  const skip = new Set<string>();
  const lru = new Map<string, string>();
  const fileUrls: string[] = [];
  const waiters = new Set<() => void>();
  const offs: (() => void)[] = [];

  function wake(): void {
    dirty = true;
    for (const w of waiters) w(); // each removes itself (a Set iterates on past deletions)
  }

  function sleep(ms: number): Promise<void> {
    if (disposed) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        waiters.delete(done);
        resolve();
      };
      const t = ms === Infinity ? undefined : setTimeout(done, ms);
      waiters.add(done);
    });
  }

  function waitMs(): number {
    return e.held > 0 ? HELD_POLL_MS : POLL_MS;
  }

  function nextBackoff(): number {
    const b = backoff;
    backoff = Math.min(backoff * 2, BACKOFF_MAX);
    return b;
  }

  function patch(id: string, p: Partial<LocalAttachment>): void {
    locals.set(id, { state: "preparing", ...locals.get(id), ...p });
  }

  /** Its row is ready (the server's UPDATE change): the block stops showing an upload. */
  function ready(id: string): void {
    const l = locals.get(id);
    if (l && l.state !== "ready") locals.set(id, { state: "ready", objectUrl: l.objectUrl, width: l.width, height: l.height, noPreview: l.noPreview });
  }

  /** Records a failure in the reactive state and in the device store (kept across reloads). */
  async function fail(id: string, reason: FailReason): Promise<void> {
    patch(id, { state: "failed", reason, progress: undefined });
    try {
      const d = await db();
      if (locals.get(id)?.reason !== reason) return; // retried meanwhile: the record is not failed any more
      if (reason === "gone") {
        held.delete(id);
        await d.drop(id); // the bytes (and the record, written again below)
      }
      const rec = await d.local(id);
      await d.setLocal({ ...rec, id, state: "failed", reason, progress: undefined });
      if (!disposed) tabs?.ping(); // the lock holder in another tab takes it and stops waiting
    } catch {
      // the store failed: the page still shows it
    }
  }

  /** The upload is over: the original dropped (a short voice note's kept), the record forgotten; the preview stays. */
  async function finish(id: string, row: Attachment | undefined): Promise<void> {
    const memoryOnly = held.has(id); // nothing of it is in the device store
    held.delete(id);
    heldPreviews.delete(id);
    if (row?.uploadState === UPLOAD_READY) ready(id);
    else if (locals.has(id) && locals.get(id)!.state !== "failed") patch(id, { state: "uploading", progress: 1 });
    if (memoryOnly) return;
    try {
      const d = await db();
      if (!(row?.kind === KIND_AUDIO && Number(row.sizeBytes) <= VOICE_MAX)) await d.drop(id, "o");
      await d.forget(id);
    } catch {
      // the reconciliation drops leftovers
    }
  }

  function failed(id: string, r: { error: BlobError; retryAfter?: number }): Promise<Step> | Step {
    switch (r.error) {
      case "not_found": // purged meanwhile (the server queued its prefix for deletion)
        return fail(id, "gone").then(() => undefined);
      case "conflict": // presign: already uploaded
        return finish(id, e.attachment(id)).then(() => undefined);
      case "invalid":
        return fail(id, "invalid").then(() => undefined);
      case "rate_limited":
        return (r.retryAfter ?? 60) * 1000;
      default:
        return nextBackoff();
    }
  }

  /**
   * The preview of an image (made from the original when not stored yet), recorded with its
   * dimensions; one at a time per attachment (the pasting page starts it at once, the queue may ask
   * meanwhile).
   */
  function decide(d: BlobsDb, rec: LocalRecord, row: Pick<Attachment, "kind" | "mime">, original: Blob): Promise<{ meta: LocalRecord; p?: Blob }> {
    let run = deciding.get(rec.id);
    if (!run) {
      run = decideOnce(d, rec, row, original).finally(() => deciding.delete(rec.id));
      deciding.set(rec.id, run);
    }
    return run;
  }

  async function decideOnce(d: BlobsDb, rec: LocalRecord, row: Pick<Attachment, "kind" | "mime">, original: Blob): Promise<{ meta: LocalRecord; p?: Blob }> {
    if (row.kind !== KIND_IMAGE) return { meta: { ...rec, previewMime: "", width: 0, height: 0 } };
    rec = (await d.local(rec.id).catch(() => undefined)) ?? rec; // decided meanwhile by another call
    let p: Blob | undefined;
    if (rec.previewMime && !rec.own) p = heldPreviews.get(rec.id) ?? (await d.get(rec.id, "p"));
    if (rec.previewMime !== undefined && (p || rec.own || rec.previewMime === "")) return { meta: rec, p };
    // No renderer loaded (offline before its chunk was fetched): nothing is decided, the next attempt asks
    // again; online, after RENDER_TRIES the image is preview-less (a page older than a deploy, A14).
    let r = await preview(original).catch(() => {
      let f = renderFails.get(rec.id) ?? { n: 0, at: -Infinity };
      if (online() && now() - f.at >= RENDER_GAP_MS) renderFails.set(rec.id, (f = { n: f.n + 1, at: now() }));
      if (f.n < RENDER_TRIES) throw UNRENDERED;
      return null;
    });
    renderFails.delete(rec.id);
    // An own preview whose type is not the row's exactly (parameters) is uploaded as a preview of its own.
    if (r && !r.preview && r.previewMime !== row.mime) r = { ...r, preview: original.slice(0, original.size, r.previewMime) };
    const meta: LocalRecord = { ...rec, previewMime: r?.previewMime ?? "", width: r?.width ?? 0, height: r?.height ?? 0, own: r !== null && !r.preview };
    p = r?.preview;
    const stored = p ?? (meta.own ? original : undefined);
    if (stored) await d.put(rec.id, "p", stored).catch(() => p && heldPreviews.set(rec.id, p));
    if (locals.has(rec.id)) patch(rec.id, meta.width ? { width: meta.width, height: meta.height } : { noPreview: !r }); // the block's box (A27), or its card
    const cur = (await d.local(rec.id).catch(() => undefined)) ?? rec; // the state may have moved on (failed, uploading)
    await d.setLocal({ ...cur, previewMime: meta.previewMime, width: meta.width, height: meta.height, own: meta.own }).catch(() => {});
    return { meta, p };
  }

  /** One try at an upload (A21). */
  async function attempt(id: string): Promise<Step> {
    if (!online()) return Infinity;
    const row = e.attachment(id);
    if (row?.uploadState === UPLOAD_READY) {
      await finish(id, row);
      return undefined;
    }
    // Never presign before the server has the row: a 404 queues the attachment's prefix for deletion (A20).
    if (!row || !e.isConfirmed(ENTITY_ATTACHMENT, id)) return "wait";
    // This page's state decides (learnt from the device store; a `retry` clears a stored failure).
    if (locals.get(id)?.state === "failed") return undefined;
    // An original held in memory (A19: the device store could not take it) never touches the store, so a
    // store that rejects or never answers cannot stop it.
    const mem = held.get(id);
    const d = mem ? NO_STORE : await db();
    const rec: LocalRecord = { id, state: "preparing", ...(await d.local(id)) };
    const original = mem ?? (await d.get(id, "o"));
    if (!original) return undefined; // another page holds it in memory
    const decided = await decide(d, rec, row, original).catch((err: unknown) => {
      if (err !== UNRENDERED) throw err; // e.g. the device store failing: the pass's backoff
    });
    if (!decided) return "wait"; // its renderer did not load: the other uploads go on meanwhile
    const { meta, p } = decided;
    if (disposed) return undefined;
    patch(id, { state: "uploading", progress: 0, reason: undefined });
    await d.setLocal({ ...meta, state: "uploading", progress: 0 }).catch(() => {});
    const total = original.size + (p?.size ?? 0);
    const progress = (sent: number) => patch(id, { progress: total > 0 ? sent / total : 1 });
    const ask = () => client.presign(id, p ? { mime: p.type, size: p.size } : null);
    let pre = await ask();
    for (let renewed = false; ; renewed = true) {
      if (!pre.ok) return failed(id, pre);
      if (disposed) return undefined;
      const { original: po, preview: pp } = pre.value;
      let s = await put(po.url, po.headers, original, progress, abort.signal);
      if (s >= 200 && s < 300 && p && pp) s = await put(pp.url, pp.headers, p, (n) => progress(original.size + n), abort.signal);
      if (disposed) return undefined;
      if (s >= 200 && s < 300) break;
      if (s !== 403 || renewed) return nextBackoff();
      pre = await ask(); // the signature expired (an upload over an hour): once
    }
    const done = await client.complete(id, { previewMime: meta.previewMime ?? "", width: meta.width ?? 0, height: meta.height ?? 0 });
    if (!done.ok) return done.error === "conflict" ? nextBackoff() : failed(id, done);
    await finish(id, row);
    backoff = BACKOFF_MIN;
    return undefined;
  }

  /** An original held in memory: uploaded from this page, without the lock (no other page has its bytes). */
  async function drive(id: string): Promise<void> {
    while (!disposed && held.has(id)) {
      const s = await attempt(id).catch(() => nextBackoff());
      if (s === undefined) return;
      await sleep(s === "wait" ? waitMs() : s);
    }
  }

  /**
   * Stores the pasted original (A17, A19) and its record; an image's preview is made at once (stored
   * for the block and for a reload, whether or not the server has the row yet); then the queue takes it.
   */
  async function keep(id: string, original: Blob, row: Pick<Attachment, "kind" | "mime">): Promise<void> {
    let d: BlobsDb;
    const rec: LocalRecord = { id, state: "preparing" };
    try {
      d = await db();
      await d.putOriginal(rec, original); // both or neither: never an original without its record
    } catch (err) {
      held.set(id, original);
      if (isQuota(err) && !online()) return fail(id, "device-full");
      return drive(id);
    }
    wake();
    if (!disposed) tabs?.ping(); // the lock may be another tab's
    if (row.kind === KIND_IMAGE) await decide(d, rec, row, original).catch(() => {});
  }

  async function evict(id: string): Promise<void> {
    if (rejected.has(id) || e.attachment(id) || kept(locals.get(id)?.reason)) return;
    held.delete(id);
    locals.delete(id);
    for (const r of ["o", "p"] as const) {
      const u = lru.get(`${id}/${r}`);
      if (u !== undefined) {
        lru.delete(`${id}/${r}`);
        urls.revoke(u);
      }
    }
    await (await db()).drop(id).catch(() => {});
  }

  /** Entries with no row and no pending CREATE (A21): only past the grace, only once the engine has caught up. */
  async function reconcile(d: BlobsDb): Promise<void> {
    for (const id of await d.ids()) {
      const t = uuidTime(id);
      if (e.attachment(id) || rejected.has(id) || held.has(id) || t === undefined || now() - t < GRACE_MS) continue;
      if (kept((await d.local(id))?.reason)) continue;
      await d.drop(id);
      locals.delete(id);
    }
  }

  /**
   * The device store's records the page does not show yet (a reload, another tab's paste), and a
   * failure another tab stored for one it shows (its CREATE was rejected there): taken unless this
   * page retried that upload. A ready row: the pass finishes it.
   */
  function learn(recs: LocalRecord[]): void {
    for (const r of recs) {
      const l = locals.get(r.id);
      if (!l || (r.state === "failed" && l.state !== "failed" && !retried.has(r.id)))
        locals.set(r.id, { state: r.state, reason: r.reason, progress: r.progress, width: r.width || undefined, height: r.height || undefined, noPreview: r.previewMime === "" || undefined });
    }
  }

  async function lowSpace(): Promise<boolean> {
    try {
      const { quota, usage } = await estimate();
      return quota !== undefined && usage !== undefined && quota - usage < Math.max(quota * 0.1, FREE_FLOOR);
    } catch {
      return false;
    }
  }

  async function fetchOne(d: BlobsDb, a: Attachment): Promise<void> {
    const r: Rendition = a.kind === KIND_IMAGE ? "p" : "o";
    const res = await get(r === "p" ? blob.previewUrl(a.id) : blob.originalUrl(a.id), { credentials: "same-origin" }).catch(() => undefined);
    if (!res || res.status === 429) {
      // Offline: a minute; rate limited: its `Retry-After`.
      prefetchUntil = now() + (Number(res?.headers.get("Retry-After")) || 60) * 1000;
      return;
    }
    if (!res.ok) return void skip.add(a.id);
    try {
      await d.put(a.id, r, await res.blob());
    } catch (err) {
      if (isQuota(err)) prefetchUntil = Infinity;
      else skip.add(a.id);
    }
  }

  /** Ready previews and short voice notes of the store's tasks, newest first, two at a time (A18, A19). */
  async function prefetch(d: BlobsDb): Promise<void> {
    const go = () => !disposed && !dirty && visible() && online() && now() >= prefetchUntil;
    if (!go()) return;
    const have = new Set(await d.ids());
    const todo: Attachment[] = [];
    for (const a of e.attachments()) {
      if (a.uploadState !== UPLOAD_READY || have.has(a.id) || skip.has(a.id) || !e.tasks.has(a.taskId)) continue;
      if ((a.kind === KIND_IMAGE && a.previewMime !== "") || (a.kind === KIND_AUDIO && Number(a.sizeBytes) <= VOICE_MAX)) todo.push(a);
    }
    if (todo.length === 0) return;
    todo.sort((x, y) => (x.id < y.id ? 1 : -1)); // UUIDv7 ids sort by time
    let next = 0;
    const worker = async () => {
      // The free space is read before every fetch: a first sign-in can fetch thousands of previews.
      while (go() && !(await lowSpace())) {
        const a = todo[next++]; // read after the await: the other worker may have taken the last one
        if (!a) return;
        await fetchOne(d, a);
      }
    };
    await Promise.all([worker(), worker()]);
  }

  async function pass(): Promise<number> {
    if (!o.enabled()) return 60_000;
    if (!online()) return Infinity;
    if (now() < holdUntil) return holdUntil - now();
    const d = await db();
    if (!reconciled && e.status === "synced") {
      await reconcile(d);
      reconciled = true;
    }
    const recs = await d.locals();
    learn(recs);
    let wait = Infinity;
    for (const rec of recs) {
      if (disposed) return Infinity;
      if (locals.get(rec.id)?.state === "failed" || held.has(rec.id)) continue;
      const s = await attempt(rec.id);
      if (s === "wait") wait = waitMs();
      else if (s !== undefined) {
        if (s !== Infinity) holdUntil = now() + s;
        return s;
      }
    }
    if (!reconciled) wait = Math.min(wait, 5_000);
    if (wait === Infinity) await prefetch(d);
    if (prefetchUntil > now() && prefetchUntil !== Infinity) wait = Math.min(wait, prefetchUntil - now());
    return wait;
  }

  async function loop(): Promise<void> {
    while (!disposed) {
      dirty = false;
      const ms = await pass().catch(() => nextBackoff());
      if (disposed) return;
      if (!dirty) await sleep(ms);
    }
  }

  offs.push(
    e.onChange((b) => {
      if (b.attachment.length === 0) return;
      // After this apply's reject callbacks (a rolled-back CREATE is no purge).
      for (const id of b.attachment) {
        const row = e.attachment(id);
        if (!row) void Promise.resolve().then(() => evict(id));
        else if (row.uploadState === UPLOAD_READY) ready(id);
      }
      wake();
    }),
    e.onReject((r) => {
      const m = r.mutation;
      if (m.entity !== ENTITY_ATTACHMENT || m.op !== OP_CREATE) return;
      rejected.add(m.id);
      void fail(m.id, r.code === REJECT_QUOTA ? "quota" : "invalid");
    }),
  );
  const learnt = db()
    .then((d) => d.locals())
    .then(learn, () => {});

  return {
    local: (id) => locals.get(id),
    pendingUploads: () =>
      learnt.then(() => [...locals.values()].filter((l) => l.state === "preparing" || l.state === "uploading" || (l.state === "failed" && l.reason !== "gone" && l.reason !== "invalid")).length),
    mutation: createAttachment,

    ingest(i) {
      const f = i.file;
      if (disposed || !o.enabled()) return { ok: false, reason: "off" };
      if (f.size === 0) return { ok: false, reason: "empty" };
      if (f.size > MAX_SIZE) return { ok: false, reason: "too-large" };
      if (!fits(e, f.size, o.quota(), now())) return { ok: false, reason: "quota" };
      const { kind, mime } = classify(f);
      const id = uuidv7();
      const name = [...f.name].slice(0, MAX_NAME).join(""); // the server counts characters (runes)
      const n: NewAttachment = { id, taskId: i.taskId, kind, name, mime, sizeBytes: f.size };
      if (i.durationMs !== undefined) n.durationMs = i.durationMs;
      if (i.waveform !== undefined) n.waveform = i.waveform;
      // An audio file that is not a recording (R-E1): the server takes audio only with a duration, so the
      // browser reads it first. Known and positive: audio with a player (no waveform); else a file card.
      // The block is in the text at once (a voice note and a file are written alike) and the CREATE follows.
      const probing = kind === KIND_AUDIO && i.durationMs === undefined;
      if (!probing && !o.create(n)) return { ok: false, reason: "unavailable" };
      const objectUrl = urls.create(f);
      fileUrls.push(objectUrl);
      locals.set(id, { state: "preparing", objectUrl });
      void keep(id, f.slice(0, f.size, mime), { kind, mime });
      if (probing)
        void probe(f).then((ms) => {
          if (disposed) return;
          if (ms === undefined) n.kind = KIND_FILE;
          else n.durationMs = ms;
          if (!o.create(n)) void fail(id, "invalid");
        });
      return { ok: true, id, markdown: markdownFor({ id, name, kind }) };
    },

    async url(id, r) {
      const key = `${id}/${r}`;
      const hit = lru.get(key);
      if (hit !== undefined) {
        lru.delete(key);
        lru.set(key, hit);
        return hit;
      }
      let b: Blob | undefined;
      try {
        const d = await db();
        b = await d.get(id, r);
        const row = e.attachment(id);
        if (!b && r === "p" && row?.uploadState === UPLOAD_READY && row.previewMime !== "") {
          const res = await get(blob.previewUrl(id), { credentials: "same-origin" });
          if (res.ok) {
            b = await res.blob();
            await d.put(id, "p", b).catch(() => {});
          }
        }
      } catch {
        return undefined;
      }
      if (!b || disposed) return undefined;
      const again = lru.get(key); // a concurrent call made one meanwhile
      if (again !== undefined) return again;
      const u = urls.create(b);
      lru.set(key, u);
      if (lru.size > URLS_MAX) {
        const [k, old] = lru.entries().next().value!;
        lru.delete(k);
        urls.revoke(old);
      }
      return u;
    },

    retry(id) {
      const l = locals.get(id);
      if (l?.state === "failed") {
        if (l.reason !== "device-full" && l.reason !== "network") return;
        patch(id, { state: "preparing", reason: undefined });
        retried.add(id);
        const original = held.get(id);
        const row = e.attachment(id);
        if (original && row) {
          held.delete(id);
          void keep(id, original, row);
        }
      }
      holdUntil = 0; // asked for: no back-off wait
      wake();
    },

    start() {
      if (started || disposed) return;
      started = true;
      offs.push(on("online", wake), on("visible", wake));
      if (locks) locks.request(LOCK, loop).catch(() => {});
      else void loop();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      abort.abort(); // an upload in flight stops: the next page with the lock starts it again
      wake();
      for (const off of offs) off();
      tabs?.close();
      for (const u of [...lru.values(), ...fileUrls]) urls.revoke(u);
      lru.clear();
      void dbp?.then((d) => d.close(), () => {});
    },
  };
}
