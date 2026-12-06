import { flushSync } from "svelte";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";
import { EntityKind, UploadState, type Attachment } from "../core/pb/todopia/sync/v1/entities_pb";
import { openBlobs } from "../blob";
import { attachment } from "../../../test/sync-fixtures";
import { createAttachments, type AttachmentsEngine, type AttachmentsEnv } from "./attachments.svelte";

// The attachments controller's shell part (M5d §6.3, R-S1): the reactive state, `enabled`, `quota`,
// `pendingUploads()`, `local`, and the lazy effects (one load, shared; `start` only with attachments on).

function engine(rows = new Map<string, Attachment>()) {
  const changes = new Set<(b: { attachment: string[] }) => void>();
  const e: AttachmentsEngine & { set(a: Attachment): void } = {
    attachment: (id) => rows.get(id),
    attachments: () => rows.values(),
    isConfirmed: (kind, id) => kind === EntityKind.ATTACHMENT && rows.has(id),
    tasks: new Map(),
    status: "synced",
    held: 0,
    onChange: (cb) => (changes.add(cb as never), () => changes.delete(cb as never)),
    onReject: () => () => {},
    set(a) {
      rows.set(a.id, a);
      changes.forEach((cb) => cb({ attachment: [a.id] }));
    },
  };
  return e;
}

const env = (factory = new IDBFactory()): AttachmentsEnv => ({
  openBlobs: () => openBlobs(factory),
  locks: null,
  online: () => false,
  visible: () => false,
  on: () => () => {},
  objectUrls: { create: () => "blob:x", revoke: () => {} },
});

describe("createAttachments", () => {
  it("enabled and quota read the cached account; nothing loads until asked; ingest before load() throws", () => {
    let on = true;
    const a = createAttachments({ engine: engine(), create: () => true, enabled: () => on, quota: () => 42, env: env() });
    expect([a.enabled, a.quota]).toEqual([true, 42]);
    on = false;
    expect(a.enabled).toBe(false);
    expect(() => a.ingest({ taskId: "t", file: new File(["x"], "x") })).toThrow();
    a.dispose();
  });

  it("load() is one shared load; ingest then works", async () => {
    const a = createAttachments({ engine: engine(), create: () => true, enabled: () => true, quota: () => 1e9, env: env() });
    const [one, two] = [a.load(), a.load()];
    expect(one).toBe(two);
    expect(await one).toBe(true);
    expect(a.ingest({ taskId: "t", file: new File(["x"], "x.txt") })).toMatchObject({ ok: true });
    a.dispose();
  });

  it("start() with attachments off loads nothing", async () => {
    const spy = vi.fn(() => Promise.reject(new Error("never")));
    const a = createAttachments({ engine: engine(), create: () => true, enabled: () => false, quota: () => 0, env: { ...env(), openBlobs: spy } });
    a.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(spy).not.toHaveBeenCalled();
    a.dispose();
  });

  it("local is reactive once loaded: a record on the device shows until its row is ready", async () => {
    const factory = new IDBFactory();
    const db = await openBlobs(factory);
    await db.setLocal({ id: "a1", state: "uploading", progress: 0.5 });
    await db.setLocal({ id: "a2", state: "failed", reason: "gone" });
    const e = engine();
    e.set(attachment("a1"));
    const a = createAttachments({ engine: e, create: () => true, enabled: () => true, quota: () => 1e9, env: env(factory) });
    expect(a.local("a1")).toBeUndefined(); // not loaded yet
    await a.load();
    for (let i = 0; i < 50 && a.local("a1") === undefined; i++) await new Promise((r) => setTimeout(r, 0));
    const seen: (string | undefined)[] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push(a.local("a1")?.state);
      });
    });
    flushSync();
    expect(a.local("a1")).toEqual({ state: "uploading", progress: 0.5 });
    expect(a.local("a2")).toMatchObject({ state: "failed", reason: "gone" });
    e.set(attachment("a1", { uploadState: UploadState.READY }));
    flushSync();
    expect(a.local("a1")).toEqual({ state: "ready" });
    expect(seen).toEqual(["uploading", "ready"]);
    stop();
    a.dispose();
    db.close();
  });

  it("pendingUploads() reads the device store first: right after a reload, before the effects loaded, the records count (A17, final review)", async () => {
    const factory = new IDBFactory();
    const db = await openBlobs(factory);
    await db.setLocal({ id: "a1", state: "uploading", progress: 0.5 });
    await db.setLocal({ id: "a2", state: "failed", reason: "gone" });
    await db.setLocal({ id: "a3", state: "failed", reason: "quota" });
    await db.setLocal({ id: "a4", state: "preparing" });
    const a = createAttachments({ engine: engine(), create: () => true, enabled: () => true, quota: () => 1e9, env: env(factory) });
    // Nothing loaded: a sign-out a moment after the reload still sees them (a1, a4 and the quota-rejected
    // a3, whose bytes are only here; not a2, gone).
    expect(await a.pendingUploads()).toBe(3);
    a.dispose();
    db.close();
  });

  it("start() before attachments are on runs the queue once they turn on (fix round 1: me() answers after idle)", async () => {
    const flag = $state({ on: false });
    const spy = vi.fn(() => openBlobs(new IDBFactory()));
    const a = createAttachments({ engine: engine(), create: () => true, enabled: () => flag.on, quota: () => 1e9, env: { ...env(), openBlobs: spy } });
    a.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(spy).not.toHaveBeenCalled(); // off: the chunk is not even loaded
    flag.on = true; // the deferred me() refresh turns them on
    flushSync();
    for (let i = 0; i < 50 && spy.mock.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 0));
    expect(spy).toHaveBeenCalled(); // loaded and running
    a.dispose();
    flag.on = false;
    flag.on = true;
    flushSync(); // disposed: the watch is gone
  });

  it("dispose before the effects loaded disposes them when they land", async () => {
    const a = createAttachments({ engine: engine(), create: () => true, enabled: () => true, quota: () => 1e9, env: env() });
    const p = a.load();
    a.dispose();
    await p;
    expect(a.ingest({ taskId: "t", file: new File(["x"], "x") })).toEqual({ ok: false, reason: "off" });
  });
});
