import { IDBFactory } from "fake-indexeddb";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachmentKind, EntityKind, Op, RejectCode, UploadState, type Attachment } from "../core/pb/todopia/sync/v1/entities_pb";
import { create } from "@bufbuild/protobuf";
import { MutationSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import { openBlobs, type BlobClient, type BlobsDb, type PreviewResult } from "../blob";
import { attachment, task } from "../../../test/sync-fixtures";
import type { NewAttachment } from "./attachment-create";
import { createAttachments, type Attachments, type AttachmentsEngine, type AttachmentsEnv } from "./attachments.svelte";

// The attachments controller's effects (M5d spec §6.3, §7.1-§7.4, A17-A21, A24, Review Focus 1 and 3):
// ingest, the upload queue under the Web Lock, prefetch, eviction and the start-up reconciliation,
// with a fake engine, client, PUT, preview maker, clock and lock manager over fake-indexeddb.

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(Date.parse("2026-11-18T12:00:00Z"));
});
afterEach(() => {
  for (const a of live.splice(0)) a.dispose();
  vi.useRealTimers();
});

const live: Attachments[] = [];
const GB = 1024 ** 3;
const MB = 1024 ** 2;

/** Lets IndexedDB (real macrotasks) and zero-delay timers run until `cond` holds. */
async function until(cond: () => boolean | Promise<boolean>, rounds = 300): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    if (await cond()) return;
    await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(0);
  }
  throw new Error("condition never held");
}
/** Lets everything pending run (no condition). */
async function settle(rounds = 40): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(0);
  }
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** A UUIDv7-shaped id whose time is `ms` (the reconciliation's grace reads it). */
function idAt(ms: number, n: number): string {
  const h = ms.toString(16).padStart(12, "0");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7000-8000-${n.toString(16).padStart(12, "0")}`;
}

interface FakeEngine extends AttachmentsEngine {
  rows: Map<string, Attachment>;
  confirmed: Set<string>;
  status: "offline" | "connecting" | "syncing" | "synced";
  /** Edits the engine holds for want of access (ADR 0064). */
  held: number;
  /** A local optimistic row (unconfirmed). */
  local(row: Attachment): void;
  /** The server has it (an ack or a delta): confirmed, and a change. */
  confirm(id: string, over?: Partial<Attachment>): void;
  /** A server UPDATE change. */
  update(id: string, over: Partial<Attachment>): void;
  purge(id: string): void;
  reject(id: string, code: RejectCode): void;
}

function fakeEngine(): FakeEngine {
  const rows = new Map<string, Attachment>();
  const changes = new Set<(b: { attachment: readonly string[] }) => void>();
  const rejects = new Set<(r: { mutation: { entity: EntityKind; op: Op; id: string }; code: RejectCode }) => void>();
  const emit = (id: string) => changes.forEach((cb) => cb({ attachment: [id] }));
  const e: FakeEngine = {
    rows,
    confirmed: new Set(),
    status: "synced",
    held: 0,
    tasks: new Map([
      ["t1", task("t1")],
      ["t2", task("t2")],
    ]),
    attachment: (id) => rows.get(id),
    attachments: () => rows.values(),
    isConfirmed: (kind, id) => kind === EntityKind.ATTACHMENT && e.confirmed.has(id),
    onChange(cb) {
      changes.add(cb as never);
      return () => changes.delete(cb as never);
    },
    onReject(cb) {
      rejects.add(cb as never);
      return () => rejects.delete(cb as never);
    },
    local(row) {
      rows.set(row.id, row);
      emit(row.id);
    },
    confirm(id, over = {}) {
      e.confirmed.add(id);
      const row = rows.get(id) ?? attachment(id);
      rows.set(id, attachment(id, { ...row, createdAt: timestampFromMs(Date.now()), uploadState: UploadState.PENDING, ...over }));
      emit(id);
    },
    update(id, over) {
      rows.set(id, attachment(id, { ...rows.get(id), ...over }));
      emit(id);
    },
    purge(id) {
      rows.delete(id);
      e.confirmed.delete(id);
      emit(id);
    },
    reject(id, code) {
      rows.delete(id); // rolled back first, as the engine does
      emit(id);
      const mutation = create(MutationSchema, { id, entity: EntityKind.ATTACHMENT, op: Op.CREATE });
      rejects.forEach((cb) => cb({ mutation, code }));
    },
  };
  return e;
}

interface Harness {
  a: Attachments;
  engine: FakeEngine;
  created: NewAttachment[];
  client: { presign: ReturnType<typeof vi.fn>; complete: ReturnType<typeof vi.fn> };
  puts: { url: string; body: Blob; signal?: AbortSignal }[];
  previews: Blob[];
  db: () => Promise<BlobsDb>;
  env: AttachmentsEnv;
  online: { v: boolean };
  visible: { v: boolean };
  fire(ev: "online" | "visible"): void;
}

const PREVIEW: PreviewResult = { preview: new Blob(["webp"], { type: "image/webp" }), previewMime: "image/webp", width: 4000, height: 3000 };

function harness(
  o: {
    engine?: FakeEngine;
    factory?: IDBFactory;
    locks?: AttachmentsEnv["locks"];
    preview?: (b: Blob) => Promise<PreviewResult | null>;
    probeDuration?: AttachmentsEnv["probeDuration"];
    put?: AttachmentsEnv["put"];
    client?: Partial<BlobClient>;
    quota?: number;
    openBlobs?: () => Promise<BlobsDb>;
    fetch?: typeof fetch;
    estimate?: AttachmentsEnv["estimate"];
    online?: boolean;
    visible?: boolean;
    channel?: AttachmentsEnv["channel"];
  } = {},
): Harness {
  const engine = o.engine ?? fakeEngine();
  const factory = o.factory ?? new IDBFactory();
  const created: NewAttachment[] = [];
  const puts: Harness["puts"] = [];
  const previews: Blob[] = [];
  const online = { v: o.online ?? true };
  const visible = { v: o.visible ?? true };
  const listeners = new Map<string, Set<() => void>>();
  const client = {
    presign: vi.fn<BlobClient["presign"]>(async (id, p) => ({
      ok: true,
      value: { original: { url: `put:${id}/o`, headers: { "Content-Type": "x/o" } }, preview: p ? { url: `put:${id}/p`, headers: { "Content-Type": p.mime } } : null },
    })),
    complete: vi.fn<BlobClient["complete"]>(async () => ({ ok: true, value: undefined })),
  };
  if (o.client?.presign) client.presign.mockImplementation(o.client.presign);
  if (o.client?.complete) client.complete.mockImplementation(o.client.complete);
  const openDb = o.openBlobs ?? (() => openBlobs(factory));
  const env: AttachmentsEnv = {
    openBlobs: openDb,
    client,
    put:
      o.put ??
      (async (url, _h, body, progress, signal) => {
        puts.push({ url, body, signal });
        progress(body.size);
        return 200;
      }),
    makePreview:
      o.preview ??
      (async (b) => {
        previews.push(b);
        return PREVIEW;
      }),
    probeDuration: o.probeDuration ?? (async () => undefined),
    locks: o.locks === undefined ? null : o.locks,
    online: () => online.v,
    visible: () => visible.v,
    on: (ev, cb) => {
      const s = listeners.get(ev) ?? new Set();
      listeners.set(ev, s);
      s.add(cb);
      return () => s.delete(cb);
    },
    fetch: o.fetch ?? (vi.fn(async () => new Response(null, { status: 404 })) as unknown as typeof fetch),
    estimate: o.estimate ?? (async () => ({ quota: 100 * GB, usage: GB })),
    objectUrls: { create: (b) => `blob:${(b as File).name ?? b.size}`, revoke: () => {} },
    channel: o.channel ?? (() => undefined),
  };
  const a = createAttachments({
    engine,
    create: (n) => {
      created.push(n);
      engine.local(attachment(n.id, { taskId: n.taskId, kind: n.kind, name: n.name, mime: n.mime, sizeBytes: BigInt(n.sizeBytes) }));
      return true;
    },
    enabled: () => true,
    quota: () => o.quota ?? GB,
    env,
  });
  live.push(a);
  return {
    a,
    engine,
    created,
    client,
    puts,
    previews,
    db: openDb,
    env,
    online,
    visible,
    fire: (ev) => listeners.get(ev)?.forEach((cb) => cb()),
  };
}

const png = (bytes = "png-bytes", name = "shot.png") => new File([bytes], name, { type: "image/png" });

async function ready(h: Harness): Promise<void> {
  expect(await h.a.load()).toBe(true);
  h.a.start();
}

describe("ingest", () => {
  it("a 0-byte file → empty, nothing created", async () => {
    const h = harness();
    await ready(h);
    expect(h.a.ingest({ taskId: "t1", file: new File([], "e.txt") })).toEqual({ ok: false, reason: "empty" });
    expect(h.created).toEqual([]);
  });

  it("over the quota → quota, nothing created", async () => {
    const h = harness({ quota: 100 });
    h.engine.rows.set("old", attachment("old", { sizeBytes: 95n, referenced: true }));
    await ready(h);
    expect(h.a.ingest({ taskId: "t1", file: png("0123456789") })).toEqual({ ok: false, reason: "quota" });
    expect(h.created).toEqual([]);
  });

  it("over 5 GiB → too-large", async () => {
    const h = harness({ quota: 100 * GB });
    await ready(h);
    const huge = { name: "big.bin", type: "", size: 5 * GB + 1, slice: () => new Blob() } as unknown as File;
    expect(h.a.ingest({ taskId: "t1", file: huge })).toEqual({ ok: false, reason: "too-large" });
  });

  it("the owner task not live (the command unavailable) → unavailable, surfaced, nothing kept", async () => {
    const h = harness();
    await ready(h);
    const a = createAttachments({ engine: h.engine, create: () => false, enabled: () => true, quota: () => GB, env: h.env });
    live.push(a);
    await a.load();
    expect(a.ingest({ taskId: "gone", file: png() })).toEqual({ ok: false, reason: "unavailable" });
    expect(await a.pendingUploads()).toBe(0);
  });

  it("ok → the CREATE at once, local preparing with the file's object URL, markdown, the original stored under the normalized type", async () => {
    const h = harness();
    await ready(h);
    const r = h.a.ingest({ taskId: "t1", file: new File(["abc"], "a b].png", { type: "image/png;x" }) });
    expect(r.ok).toBe(true);
    const id = (r as { id: string }).id;
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(r).toMatchObject({ markdown: `![a b\\].png](att:${id})` });
    expect(h.created).toEqual([{ id, taskId: "t1", kind: AttachmentKind.IMAGE, name: "a b].png", mime: "image/png", sizeBytes: 3 }]);
    expect(h.a.local(id)).toMatchObject({ state: "preparing", objectUrl: "blob:a b].png" });
    expect(await h.a.pendingUploads()).toBe(1);
    const db = await h.db();
    await until(async () => (await db.get(id, "o")) !== undefined);
    const o = (await db.get(id, "o"))!;
    expect(await o.text()).toBe("abc");
    expect(o.type).toBe("image/png");
    expect(await db.local(id)).toMatchObject({ id, state: "preparing" });
  });

  it("a voice note carries its duration and waveform; a file without a type is application/octet-stream", async () => {
    const h = harness();
    await ready(h);
    const wave = new Uint8Array(48).fill(7);
    h.a.ingest({ taskId: "t1", file: new File(["ogg"], "Voice note", { type: "audio/webm;codecs=opus" }), durationMs: 4200, waveform: wave });
    h.a.ingest({ taskId: "t1", file: new File(["x"], "notes") });
    expect(h.created[0]).toMatchObject({ kind: AttachmentKind.AUDIO, mime: "audio/webm;codecs=opus", durationMs: 4200, waveform: wave });
    expect(h.created[1]).toMatchObject({ kind: AttachmentKind.FILE, mime: "application/octet-stream", name: "notes" });
  });

  it("an audio file is audio with its probed duration (rounded) and no waveform, once the probe answers", async () => {
    const probe = deferred<number | undefined>();
    const h = harness({ probeDuration: () => probe.promise });
    await ready(h);
    const r = h.a.ingest({ taskId: "t1", file: new File(["wav"], "tone.wav", { type: "audio/wav" }) });
    expect(r).toMatchObject({ ok: true, markdown: expect.stringMatching(/^\[tone\.wav\]\(att:/) });
    const id = (r as { id: string }).id;
    expect(h.a.local(id)).toMatchObject({ state: "preparing" }); // shown at once
    expect(h.created).toEqual([]); // the CREATE waits for the length
    probe.resolve(1234);
    await until(() => h.created.length === 1);
    expect(h.created[0]).toEqual({ id, taskId: "t1", kind: AttachmentKind.AUDIO, name: "tone.wav", mime: "audio/wav", sizeBytes: 3, durationMs: 1234 });
    expect(h.created[0]!.waveform).toBeUndefined();
    h.engine.confirm(id);
    await until(() => h.client.complete.mock.calls.length === 1); // stored from the device store as any file
    expect(h.puts.map((p) => p.url)).toEqual([`put:${id}/o`]);
  });

  it("an audio file whose length the browser cannot tell (no answer, a stream, a decode error) is a file card", async () => {
    const h = harness({ probeDuration: async () => undefined });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: new File(["mp3"], "song.mp3", { type: "audio/mpeg" }) }) as { id: string };
    await until(() => h.created.length === 1);
    expect(h.created[0]).toEqual({ id, taskId: "t1", kind: AttachmentKind.FILE, name: "song.mp3", mime: "audio/mpeg", sizeBytes: 3 });
  });

  it("a recording (it has its duration) is not probed", async () => {
    const probe = vi.fn(async () => 5);
    const h = harness({ probeDuration: probe });
    await ready(h);
    h.a.ingest({ taskId: "t1", file: new File(["ogg"], "Voice note", { type: "audio/webm;codecs=opus" }), durationMs: 4200 });
    expect(h.created).toHaveLength(1); // synchronous, as before
    expect(probe).not.toHaveBeenCalled();
  });

  it("before load() it throws (a caller loads first); with attachments off → off", async () => {
    const h = harness();
    expect(() => h.a.ingest({ taskId: "t1", file: png() })).toThrow();
    const off = createAttachments({ engine: h.engine, create: () => true, enabled: () => false, quota: () => GB, env: h.env });
    live.push(off);
    await off.load();
    expect(off.ingest({ taskId: "t1", file: png() })).toEqual({ ok: false, reason: "off" });
  });
});

describe("the upload queue (A20, A21)", () => {
  it("never presigns before the server has the row; the preview is made at once meanwhile (A20: a hard rule)", async () => {
    const h = harness();
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png("0123456789") }) as { id: string };
    const db = await h.db();
    await until(async () => (await db.local(id))?.previewMime === "image/webp");
    expect(await (await db.get(id, "p"))?.text()).toBe("webp"); // stored for the block and a reload
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    // The optimistic row is in the store, but a presign before the server has it is a 404 that
    // queues the attachment's prefix for deletion.
    expect(h.engine.attachment(id)).toBeDefined();
    expect(h.client.presign).not.toHaveBeenCalled();
    h.engine.confirm(id);
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(h.previews).toHaveLength(1); // not made twice
  });

  it("an unconfirmed CREATE of an account without access is looked at rarely, and uploads once it is acked (ADR 0064)", async () => {
    const h = harness();
    h.engine.held = 1;
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png("0123456789") }) as { id: string };
    await settle();
    const looks = vi.spyOn(h.engine, "isConfirmed");
    for (let i = 0; i < 300; i++) {
      // ten minutes in 2 s steps (IndexedDB needs real macrotasks between them): 300 looks if it polled every 2 s
      await vi.advanceTimersByTimeAsync(2_000);
      await new Promise((r) => setImmediate(r));
    }
    expect(looks.mock.calls.length).toBeLessThanOrEqual(30);
    expect(h.client.presign).not.toHaveBeenCalled();
    // Access returns and the CREATE is acked (an ack changes no visible state: no change event).
    h.engine.held = 0;
    h.engine.confirmed.add(id);
    for (let i = 0; i < 30; i++) {
      await vi.advanceTimersByTimeAsync(2_000);
      await new Promise((r) => setImmediate(r));
    }
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(h.puts.length).toBeGreaterThan(0);
  });

  it("the probed size reaches the local state before the row has dimensions (A27: the block reserves its box)", async () => {
    const h = harness();
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png("0123456789") }) as { id: string };
    expect(h.a.local(id)?.width).toBeUndefined();
    await until(() => h.a.local(id)?.width === PREVIEW.width);
    expect(h.a.local(id)).toMatchObject({ state: "preparing", width: PREVIEW.width, height: PREVIEW.height });
    expect(h.engine.attachment(id)?.width).toBe(0);
  });

  it("an image whose preview cannot be made (HEIC this browser cannot decode, a decode failure, > 100 MP) is marked noPreview, kept once ready and after a reload (K7, A14: a file card)", async () => {
    const factory = new IDBFactory();
    const engine = fakeEngine();
    const first = harness({ factory, engine, preview: async () => null });
    await ready(first);
    const { id } = first.a.ingest({ taskId: "t1", file: new File(["heic"], "IMG_0001.HEIC", { type: "image/heic" }) }) as { id: string };
    expect(first.a.local(id)?.noPreview).toBeUndefined();
    await until(() => first.a.local(id)?.noPreview === true);
    expect(first.a.local(id)).toMatchObject({ state: "preparing", noPreview: true });
    const db = await first.db();
    await until(async () => (await db.local(id))?.previewMime === "");
    first.a.dispose();
    // After a reload, the stored decision says so before any upload.
    const second = harness({ factory, engine, preview: async () => null, online: false });
    await ready(second);
    await until(() => second.a.local(id)?.noPreview === true);
    second.online.v = true;
    engine.confirm(id);
    second.fire("online");
    await until(() => second.client.complete.mock.calls.length === 1);
    expect(second.client.complete).toHaveBeenCalledWith(id, { previewMime: "", width: 0, height: 0 });
    engine.confirm(id, { uploadState: UploadState.READY });
    await until(() => second.a.local(id)?.state === "ready");
    expect(second.a.local(id)?.noPreview).toBe(true);
  });

  it("a preview renderer that cannot load (offline, a first paste) decides nothing: no card, nothing stored, and the upload makes the preview once it loads", async () => {
    let loads = false;
    const h = harness({
      online: false,
      preview: async () => {
        if (!loads) throw new Error("renderer unavailable");
        return PREVIEW;
      },
    });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: new File(["png"], "offline.png", { type: "image/png" }) }) as { id: string };
    const db = await h.db();
    await until(async () => (await db.local(id)) !== undefined);
    await settle();
    expect(h.a.local(id)?.noPreview).toBeUndefined();
    expect((await db.local(id))?.previewMime).toBeUndefined();
    loads = true;
    h.online.v = true;
    h.engine.confirm(id);
    h.fire("online");
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(h.client.complete).toHaveBeenCalledWith(id, { previewMime: "image/webp", width: 4000, height: 3000 });
    expect(h.a.local(id)?.noPreview).toBeUndefined();
  });

  it("online, a renderer that never loads (a page older than a deploy) holds no other upload, and after three tries 30 s apart the image is a file card that uploads (A14)", async () => {
    let tries = 0;
    const h = harness({
      preview: async (b) => {
        if (b.size === 5) { // stuck.png (the queue reads a Blob back, nameless)
          tries++;
          throw new Error("renderer unavailable");
        }
        return PREVIEW;
      },
    });
    await ready(h);
    const stuck = (h.a.ingest({ taskId: "t1", file: new File(["stuck"], "stuck.png", { type: "image/png" }) }) as { id: string }).id;
    const other = (h.a.ingest({ taskId: "t1", file: new File(["o"], "other.png", { type: "image/png" }) }) as { id: string }).id;
    h.engine.confirm(stuck);
    h.engine.confirm(other);
    h.fire("online");
    await until(() => h.client.complete.mock.calls.some(([id]) => id === other));
    expect(h.client.complete.mock.calls.some(([id]) => id === stuck)).toBe(false);
    // Polled every 2 s, but a try counts only 30 s after the last: no card within the first minute.
    const step = async (ms: number) => {
      for (let t = 0; t < ms; t += 2_000) {
        await vi.advanceTimersByTimeAsync(2_000);
        await settle();
      }
    };
    await step(50_000);
    expect(h.client.complete.mock.calls.some(([id]) => id === stuck)).toBe(false);
    expect(tries).toBeGreaterThan(3);
    await step(14_000);
    await until(() => h.client.complete.mock.calls.some(([id]) => id === stuck));
    expect(h.client.complete).toHaveBeenCalledWith(stuck, { previewMime: "", width: 0, height: 0 });
    expect(h.a.local(stuck)?.noPreview).toBe(true);
  });

  it("waits for the preview, then presign → two PUTs (progress) → complete; the original dropped, the preview kept", async () => {
    const gate = deferred<PreviewResult | null>();
    const h = harness({
      preview: (b) => {
        h.previews.push(b);
        return gate.promise;
      },
    });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png("0123456789") }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.previews.length === 1);
    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    expect(h.client.presign).not.toHaveBeenCalled();
    gate.resolve(PREVIEW);
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(h.previews).toHaveLength(1);
    expect(h.client.presign).toHaveBeenCalledWith(id, { mime: "image/webp", size: 4 });
    expect(h.puts.map((p) => p.url)).toEqual([`put:${id}/o`, `put:${id}/p`]);
    expect(await h.puts[0]!.body.text()).toBe("0123456789");
    expect(h.puts[1]!.body.type).toBe("image/webp");
    expect(h.client.complete).toHaveBeenCalledWith(id, { previewMime: "image/webp", width: 4000, height: 3000 });
    const db = await h.db();
    await until(async () => (await db.local(id)) === undefined);
    expect(await db.get(id, "o")).toBeUndefined();
    expect((await db.get(id, "p"))?.type).toBe("image/webp");
    expect(h.a.local(id)).toMatchObject({ state: "uploading", progress: 1 });
    // The server's UPDATE change (ready + preview fields) reaches the store: the block stops showing an upload.
    h.engine.update(id, { uploadState: UploadState.READY, previewMime: "image/webp", previewBytes: 4n, width: 4000, height: 3000 });
    expect(h.a.local(id)).toMatchObject({ state: "ready" });
    expect(await h.a.pendingUploads()).toBe(0);
  });

  it("progress follows the bytes of both PUTs", async () => {
    const seen: (number | undefined)[] = [];
    const h: Harness = harness({
      put: async (url, _h, body, progress) => {
        progress(body.size / 2);
        seen.push(h.a.local(id)?.progress);
        progress(body.size);
        seen.push(h.a.local(id)?.progress);
        return 200;
      },
      preview: async () => ({ preview: new Blob(["pppppp"], { type: "image/webp" }), previewMime: "image/webp", width: 10, height: 10 }),
    });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png("oooooo") }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(seen).toEqual([0.25, 0.5, 0.75, 1]);
  });

  it("a file: presign without a preview, complete with an empty preview mime and zero dimensions; the original dropped", async () => {
    const h = harness();
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: new File(["%PDF"], "a.pdf", { type: "application/pdf" }) }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(h.previews).toEqual([]);
    expect(h.client.presign).toHaveBeenCalledWith(id, null);
    expect(h.puts.map((p) => p.url)).toEqual([`put:${id}/o`]);
    expect(h.client.complete).toHaveBeenCalledWith(id, { previewMime: "", width: 0, height: 0 });
    const db = await h.db();
    await until(async () => (await db.ids()).length === 0);
  });

  it("an image that is its own preview: presign null, complete with its own mime; kept as the preview", async () => {
    const h = harness({ preview: async () => ({ previewMime: "image/png", width: 900, height: 600 }) });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png("small") }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(h.client.presign).toHaveBeenCalledWith(id, null);
    expect(h.puts.map((p) => p.url)).toEqual([`put:${id}/o`]);
    expect(h.client.complete).toHaveBeenCalledWith(id, { previewMime: "image/png", width: 900, height: 600 });
    const db = await h.db();
    await until(async () => (await db.local(id)) === undefined);
    expect(await (await db.get(id, "p"))?.text()).toBe("small");
    expect(await db.get(id, "o")).toBeUndefined();
  });

  it("a short voice note keeps its original after the upload (it plays from the device)", async () => {
    const h = harness({ probeDuration: async () => 1000 });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: new File(["ogg"], "v", { type: "audio/ogg" }) }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.client.complete.mock.calls.length === 1);
    const db = await h.db();
    await until(async () => (await db.local(id)) === undefined);
    expect(await (await db.get(id, "o"))?.text()).toBe("ogg");
  });

  it("a reload between the steps resumes: the preview regenerated from the stored original (Review Focus 1)", async () => {
    const factory = new IDBFactory();
    const engine = fakeEngine();
    const first = harness({ factory, engine, preview: () => new Promise(() => {}) }); // the tab closes before the preview exists
    await ready(first);
    const { id } = first.a.ingest({ taskId: "t1", file: png("ORIGINAL") }) as { id: string };
    const db = await first.db();
    await until(async () => (await db.get(id, "o")) !== undefined);
    first.a.dispose();
    engine.confirm(id); // the CREATE reached the server (the outbox survives the reload)
    const second = harness({ factory, engine });
    await ready(second);
    await until(() => second.client.complete.mock.calls.length === 1);
    expect(await second.previews[0]!.text()).toBe("ORIGINAL");
    expect(second.client.presign).toHaveBeenCalledWith(id, { mime: "image/webp", size: 4 });
    expect(second.puts.map((p) => p.url)).toEqual([`put:${id}/o`, `put:${id}/p`]);
    expect(second.a.local(id)).toMatchObject({ state: "uploading" });
  });

  it("a reload after the preview: it is not made again", async () => {
    const factory = new IDBFactory();
    const engine = fakeEngine();
    const first = harness({ factory, engine });
    await ready(first);
    const { id } = first.a.ingest({ taskId: "t1", file: png() }) as { id: string };
    engine.status = "syncing";
    engine.confirmed.add(id); // confirmed while this tab is not looking (no change event)
    first.a.retry(id);
    await until(() => first.previews.length === 1);
    const db = await first.db();
    await until(async () => (await db.local(id))?.previewMime === "image/webp");
    first.a.dispose();
    const second = harness({ factory, engine, client: { presign: async () => ({ ok: false, error: "network" }) } });
    await ready(second);
    await until(() => second.client.presign.mock.calls.length === 1);
    expect(second.previews).toEqual([]);
    expect(second.client.presign).toHaveBeenCalledWith(id, { mime: "image/webp", size: 4 });
  });

  it("403 on a PUT (the signature expired) → one re-presign, then it goes on", async () => {
    let n = 0;
    const h = harness({
      put: async (url, _h, body, progress) => {
        h.puts.push({ url, body });
        progress(body.size);
        return ++n === 1 ? 403 : 200;
      },
    });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png() }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(h.client.presign).toHaveBeenCalledTimes(2);
    expect(h.puts.map((p) => p.url)).toEqual([`put:${id}/o`, `put:${id}/o`, `put:${id}/p`]);
  });

  it("429 → waits Retry-After before asking again", async () => {
    let n = 0;
    const h = harness({
      client: { presign: async () => (++n === 1 ? { ok: false, error: "rate_limited", retryAfter: 7 } : { ok: true, value: { original: { url: "o", headers: {} }, preview: { url: "p", headers: {} } } }) },
    });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png() }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.client.presign.mock.calls.length === 1);
    h.engine.confirm("unrelated"); // a change wakes the queue: the wait still holds
    await settle();
    await vi.advanceTimersByTimeAsync(6_500);
    await settle();
    expect(h.client.presign).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(600);
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(h.client.presign).toHaveBeenCalledTimes(2);
  });

  it("a network failure backs off (1 s, then longer) and resumes when online again", async () => {
    let n = 0;
    const h = harness({ client: { presign: async (id) => (++n <= 2 ? { ok: false, error: "network" } : { ok: true, value: { original: { url: `put:${id}/o`, headers: {} }, preview: null } }) } });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: new File(["x"], "x.txt", { type: "text/plain" }) }) as { id: string };
    h.engine.confirm(id);
    await until(() => n === 1);
    await vi.advanceTimersByTimeAsync(1_000);
    await until(() => n === 2);
    h.online.v = false;
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    expect(n).toBe(2); // offline: no request
    h.online.v = true;
    h.fire("online");
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(h.a.local(id)).toMatchObject({ state: "uploading" });
  });

  it("presign 404 (purged) → failed / gone, bytes evicted", async () => {
    const h = harness({ client: { presign: async () => ({ ok: false, error: "not_found" }) } });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png() }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.a.local(id)?.state === "failed");
    expect(h.a.local(id)).toMatchObject({ state: "failed", reason: "gone" });
    const db = await h.db();
    await until(async () => (await db.get(id, "o")) === undefined && (await db.get(id, "p")) === undefined);
    expect(await h.a.pendingUploads()).toBe(0);
  });

  it("complete 404 (the row purged mid-upload, its task deleted forever) → failed / gone, bytes evicted", async () => {
    const h = harness({ client: { complete: async () => ({ ok: false, error: "not_found" }) } });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png() }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.a.local(id)?.state === "failed");
    expect(h.a.local(id)).toMatchObject({ state: "failed", reason: "gone" });
    expect(h.puts).toHaveLength(2);
    const db = await h.db();
    await until(async () => (await db.get(id, "o")) === undefined && (await db.get(id, "p")) === undefined);
    expect(await h.a.pendingUploads()).toBe(0);
  });

  it("presign 409 (already uploaded) finishes it without uploading", async () => {
    const h = harness({ client: { presign: async () => ({ ok: false, error: "conflict" }) } });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: new File(["x"], "x.txt", { type: "text/plain" }) }) as { id: string };
    h.engine.confirm(id);
    const db = await h.db();
    await until(async () => (await db.ids()).length === 0);
    expect(h.puts).toEqual([]);
  });

  it("complete 409 (not uploaded) re-uploads after a back-off", async () => {
    let n = 0;
    const h = harness({ client: { complete: async () => (++n === 1 ? { ok: false, error: "conflict" } : { ok: true, value: undefined }) } });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: new File(["x"], "x.txt", { type: "text/plain" }) }) as { id: string };
    h.engine.confirm(id);
    await until(() => n === 1);
    await vi.advanceTimersByTimeAsync(1_000);
    await until(() => n === 2);
    expect(h.client.presign).toHaveBeenCalledTimes(2);
    expect(h.puts).toHaveLength(2);
  });

  it("a rejected CREATE (QUOTA_EXCEEDED) → failed / quota, kept across a reload", async () => {
    const factory = new IDBFactory();
    const engine = fakeEngine();
    const h = harness({ factory, engine });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png() }) as { id: string };
    const db = await h.db();
    await until(async () => (await db.local(id)) !== undefined);
    engine.reject(id, RejectCode.QUOTA_EXCEEDED);
    expect(h.a.local(id)).toMatchObject({ state: "failed", reason: "quota" });
    await until(async () => (await db.local(id))?.state === "failed");
    await settle();
    expect(await db.get(id, "o")).toBeDefined(); // the rollback's change does not evict it
    h.a.dispose();
    const again = harness({ factory, engine });
    await ready(again);
    await vi.advanceTimersByTimeAsync(2 * 24 * 3_600_000); // past the reconciliation's grace too
    await settle();
    expect(again.a.local(id)).toMatchObject({ state: "failed", reason: "quota" });
    expect(await db.local(id)).toMatchObject({ state: "failed", reason: "quota" });
    expect(again.client.presign).not.toHaveBeenCalled();
  });

  it("a rejected CREATE for another reason → failed / invalid", async () => {
    const h = harness();
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png() }) as { id: string };
    h.engine.reject(id, RejectCode.INVALID);
    expect(h.a.local(id)).toMatchObject({ state: "failed", reason: "invalid" });
  });

  it("QuotaExceededError storing the original, online → uploads from the in-memory file", async () => {
    const factory = new IDBFactory();
    const h = harness({
      factory,
      openBlobs: async () => {
        const db = await openBlobs(factory);
        return { ...db, putOriginal: async () => Promise.reject(new DOMException("full", "QuotaExceededError")) };
      },
    });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png("IN-MEMORY") }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(await h.puts[0]!.body.text()).toBe("IN-MEMORY");
    expect(h.puts.map((p) => p.url)).toEqual([`put:${id}/o`, `put:${id}/p`]);
  });

  it("IndexedDB cannot store the original (an AbortError, the database stalls afterwards) → uploads from the in-memory file and is ready", async () => {
    // Playwright's ephemeral WebKit: a Blob write aborts, and every later request on the database never settles.
    const stalled = <T,>() => new Promise<T>(() => {});
    const h = harness({
      openBlobs: async () => ({
        put: stalled,
        putOriginal: async () => Promise.reject(new DOMException("aborted", "AbortError")),
        get: stalled,
        drop: stalled,
        local: stalled,
        setLocal: stalled,
        forget: stalled,
        locals: stalled,
        ids: stalled,
        close: () => {},
      }),
    });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png("IN-MEMORY") }) as { id: string };
    expect(h.a.local(id)).toMatchObject({ state: "preparing" });
    h.engine.confirm(id);
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(await h.puts[0]!.body.text()).toBe("IN-MEMORY");
    expect(h.puts.map((p) => p.url)).toEqual([`put:${id}/o`, `put:${id}/p`]);
    h.engine.update(id, { uploadState: UploadState.READY });
    expect(h.a.local(id)).toMatchObject({ state: "ready", objectUrl: "blob:shot.png" });
  });

  it("IndexedDB cannot store the original (every call rejects) → uploads from the in-memory file", async () => {
    const no = () => Promise.reject(new DOMException("aborted", "AbortError"));
    const h = harness({ openBlobs: async () => ({ put: no, putOriginal: no, get: no, drop: no, local: no, setLocal: no, forget: no, locals: no, ids: no, close: () => {} }) });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: new File(["PDF"], "a.pdf", { type: "application/pdf" }) }) as { id: string };
    h.engine.confirm(id);
    await until(() => h.client.complete.mock.calls.length === 1);
    expect(h.puts.map((p) => p.url)).toEqual([`put:${id}/o`]);
  });

  it("QuotaExceededError storing the original, offline → failed / device-full", async () => {
    const factory = new IDBFactory();
    const h = harness({
      factory,
      online: false,
      openBlobs: async () => {
        const db = await openBlobs(factory);
        return { ...db, putOriginal: async () => Promise.reject(new DOMException("full", "QuotaExceededError")) };
      },
    });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png() }) as { id: string };
    await until(() => h.a.local(id)?.state === "failed");
    expect(h.a.local(id)).toMatchObject({ state: "failed", reason: "device-full" });
  });

  it("two controllers sharing one lock (two tabs) → one upload", async () => {
    const factory = new IDBFactory();
    const engine = fakeEngine();
    const locks = fifoLocks();
    const one = harness({ factory, engine, locks });
    const two = harness({ factory, engine, locks });
    await ready(one);
    await ready(two);
    const { id } = two.a.ingest({ taskId: "t1", file: png() }) as { id: string }; // the second tab pastes
    const db = await one.db();
    await until(async () => (await db.get(id, "o")) !== undefined);
    engine.confirm(id);
    await until(() => one.client.complete.mock.calls.length + two.client.complete.mock.calls.length === 1);
    await settle();
    expect(one.client.presign.mock.calls.length + two.client.presign.mock.calls.length).toBe(1);
    expect(one.client.presign).toHaveBeenCalledOnce(); // the lock holder uploads
    expect(one.puts.length + two.puts.length).toBe(2);
  });

  it("the uploading tab closes mid-upload: the other takes the lock and finishes; nothing uploads twice (Review Focus 3)", async () => {
    const factory = new IDBFactory();
    const engine = fakeEngine();
    const locks = fifoLocks();
    const hang = deferred<number>();
    const one = harness({
      factory,
      engine,
      locks,
      put: (url, _h, body, _p, signal) => {
        one.puts.push({ url, body, signal });
        signal?.addEventListener("abort", () => hang.resolve(0));
        return hang.promise;
      },
    });
    const two = harness({ factory, engine, locks });
    await ready(one);
    await ready(two);
    const { id } = one.a.ingest({ taskId: "t1", file: png() }) as { id: string };
    engine.confirm(id);
    await until(() => one.puts.length === 1);
    one.a.dispose(); // the tab closes
    expect(one.puts[0]!.signal?.aborted).toBe(true);
    await until(() => two.client.complete.mock.calls.length === 1);
    expect(one.client.complete).not.toHaveBeenCalled();
    expect(two.puts.map((p) => p.url)).toEqual([`put:${id}/o`, `put:${id}/p`]);
  });

  it("retry() of a failed / device-full upload tries again", async () => {
    const factory = new IDBFactory();
    let full = true;
    const h = harness({
      factory,
      online: false,
      openBlobs: async () => {
        const db = await openBlobs(factory);
        return { ...db, putOriginal: (rec, b) => (full ? Promise.reject(new DOMException("full", "QuotaExceededError")) : db.putOriginal(rec, b)) };
      },
    });
    await ready(h);
    const { id } = h.a.ingest({ taskId: "t1", file: png() }) as { id: string };
    await until(() => h.a.local(id)?.state === "failed");
    full = false;
    h.online.v = true;
    h.engine.confirm(id);
    h.a.retry(id);
    await until(() => h.client.complete.mock.calls.length === 1);
  });
});

describe("two tabs on separate engines (fix round 1: the lock holder learns of another tab's paste)", () => {
  /** A BroadcastChannel stand-in shared by the tabs: a ping reaches every other member. */
  function bus() {
    const members = new Set<() => void>();
    const join: NonNullable<AttachmentsEnv["channel"]> = (onPing) => {
      members.add(onPing);
      return { ping: () => members.forEach((m) => m !== onPing && m()), close: () => members.delete(onPing) };
    };
    return join;
  }

  async function scene(withBus: boolean) {
    const factory = new IDBFactory();
    const locks = fifoLocks();
    const channel = withBus ? bus() : () => undefined;
    const engineA = fakeEngine();
    const engineB = fakeEngine();
    const gate = deferred<void>();
    const a = harness({ factory, engine: engineA, locks, channel });
    const b = harness({
      factory,
      engine: engineB,
      locks,
      channel,
      openBlobs: async () => {
        const db = await openBlobs(factory);
        return { ...db, putOriginal: async (rec, o) => (await gate.promise, db.putOriginal(rec, o)) };
      },
    });
    await ready(a); // A takes the lock
    await ready(b);
    await settle();
    const { id } = b.a.ingest({ taskId: "t1", file: png("FROM-B") }) as { id: string }; // B pastes; its write is slow
    engineA.confirm(id, { kind: AttachmentKind.IMAGE, mime: "image/png", name: "shot.png", sizeBytes: 6n }); // the server's CREATE reaches A first
    engineB.confirm(id);
    await settle();
    expect(a.client.presign).not.toHaveBeenCalled(); // A looked: no record yet
    gate.resolve();
    const db = await a.db();
    await until(async () => (await db.local(id)) !== undefined);
    return { a, b, id };
  }

  it("B's ping after its record commits wakes A, which uploads", async () => {
    const { a, b, id } = await scene(true);
    await until(() => a.client.complete.mock.calls.length === 1);
    expect(await a.puts[0]!.body.text()).toBe("FROM-B");
    expect(a.client.presign).toHaveBeenCalledWith(id, { mime: "image/webp", size: 4 });
    expect(b.client.presign).not.toHaveBeenCalled();
  });

  it("B's CREATE rejected after A learnt the record: A takes the stored failure, stops polling it, and prefetches again (fix round 2)", async () => {
    const factory = new IDBFactory();
    const locks = fifoLocks();
    const channel = bus();
    const engineA = fakeEngine();
    const engineB = fakeEngine();
    engineA.confirm("r1", { kind: AttachmentKind.IMAGE, uploadState: UploadState.READY, previewMime: "image/webp" });
    let reads = 0;
    const fetched = vi.fn(async (..._a: Parameters<typeof fetch>) => new Response(new Blob(["x"], { type: "image/webp" })));
    let fetching = false; // prefetch allowed only once the test says so (to see it come back)
    const a = harness({
      factory,
      engine: engineA,
      locks,
      channel,
      visible: false,
      fetch: ((...args: Parameters<typeof fetch>) => (fetching ? fetched(...args) : new Promise(() => {}))) as unknown as typeof fetch,
      openBlobs: async () => {
        const db = await openBlobs(factory);
        return { ...db, locals: () => (reads++, db.locals()) };
      },
    });
    const b = harness({ factory, engine: engineB, locks, channel });
    await ready(a);
    await ready(b);
    await settle();
    const { id } = b.a.ingest({ taskId: "t1", file: png("FROM-B") }) as { id: string };
    await until(() => a.a.local(id) !== undefined); // A learnt B's record (the ping), as preparing
    expect(a.a.local(id)).toMatchObject({ state: "preparing" });
    engineB.reject(id, RejectCode.QUOTA_EXCEEDED); // only B hears it; A's engine never had the row
    await until(() => a.a.local(id)?.state === "failed");
    expect(a.a.local(id)).toMatchObject({ state: "failed", reason: "quota" });
    expect(await a.a.pendingUploads()).toBe(1); // its bytes are still only on this device
    await settle();
    const before = reads;
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(reads).toBe(before); // no more polling for it
    expect(a.client.presign).not.toHaveBeenCalled();
    fetching = true;
    a.visible.v = true;
    a.fire("visible");
    await until(() => fetched.mock.calls.length === 1); // nothing waits: the prefetch runs again
    expect(fetched.mock.calls[0]![0]).toBe("/api/attachments/r1/preview");
  });

  it("without the ping A would sleep on (the gap the channel closes)", async () => {
    const { a } = await scene(false);
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(a.client.presign).not.toHaveBeenCalled();
  });
});

/** An exclusive FIFO lock manager shared by the tabs of one browser. */
function fifoLocks(): NonNullable<AttachmentsEnv["locks"]> {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    request<T>(_name: string, cb: () => Promise<T>): Promise<T> {
      const run = tail.then(cb);
      tail = run.catch(() => {});
      return run;
    },
  };
}

describe("eviction and reconciliation", () => {
  it("a PURGE change evicts the bytes", async () => {
    const h = harness();
    h.engine.confirm("r1", { kind: AttachmentKind.IMAGE, uploadState: UploadState.READY, previewMime: "image/webp" });
    const db = await h.db();
    await db.put("r1", "p", new Blob(["p"]));
    await ready(h);
    h.engine.purge("r1");
    await until(async () => (await db.ids()).length === 0);
  });

  it("start-up reconciliation drops entries with no row past the grace, keeps young ones and those with rows", async () => {
    const h = harness();
    const now = Date.now();
    const old = idAt(now - 2 * 24 * 3_600_000, 1);
    const young = idAt(now - 60_000, 2);
    const kept = idAt(now - 2 * 24 * 3_600_000, 3);
    h.engine.confirm(kept, { uploadState: UploadState.READY, kind: AttachmentKind.IMAGE, previewMime: "image/webp" });
    const db = await h.db();
    await db.put(old, "p", new Blob(["p"]));
    await db.setLocal({ id: old, state: "uploading" });
    await db.put(young, "o", new Blob(["o"]));
    await db.put(kept, "p", new Blob(["p"]));
    await ready(h);
    await until(async () => !(await db.ids()).includes(old));
    await settle();
    expect(await db.ids()).toEqual([old, young, kept].filter((x) => x !== old).sort());
  });

  it("no reconciliation before the engine has caught up (a re-bootstrap's empty store must not drop the device's files)", async () => {
    const h = harness();
    h.engine.status = "syncing";
    const old = idAt(Date.now() - 2 * 24 * 3_600_000, 1);
    const db = await h.db();
    await db.put(old, "o", new Blob(["o"]));
    await ready(h);
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(await db.ids()).toEqual([old]);
    h.engine.status = "synced";
    await vi.advanceTimersByTimeAsync(10_000);
    await until(async () => (await db.ids()).length === 0);
  });
});

describe("prefetch (A18, A19)", () => {
  function rows(e: FakeEngine) {
    const ready = { uploadState: UploadState.READY };
    const t = Date.now();
    e.confirm(idAt(t - 5000, 1), { ...ready, kind: AttachmentKind.IMAGE, previewMime: "image/webp" }); // old image
    e.confirm(idAt(t - 1000, 2), { ...ready, kind: AttachmentKind.IMAGE, previewMime: "image/png" }); // newest image (own preview)
    e.confirm(idAt(t - 3000, 3), { ...ready, kind: AttachmentKind.AUDIO, sizeBytes: BigInt(4 * MB) }); // a voice note
    e.confirm(idAt(t - 2000, 4), { ...ready, kind: AttachmentKind.AUDIO, sizeBytes: BigInt(6 * MB) }); // over 5 MB
    e.confirm(idAt(t - 900, 5), { ...ready, kind: AttachmentKind.IMAGE, previewMime: "image/webp", taskId: "archived" }); // not in the store
    e.confirm(idAt(t - 800, 6), { kind: AttachmentKind.IMAGE }); // pending
    e.confirm(idAt(t - 700, 7), { ...ready, kind: AttachmentKind.FILE }); // a file
    e.confirm(idAt(t - 600, 8), { ...ready, kind: AttachmentKind.IMAGE, previewMime: "" }); // no preview (a file card)
    return { t, id: (n: number, ms: number) => idAt(t - ms, n) };
  }

  it("ready images' previews and voice notes ≤ 5 MB of store tasks, newest first, two in flight, stored", async () => {
    const engine = fakeEngine();
    const { id } = rows(engine);
    const calls: string[] = [];
    const answers: ReturnType<typeof deferred<Response>>[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const h = harness({
      engine,
      fetch: (async (url: string) => {
        calls.push(url);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const d = deferred<Response>();
        answers.push(d);
        const r = await d.promise;
        inFlight--;
        return r;
      }) as unknown as typeof fetch,
    });
    await ready(h);
    await until(() => calls.length === 2);
    expect(calls).toEqual([`/api/attachments/${id(2, 1000)}/preview`, `/api/attachments/${id(3, 3000)}/original`]);
    answers[0]!.resolve(new Response(new Blob(["P2"], { type: "image/png" })));
    await until(() => calls.length === 3);
    expect(calls[2]).toBe(`/api/attachments/${id(1, 5000)}/preview`);
    answers[1]!.resolve(new Response(new Blob(["O3"], { type: "audio/ogg" })));
    answers[2]!.resolve(new Response(new Blob(["P1"], { type: "image/webp" })));
    const db = await h.db();
    await until(async () => (await db.ids()).length === 3);
    expect(await (await db.get(id(2, 1000), "p"))?.text()).toBe("P2");
    expect(await (await db.get(id(3, 3000), "o"))?.text()).toBe("O3");
    expect(await (await db.get(id(1, 5000), "p"))?.text()).toBe("P1");
    expect(maxInFlight).toBe(2);
    await settle();
    expect(calls).toHaveLength(3);
  });

  it("paused while hidden; resumes when visible", async () => {
    const engine = fakeEngine();
    rows(engine);
    const f = vi.fn(async () => new Response(new Blob(["x"])));
    const h = harness({ engine, visible: false, fetch: f as unknown as typeof fetch });
    await ready(h);
    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    expect(f).not.toHaveBeenCalled();
    h.visible.v = true;
    h.fire("visible");
    await until(() => f.mock.calls.length === 3);
  });

  it("stopped below the free-space floor: max(10 %, 500 MB)", async () => {
    const engine = fakeEngine();
    rows(engine);
    const f = vi.fn(async () => new Response(new Blob(["x"])));
    const h = harness({ engine, fetch: f as unknown as typeof fetch, estimate: async () => ({ quota: 20 * GB, usage: 18.5 * GB }) });
    await ready(h);
    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    expect(f).not.toHaveBeenCalled();
    const small = harness({ engine, fetch: f as unknown as typeof fetch, estimate: async () => ({ quota: 2 * GB, usage: 2 * GB - 400 * MB }) });
    await ready(small);
    await settle();
    expect(f).not.toHaveBeenCalled(); // 400 MB free < 500 MB
  });

  it("a newly ready row is prefetched", async () => {
    const f = vi.fn(async () => new Response(new Blob(["x"], { type: "image/webp" })));
    const h = harness({ fetch: f as unknown as typeof fetch });
    await ready(h);
    await settle();
    h.engine.confirm("n1", { kind: AttachmentKind.IMAGE });
    await settle();
    expect(f).not.toHaveBeenCalled();
    h.engine.update("n1", { uploadState: UploadState.READY, previewMime: "image/webp" });
    await until(() => f.mock.calls.length === 1);
    const db = await h.db();
    await until(async () => (await db.get("n1", "p")) !== undefined);
  });
});

describe("url (object URLs, LRU 200)", () => {
  it("a stored rendition → an object URL, the same one again; a ready row's preview fetched and stored; LRU revokes", async () => {
    const revoked: string[] = [];
    let n = 0;
    const f = vi.fn(async () => new Response(new Blob(["net"], { type: "image/webp" })));
    const h = harness({ fetch: f as unknown as typeof fetch, visible: false });
    h.env.objectUrls = { create: () => `blob:${++n}`, revoke: (u) => revoked.push(u) };
    const db = await h.db();
    await db.put("s1", "p", new Blob(["local"]));
    await h.a.load();
    expect(await h.a.url("s1", "p")).toBe("blob:1");
    expect(await h.a.url("s1", "p")).toBe("blob:1");
    expect(await h.a.url("s1", "o")).toBeUndefined();
    expect(await h.a.url("nope", "p")).toBeUndefined();
    expect(f).not.toHaveBeenCalled();
    h.engine.confirm("r1", { kind: AttachmentKind.IMAGE, uploadState: UploadState.READY, previewMime: "image/webp" });
    expect(await h.a.url("r1", "p")).toBe("blob:2");
    expect(f).toHaveBeenCalledWith("/api/attachments/r1/preview", expect.anything());
    expect(await (await db.get("r1", "p"))?.text()).toBe("net");
    for (let i = 0; i < 200; i++) await db.put(`x${i}`, "p", new Blob(["x"]));
    for (let i = 0; i < 200; i++) await h.a.url(`x${i}`, "p");
    expect(revoked).toEqual(["blob:1", "blob:2"]);
  });
});
