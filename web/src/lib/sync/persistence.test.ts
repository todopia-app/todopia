import { toBinary } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { IDBDatabase, IDBFactory, IDBObjectStore, IDBTransaction } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Op, TaskSchema } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import { uuidv7 } from "../core/id";
import { Outbox } from "./outbox";
import { deleteLocalData, openPersistence, type IfMeta, type Persistence, type Write } from "./persistence";
import { list, mut, settings, tag, task, taskTag } from "../../../test/sync-fixtures";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const bad = () => (() => {}) as unknown as string; // not structured-cloneable: makes a commit fail

function openRaw(factory: IDBFactory, version: number, upgrade?: (db: IDBDatabase) => void) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open("todopia", version);
    req.onupgradeneeded = () => upgrade?.(req.result);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

describe("persistence", () => {
  it("outbox order across restart", async () => {
    const factory = new IDBFactory();
    const p1 = await openPersistence(factory);
    expect(p1.durable).toBe(true);
    const ob = new Outbox();
    const ids = [uuidv7(), uuidv7(), uuidv7()];
    for (const id of ids) {
      const m = mut(id, Op.CREATE, `t-${id}`, { task: { title: id } });
      ob.enqueue(m);
      p1.queue({ type: "putOutbox", mutation: m });
    }
    await p1.flush();
    const loaded = await (await openPersistence(factory)).load();
    expect(loaded.outbox.map((m) => m.clientMutId)).toEqual(ids);
    const restored = new Outbox();
    restored.restore(loaded.outbox);
    expect(restored.all().map((m) => m.clientMutId)).toEqual(ids);
  });

  it("two tabs sharing one IndexedDB do not overwrite or delete each other's outbox entries", async () => {
    const factory = new IDBFactory();
    const tabA = await openPersistence(factory);
    const tabB = await openPersistence(factory);
    const a1 = mut(uuidv7(), Op.CREATE, "ta1", { task: {} });
    const b1 = mut(uuidv7(), Op.CREATE, "tb1", { task: {} });
    const a2 = mut(uuidv7(), Op.CREATE, "ta2", { task: {} });
    const b2 = mut(uuidv7(), Op.CREATE, "tb2", { task: {} });
    for (const [tab, m] of [[tabA, a1], [tabB, b1], [tabA, a2], [tabB, b2]] as const) {
      tab.queue({ type: "putOutbox", mutation: m });
      await tab.flush();
    }
    // tab A gets its first mutation acked; tab B's entries must survive
    tabA.queue({ type: "delOutbox", clientMutId: a1.clientMutId });
    await tabA.flush();
    const loaded = await (await openPersistence(factory)).load();
    expect(loaded.outbox.map((m) => m.clientMutId)).toEqual(
      [b1, a2, b2].map((m) => m.clientMutId),
    );
  });

  it("round-trips entities and meta, and deletes", async () => {
    const factory = new IDBFactory();
    const p1 = await openPersistence(factory);
    p1.queue({ type: "putEntity", kind: "task", row: task("t1", { title: "hello" }) });
    p1.queue({ type: "putEntity", kind: "list", row: list("l1") });
    p1.queue({ type: "putEntity", kind: "task", row: task("t2") });
    p1.queue({ type: "delEntity", kind: "task", id: "t2" });
    p1.queue({ type: "putMeta", key: "client_id", value: "abc" });
    p1.queue({ type: "putMeta", key: "cursor:w", value: 42n });
    await p1.flush();
    const loaded = await (await openPersistence(factory)).load();
    const ids = loaded.entities.map((e) => `${e.kind}:${e.row.id}`).sort();
    expect(ids).toEqual(["list:l1", "task:t1"]);
    const t = loaded.entities.find((e) => e.kind === "task")!.row;
    expect("title" in t && t.title).toBe("hello");
    expect(loaded.meta.get("client_id")).toBe("abc");
    expect(loaded.meta.get("cursor:w")).toBe(42n);
  });

  it("round-trips tags and links under the kind names tag and task_tag", async () => {
    const factory = new IDBFactory();
    const p1 = await openPersistence(factory);
    p1.queue({ type: "putEntity", kind: "tag", row: tag("g1", { name: "work", color: "red" }) });
    p1.queue({ type: "putEntity", kind: "task_tag", row: taskTag("t1", "g1") });
    p1.queue({ type: "putEntity", kind: "task_tag", row: taskTag("t2", "g1") });
    p1.queue({ type: "delEntity", kind: "task_tag", id: "t2:g1" });
    await p1.flush();
    const loaded = await (await openPersistence(factory)).load();
    expect(loaded.entities.map((e) => `${e.kind}:${e.row.id}`).sort()).toEqual(["tag:g1", "task_tag:t1:g1"]);
    expect(loaded.entities.find((e) => e.kind === "tag")!.row).toEqual(tag("g1", { name: "work", color: "red" }));
    expect(loaded.entities.find((e) => e.kind === "task_tag")!.row).toEqual(taskTag("t1", "g1"));
  });

  it("round-trips a settings row under the kind name user_settings", async () => {
    const factory = new IDBFactory();
    const p1 = await openPersistence(factory);
    p1.queue({ type: "putEntity", kind: "user_settings", row: settings("s1", "u1", { weekStart: 7, defaultDurationMin: 45 }) });
    await p1.flush();
    const loaded = await (await openPersistence(factory)).load();
    expect(loaded.entities.map((e) => `${e.kind}:${e.row.id}`)).toEqual(["user_settings:s1"]);
    expect(loaded.entities[0]!.row).toEqual(settings("s1", "u1", { weekStart: 7, defaultDurationMin: 45 }));
  });

  it("coalesces writes to the same key: the last one wins", async () => {
    const p = await openPersistence(new IDBFactory());
    p.queue({ type: "putEntity", kind: "task", row: task("t1", { title: "one" }) });
    p.queue({ type: "putEntity", kind: "task", row: task("t1", { title: "two" }) });
    await p.flush();
    const loaded = await p.load();
    expect(loaded.entities).toHaveLength(1);
    expect((loaded.entities[0]!.row as { title: string }).title).toBe("two");
  });

  it("flushes on its own without an explicit flush", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    p.queue({ type: "putMeta", key: "client_id", value: "x" });
    await new Promise((r) => setTimeout(r, 400));
    const loaded = await (await openPersistence(factory)).load();
    expect(loaded.meta.get("client_id")).toBe("x");
  });

  it("close() flushes, releases the connection (a later upgrade is not blocked) and ignores later writes", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    p.queue({ type: "putMeta", key: "a", value: "1" });
    await p.close();
    p.queue({ type: "putMeta", key: "late", value: "2" });
    await p.flush();
    const other = await openRaw(factory, 3); // would hang on `blocked` if our connection were open
    other.close();
    const disk = await openRaw(factory, 3);
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const r = disk.transaction("meta").objectStore("meta").getAllKeys();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    disk.close();
    expect(keys).toEqual(["a"]);
  });

  it("load(workspaceId) returns only that workspace's outbox entries", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    const a = mut(uuidv7(), Op.CREATE, "ta", { task: {} });
    const b = mut(uuidv7(), Op.CREATE, "tb", { task: {} });
    p.queue({ type: "putOutbox", mutation: a, workspaceId: "wa" });
    p.queue({ type: "putOutbox", mutation: b, workspaceId: "wb" });
    await p.flush();
    const q = await openPersistence(factory);
    expect((await q.load("wa")).outbox.map((m) => m.id)).toEqual(["ta"]);
    expect((await q.load("wb")).outbox.map((m) => m.id)).toEqual(["tb"]);
    expect((await q.load()).outbox).toHaveLength(2);
  });

  describe("two tabs over one IndexedDB", () => {
    const monotonic = (value: bigint): Write => ({ type: "putMeta", key: "cursor:w", value, monotonic: true });

    it("a lagging tab's older row and cursor never overwrite newer ones (A{X@100,c100} B{X@95,c95} A{Y@101,c101})", async () => {
      const factory = new IDBFactory();
      const A = await openPersistence(factory);
      const B = await openPersistence(factory);
      A.queue({ type: "putEntity", kind: "task", row: task("X", { title: "X@100" }), rev: 100n });
      A.queue(monotonic(100n));
      await A.flush();
      B.queue({ type: "putEntity", kind: "task", row: task("X", { title: "X@95" }), rev: 95n });
      B.queue(monotonic(95n));
      await B.flush();
      A.queue({ type: "putEntity", kind: "task", row: task("Y", { title: "Y@101" }), rev: 101n });
      A.queue(monotonic(101n));
      await A.flush();
      const loaded = await (await openPersistence(factory)).load();
      const titles = Object.fromEntries(loaded.entities.map((e) => [e.row.id, (e.row as { title: string }).title]));
      expect(titles).toEqual({ X: "X@100", Y: "Y@101" });
      expect(loaded.meta.get("cursor:w")).toBe(101n);
    });

    it("an older delete does not remove a newer row, and an older row does not resurrect a newer purge", async () => {
      const factory = new IDBFactory();
      const A = await openPersistence(factory);
      const B = await openPersistence(factory);
      A.queue({ type: "putEntity", kind: "task", row: task("N", { title: "N@120" }), rev: 120n });
      A.queue({ type: "delEntity", kind: "task", id: "P", rev: 100n });
      await A.flush();
      B.queue({ type: "delEntity", kind: "task", id: "N", rev: 98n }); // lagging bootstrap drops N
      B.queue({ type: "putEntity", kind: "task", row: task("P", { title: "P@90" }), rev: 90n });
      await B.flush();
      const loaded = await (await openPersistence(factory)).load();
      expect(loaded.entities.map((e) => e.row.id)).toEqual(["N"]);
    });

    it("equal revs and cursors still write (a snapshot at the same sync id replaces the row)", async () => {
      const factory = new IDBFactory();
      const p = await openPersistence(factory);
      p.queue({ type: "putEntity", kind: "task", row: task("X", { title: "first" }), rev: 5n });
      p.queue(monotonic(5n));
      await p.flush();
      p.queue({ type: "putEntity", kind: "task", row: task("X", { title: "second" }), rev: 5n });
      await p.flush();
      const loaded = await (await openPersistence(factory)).load();
      expect((loaded.entities[0]!.row as { title: string }).title).toBe("second");
    });
  });

  const keys = (l: Awaited<ReturnType<Persistence["load"]>>) => l.entities.map((e) => e.row.id).sort();

  describe("replaceWorkspace", () => {
        it("replaces rows, tombstones and the cursor of one workspace in one transaction, bypassing the guards", async () => {
      const factory = new IDBFactory();
      const p = await openPersistence(factory);
      p.queue({ type: "putEntity", kind: "task", row: task("gone", { workspaceId: "w" }), rev: 100n });
      p.queue({ type: "putEntity", kind: "task", row: task("keep", { workspaceId: "w", title: "v100" }), rev: 100n });
      p.queue({ type: "putEntity", kind: "task", row: task("other", { workspaceId: "w2" }), rev: 100n });
      p.queue({ type: "delEntity", kind: "task", id: "dead", rev: 90n, workspaceId: "w" });
      p.queue({ type: "putMeta", key: "cursor:w", value: 100n, monotonic: true });
      p.queue({ type: "putMeta", key: "cursor:w2", value: 100n, monotonic: true });
      await p.flush();
      await p.replaceWorkspace("w", [{ kind: "task", row: task("keep", { workspaceId: "w", title: "v50" }) }], 50n, "g1");
      const loaded = await (await openPersistence(factory)).load();
      expect(keys(loaded)).toEqual(["keep", "other"]);
      expect((loaded.entities.find((e) => e.row.id === "keep")!.row as { title: string }).title).toBe("v50");
      expect(loaded.meta.get("cursor:w")).toBe(50n);
      expect(loaded.meta.get("cursor:w2")).toBe(100n); // other workspaces untouched
      expect(loaded.meta.get("archiveGen:w")).toBe("g1");
    });

    it("rows removed by a replace are tombstoned at the snapshot rev: an older lagging write does not resurrect them (a newer one can: residual window)", async () => {
      const factory = new IDBFactory();
      const A = await openPersistence(factory);
      const B = await openPersistence(factory);
      A.queue({ type: "putEntity", kind: "task", row: task("gone", { workspaceId: "w" }), rev: 45n });
      await A.flush();
      await A.replaceWorkspace("w", [], 50n, "g1");
      B.queue({ type: "putEntity", kind: "task", row: task("gone", { workspaceId: "w" }), rev: 40n });
      await B.flush();
      expect(keys(await (await openPersistence(factory)).load())).toEqual([]);
      B.queue({ type: "putEntity", kind: "task", row: task("gone", { workspaceId: "w" }), rev: 100n });
      await B.flush();
      expect(keys(await (await openPersistence(factory)).load())).toEqual(["gone"]);
    });
  });

  describe("tombstones", () => {
    it("are dropped at load once the stored cursor is 1000 past them, and kept while it is not", async () => {
      const factory = new IDBFactory();
      const p = await openPersistence(factory);
      p.queue({ type: "delEntity", kind: "task", id: "old", rev: 10n, workspaceId: "w" });
      p.queue({ type: "delEntity", kind: "task", id: "new", rev: 2400n, workspaceId: "w" });
      p.queue({ type: "putMeta", key: "cursor:w", value: 2500n });
      await p.flush();
      const q = await openPersistence(factory);
      await q.load("w"); // prunes "old" (rev 10 <= cursor 2500 - 1000); "new" (2400) is within the margin
      await q.flush();
      q.queue({ type: "putEntity", kind: "task", row: task("old", { workspaceId: "w" }), rev: 5n });
      q.queue({ type: "putEntity", kind: "task", row: task("new", { workspaceId: "w" }), rev: 5n });
      await q.flush();
      const ids = (await (await openPersistence(factory)).load()).entities.map((e) => e.row.id);
      expect(ids).toEqual(["old"]); // "new" is still guarded by its tombstone
    });

    it("boundary: a tombstone at exactly cursor - 1000 is pruned, one at cursor - 999 is kept", async () => {
      for (const [rev, pruned] of [[1000n, true], [1001n, false]] as const) {
        const factory = new IDBFactory();
        const p = await openPersistence(factory);
        p.queue({ type: "delEntity", kind: "task", id: "t", rev, workspaceId: "w" });
        p.queue({ type: "putMeta", key: "cursor:w", value: 2000n });
        await p.flush();
        const q = await openPersistence(factory);
        await q.load("w");
        await q.flush();
        q.queue({ type: "putEntity", kind: "task", row: task("t", { workspaceId: "w" }), rev: 5n });
        await q.flush();
        const ids = (await (await openPersistence(factory)).load()).entities.map((e) => e.row.id);
        expect(ids, `rev ${rev}`).toEqual(pruned ? ["t"] : []);
      }
    });

    it("pruning never deletes a newer tombstone written meanwhile by another tab", async () => {
      // Frame timers are faked so the prune stays buffered until flush() (setImmediate stays real).
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const factory = new IDBFactory();
      const a = await openPersistence(factory);
      const b = await openPersistence(factory);
      a.queue({ type: "delEntity", kind: "task", id: "t", rev: 10n, workspaceId: "w" });
      a.queue({ type: "putMeta", key: "cursor:w", value: 5000n });
      await a.flush();
      await a.load("w"); // decides to prune the rev-10 tombstone; the delete is still buffered
      b.queue({ type: "delEntity", kind: "task", id: "t", rev: 4000n, workspaceId: "w" });
      await b.flush();
      await a.flush(); // the conditioned prune finds rev 4000 and leaves it alone
      a.queue({ type: "putEntity", kind: "task", row: task("t", { workspaceId: "w" }), rev: 3000n });
      await a.flush();
      const ids = (await (await openPersistence(factory)).load()).entities.map((e) => e.row.id);
      expect(ids).toEqual([]); // the rev-4000 tombstone still guards the row
    });
  });

  describe("durability loss", () => {
    it("first failed commit switches to memory: no later write reaches IndexedDB, nothing is lost", async () => {
      const factory = new IDBFactory();
      const lost = vi.fn();
      const p = await openPersistence(factory, { onDurabilityLost: lost });
      p.queue({ type: "putMeta", key: "before", value: "1" });
      await p.flush();

      p.queue({ type: "putMeta", key: "failing", value: bad() });
      p.queue({ type: "putMeta", key: "same-batch", value: "2" });
      await p.flush();
      expect(p.durable).toBe(false);
      expect(lost).toHaveBeenCalledTimes(1);

      p.queue({ type: "putMeta", key: "after", value: "3" });
      await p.flush();
      expect(lost).toHaveBeenCalledTimes(1);

      const mem = await p.load();
      expect([...mem.meta.keys()].sort()).toEqual(["after", "before", "failing", "same-batch"]);

      // IndexedDB holds only what was committed before the failure
      const disk = await (await openPersistence(factory)).load();
      expect([...disk.meta.keys()]).toEqual(["before"]);
    });

    it("a request that throws synchronously aborts the whole batch (a good write queued first is not committed)", async () => {
      const factory = new IDBFactory();
      const lost = vi.fn();
      const p = await openPersistence(factory, { onDurabilityLost: lost });
      p.queue({ type: "putMeta", key: "before", value: "1" });
      await p.flush();

      p.queue({ type: "putMeta", key: "good-first", value: "2" });
      p.queue({ type: "putMeta", key: {} as unknown as string, value: "3" }); // invalid key: put() throws
      await p.flush();
      expect(p.durable).toBe(false);
      expect(lost).toHaveBeenCalledTimes(1);

      const disk = await (await openPersistence(factory)).load();
      expect([...disk.meta.keys()]).toEqual(["before"]);
    });

    it("a versionchange from another tab degrades to memory, keeping the stored state", async () => {
      const factory = new IDBFactory();
      const lost = vi.fn();
      const p = await openPersistence(factory, { onDurabilityLost: lost });
      p.queue({ type: "putMeta", key: "before", value: "1" });
      await p.flush();

      const other = await openRaw(factory, 3); // our connection gets a versionchange and closes
      other.close();
      await vi.waitFor(() => expect(p.durable).toBe(false));
      expect(lost).toHaveBeenCalledTimes(1);

      p.queue({ type: "putMeta", key: "after", value: "2" });
      await p.flush();
      const mem = await p.load();
      expect([...mem.meta.keys()].sort()).toEqual(["after", "before"]);
    });

    it("queue() reports an encoding failure instead of dropping it silently", async () => {
      const lost = vi.fn();
      const p = await openPersistence(new IDBFactory(), { onDurabilityLost: lost });
      expect(() =>
        p.queue({ type: "putEntity", kind: "task", row: null as never }),
      ).not.toThrow();
      expect(lost).toHaveBeenCalledTimes(1);
      await p.flush();
    });

    it("load() skips rows of a kind this build does not know without reporting them", async () => {
      const factory = new IDBFactory();
      const p = await openPersistence(factory);
      p.queue({ type: "putEntity", kind: "tag", row: tag("g1") });
      await p.close();
      const raw = await openRaw(factory, 2);
      await new Promise<void>((resolve, reject) => {
        const tx = raw.transaction("entities", "readwrite");
        tx.objectStore("entities").put({ kind: "note", id: "n1", data: new Uint8Array([0x0a, 0x01, 0x61]), rev: 1n, ws: "w" });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      raw.close();
      const lost = vi.fn();
      const loaded = await (await openPersistence(factory, { onDurabilityLost: lost })).load();
      expect(loaded.entities.map((e) => `${e.kind}:${e.row.id}`)).toEqual(["tag:g1"]);
      expect(lost).not.toHaveBeenCalled();
    });

    it("load() reports corrupt records and still returns the rest", async () => {
      const factory = new IDBFactory();
      const p = await openPersistence(factory);
      const good = mut(uuidv7(), Op.CREATE, "t1", { task: {} });
      p.queue({ type: "putOutbox", mutation: good });
      await p.flush();
      const raw = await openRaw(factory, 2);
      await new Promise<void>((resolve, reject) => {
        const tx = raw.transaction("outbox", "readwrite");
        tx.objectStore("outbox").put({ id: "zzz", data: new Uint8Array([0x0a, 0x05, 0x61]) });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      raw.close();
      const lost = vi.fn();
      const loaded = await (await openPersistence(factory, { onDurabilityLost: lost })).load();
      expect(loaded.outbox.map((m) => m.clientMutId)).toEqual([good.clientMutId]);
      expect(lost).toHaveBeenCalledTimes(1);
    });
  });

  describe("fallback to memory", () => {
    async function expectMemory(p: Persistence) {
      expect(p.durable).toBe(false);
      expect(() => p.queue({ type: "putMeta", key: "k", value: "v" })).not.toThrow();
      await expect(p.flush()).resolves.toBeUndefined();
      expect((await p.load()).meta.get("k")).toBe("v");
    }

    it("when open throws synchronously", async () => {
      const lost = vi.fn();
      const factory = {
        open() {
          throw new Error("denied");
        },
      } as unknown as IDBFactory;
      await expectMemory(await openPersistence(factory, { onDurabilityLost: lost }));
      expect(lost).toHaveBeenCalledTimes(1);
    });

    it("when the open request dispatches an error event", async () => {
      const factory = {
        open() {
          const req = new EventTarget() as EventTarget & { error?: Error };
          req.error = new Error("boom");
          queueMicrotask(() => req.dispatchEvent(new Event("error")));
          return req;
        },
      } as unknown as IDBFactory;
      await expectMemory(await openPersistence(factory));
    });

    it("when the database is at a newer version", async () => {
      const factory = new IDBFactory();
      (await openRaw(factory, 3)).close();
      await expectMemory(await openPersistence(factory));
    });

    it("when the open never settles within 2 s, closing a connection that opens late", async () => {
      const real = await openRaw(new IDBFactory(), 1);
      const close = vi.spyOn(real, "close");
      const req = new EventTarget() as EventTarget & { result?: IDBDatabase };
      req.result = real;
      const factory = { open: () => req } as unknown as IDBFactory;
      vi.useFakeTimers();
      const pending = openPersistence(factory);
      await vi.advanceTimersByTimeAsync(2000);
      const p = await pending;
      vi.useRealTimers();
      await expectMemory(p);
      expect(close).not.toHaveBeenCalled();
      req.dispatchEvent(new Event("success"));
      expect(close).toHaveBeenCalledTimes(1);
    });

    it("when indexedDB is undefined", async () => {
      const saved = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
      Object.defineProperty(globalThis, "indexedDB", { value: undefined, configurable: true });
      try {
        await expectMemory(await openPersistence());
      } finally {
        if (saved) Object.defineProperty(globalThis, "indexedDB", saved);
        else delete (globalThis as { indexedDB?: unknown }).indexedDB;
      }
    });
  });
});

describe("flushOnHide (page hide, ADR 0010 amendment)", () => {
  const putOutbox = (id: string, ws = "w"): Write => ({
    type: "putOutbox",
    mutation: mut(id, Op.CREATE, `t-${id}`, { task: { title: id } }),
    workspaceId: ws,
  });
  const ids = (l: { outbox: { clientMutId: string }[] }) => l.outbox.map((m) => m.clientMutId);
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
  };

  /**
   * Records every transaction and can simulate the page going away right now (an immediate
   * reload): a transaction the page did not commit explicitly is aborted (its JS continuation
   * never runs, so the writes after its awaited reads are never issued), one committed explicitly
   * still completes, and no new transaction can be created. `revive()` lets a fresh connection
   * (the reloaded page) read what survived.
   */
  function pageLifecycle() {
    vi.restoreAllMocks(); // one lifecycle at a time
    const txs: { tx: IDBTransaction; stores: string[] }[] = [];
    const log: string[] = []; // "<creation index> <stores> complete|abort", in event order
    const real = IDBDatabase.prototype.transaction;
    let dead = false;
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (
      this: IDBDatabase,
      ...a: Parameters<IDBDatabase["transaction"]>
    ) {
      if (dead) throw new DOMException("the page is gone", "InvalidStateError");
      const tx = real.apply(this, a);
      const stores = [...tx.objectStoreNames];
      const name = `${txs.length} ${stores.join(",")}`;
      tx.addEventListener("complete", () => log.push(`${name} complete`));
      tx.addEventListener("abort", () => log.push(`${name} abort`));
      txs.push({ tx, stores });
      return tx;
    });
    return {
      txs,
      log,
      kill() {
        dead = true;
        for (const { tx } of txs) {
          try {
            tx.abort();
          } catch {
            // committed explicitly (or finished): it survives
          }
        }
      },
      revive() {
        dead = false;
      },
    };
  }
  /** Lets the chained commit start: its transaction exists and its guard reads are pending. */
  async function untilTransactions(txs: unknown[], n: number) {
    for (let i = 0; i < 50 && txs.length < n; i++) await Promise.resolve();
    expect(txs).toHaveLength(n);
  }

  it("issues the buffered outbox puts synchronously, in one outbox-only transaction committed explicitly, before any read", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    const page = pageLifecycle();
    const a = uuidv7();
    const b = uuidv7();
    p.queue(putOutbox(a));
    p.queue({ type: "putEntity", kind: "task", row: task("t1"), rev: 5n });
    p.queue(putOutbox(b));
    p.queue({ type: "putMeta", key: "cursor:w", value: 5n, monotonic: true });
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    const get = vi.spyOn(IDBObjectStore.prototype, "get");
    const commit = vi.spyOn(IDBTransaction.prototype, "commit");

    p.flushOnHide();
    // Synchronously, still inside the caller's event handler:
    expect(page.txs.map((t) => t.stores)).toEqual([["outbox"]]);
    expect(put.mock.calls.map((c) => (c[0] as { id: string }).id)).toEqual([a, b]);
    expect(get).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledTimes(1);

    // The guarded flush follows and writes everything (the outbox puts again: idempotent).
    await p.flush();
    const loaded = await (await openPersistence(factory)).load();
    expect(ids(loaded)).toEqual([a, b]);
    expect(loaded.entities.map((e) => e.row.id)).toEqual(["t1"]);
    expect(loaded.meta.get("cursor:w")).toBe(5n);
  });

  it("the page going away right after the event keeps the outbox; rows and the cursor are not written blindly", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    const page = pageLifecycle();
    const a = uuidv7();
    p.queue(putOutbox(a));
    p.queue({ type: "putEntity", kind: "task", row: task("t1"), rev: 5n });
    p.queue({ type: "putMeta", key: "cursor:w", value: 5n, monotonic: true });
    p.queue({ type: "putMeta", key: "kinds:w", value: "list,tag,task,task_tag" });
    p.flushOnHide();
    page.kill();
    await settle();
    page.revive();
    const loaded = await (await openPersistence(factory)).load();
    expect(ids(loaded)).toEqual([a]);
    expect(loaded.entities).toEqual([]);
    expect([...loaded.meta.keys()]).toEqual([]);
  });

  it("control: a plain flush() at the same moment loses the outbox (the defect the hide path fixes)", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    const page = pageLifecycle();
    p.queue(putOutbox(uuidv7()));
    void p.flush();
    await untilTransactions(page.txs, 1); // created, its guard reads still pending
    page.kill();
    await settle();
    page.revive();
    expect((await (await openPersistence(factory)).load()).outbox).toEqual([]);
  });

  it("a commit still waiting for its reads is aborted and starts over behind the hide transaction (Chromium loses a transaction queued behind one in that state)", async () => {
    for (const dies of [true, false]) {
      const factory = new IDBFactory();
      const lost = vi.fn();
      const p = await openPersistence(factory, { onDurabilityLost: lost });
      const page = pageLifecycle();
      const a = uuidv7();
      const b = uuidv7();
      p.queue(putOutbox(a));
      p.queue({ type: "putEntity", kind: "task", row: task("t1"), rev: 5n });
      void p.flush();
      await untilTransactions(page.txs, 1); // the guarded commit: its reads are pending
      p.queue(putOutbox(b));
      const abort = vi.spyOn(IDBTransaction.prototype, "abort");
      p.flushOnHide();
      // Synchronously, before the hide transaction exists: an unload right after the event would
      // otherwise find the hide transaction queued behind one still waiting for its reads.
      expect(abort.mock.contexts).toEqual([page.txs[0]!.tx]);
      const hideCreated = vi.mocked(IDBDatabase.prototype.transaction).mock.invocationCallOrder[1]!;
      expect(abort.mock.invocationCallOrder[0]!).toBeLessThan(hideCreated);
      abort.mockRestore();
      expect(page.txs[1]!.stores).toEqual(["outbox"]);
      if (dies) page.kill();
      await settle();
      const events = page.log.slice(0, 3); // (before the reloaded page's own transactions)
      page.revive();
      if (!dies) await p.flush();
      const loaded = await (await openPersistence(factory)).load();
      expect(ids(loaded)).toEqual([a, b]); // a: its put is in the hide transaction too
      // Dying, the guarded row is gone with its batch (server data: re-fetched, the cursor never
      // moved without it). Living, the retry writes it.
      expect(loaded.entities.map((e) => e.row.id)).toEqual(dies ? [] : ["t1"]);
      const all = "archive,entities,meta,outbox";
      // 0: the guarded commit, aborted by the hide path; 1: the hide transaction; 2: the retry.
      expect(events).toEqual(
        dies ? [`0 ${all} abort`, "1 outbox complete"] : [`0 ${all} abort`, "1 outbox complete", `2 ${all} complete`],
      );
      if (!dies) {
        expect(p.durable).toBe(true); // the abort was ours: not a failure
        expect(lost).not.toHaveBeenCalled();
      }
    }
  });

  it("several hides on a page that stays: each aborts the attempt then reading, every batch still lands in order, durable stays true", async () => {
    const factory = new IDBFactory();
    const lost = vi.fn();
    const p = await openPersistence(factory, { onDurabilityLost: lost });
    const page = pageLifecycle();
    const abort = vi.spyOn(IDBTransaction.prototype, "abort");
    const all = "archive,entities,meta,outbox";
    const [a, b, c, d] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];

    // Round 1: a hide while a guarded commit reads, then at once a second one (a reload fires
    // visibilitychange and pagehide back to back): nothing is reading then, nothing is aborted.
    p.queue(putOutbox(a));
    p.queue({ type: "putEntity", kind: "task", row: task("t1", { title: "one" }), rev: 5n });
    void p.flush();
    await untilTransactions(page.txs, 1); // 0: reading
    p.queue(putOutbox(b));
    p.flushOnHide(); // 1: hide (the calls during a hide are synchronous)
    expect(abort.mock.contexts).toEqual([page.txs[0]!.tx]);
    abort.mockClear();
    p.queue(putOutbox(c));
    p.queue({ type: "putEntity", kind: "task", row: task("t1", { title: "two" }), rev: 6n });
    p.flushOnHide(); // 2: hide
    expect(abort).not.toHaveBeenCalled();
    expect(page.txs.map((t) => t.stores)).toEqual([all.split(","), ["outbox"], ["outbox"]]);
    await settle();

    // Round 2: a later hide aborts the attempt reading at that moment.
    p.queue(putOutbox(d));
    p.queue({ type: "putEntity", kind: "task", row: task("t2"), rev: 7n });
    const before = page.txs.length;
    void p.flush();
    await untilTransactions(page.txs, before + 1); // reading
    abort.mockClear();
    p.flushOnHide();
    expect(abort.mock.contexts).toEqual([page.txs[before]!.tx]);
    await settle();
    await p.flush();

    // Each aborted attempt is retried behind the hide transaction created next to it, and the
    // guarded batches complete in their order.
    expect(page.log).toEqual([
      `0 ${all} abort`, // batch 1 (a, t1 "one"), aborted by hide 1
      "1 outbox complete", // hide 1: a, b
      "2 outbox complete", // hide 2: a, b, c
      `3 ${all} complete`, // batch 1 retried
      `4 ${all} complete`, // hide 1's flush: b
      `5 ${all} complete`, // hide 2's flush: c, t1 "two"
      `6 ${all} abort`, // round-2 batch (d, t2), aborted by hide 3
      "7 outbox complete", // hide 3: d
      `8 ${all} complete`, // round-2 batch retried
    ]);
    const loaded = await (await openPersistence(factory)).load();
    expect(ids(loaded)).toEqual([a, b, c, d]);
    expect(loaded.entities.map((e) => [e.row.id, (e.row as { title: string }).title])).toEqual([
      ["t1", "two"],
      ["t2", "t2"],
    ]);
    expect(p.durable).toBe(true);
    expect(lost).not.toHaveBeenCalled();
  });

  it("a guarded commit commits explicitly once its writes are issued (it does not need the page to finish)", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    const commit = vi.spyOn(IDBTransaction.prototype, "commit");
    p.queue({ type: "putEntity", kind: "task", row: task("t1"), rev: 5n });
    await p.flush();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("an entry whose newest write is a delete (acked while its put was still in a batch) is not put again", async () => {
    for (const dies of [true, false]) {
      const factory = new IDBFactory();
      const p = await openPersistence(factory);
      const page = pageLifecycle();
      const [a, b, c, d] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
      p.queue(putOutbox(a));
      p.queue(putOutbox(d));
      void p.flush(); // running
      await untilTransactions(page.txs, 1);
      p.queue(putOutbox(b));
      p.queue({ type: "delOutbox", clientMutId: d });
      void p.flush(); // waiting behind it
      p.queue({ type: "delOutbox", clientMutId: a });
      p.queue(putOutbox(c));
      const put = vi.spyOn(IDBObjectStore.prototype, "put");
      const del = vi.spyOn(IDBObjectStore.prototype, "delete");
      p.flushOnHide();
      expect(put.mock.calls.map((x) => (x[0] as { id: string }).id)).toEqual([b, c]);
      expect(del).not.toHaveBeenCalled(); // deletes stay on the guarded path
      put.mockRestore();
      del.mockRestore();
      if (dies) page.kill();
      await settle();
      page.revive();
      if (!dies) await p.flush();
      expect(ids(await (await openPersistence(factory)).load())).toEqual([b, c]);
    }
  });

  it("keeps the rev guard: a pending older row does not overwrite a newer tab's row", async () => {
    const factory = new IDBFactory();
    const tabA = await openPersistence(factory);
    const tabB = await openPersistence(factory);
    tabB.queue({ type: "putEntity", kind: "task", row: task("x", { title: "newer" }), rev: 10n });
    await tabB.flush();
    tabA.queue({ type: "putEntity", kind: "task", row: task("x", { title: "older" }), rev: 5n });
    tabA.queue(putOutbox(uuidv7()));
    tabA.flushOnHide();
    await tabA.flush();
    const loaded = await (await openPersistence(factory)).load();
    expect(loaded.entities.map((e) => (e.row as { title: string }).title)).toEqual(["newer"]);
    expect(loaded.outbox).toHaveLength(1);
  });

  it("writes nothing to IndexedDB once durability was lost (the session is memory-only)", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory, { onDurabilityLost: () => {} });
    p.queue({ type: "putMeta", key: "failing", value: bad() });
    await p.flush();
    expect(p.durable).toBe(false);
    const a = uuidv7();
    p.queue(putOutbox(a));
    p.flushOnHide();
    await p.flush();
    expect(ids(await p.load())).toEqual([a]);
    expect((await (await openPersistence(factory)).load()).outbox).toEqual([]);
  });

  it("never throws when the hide transaction cannot be created; the guarded flush still writes", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    const real = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (
      this: IDBDatabase,
      ...a: Parameters<IDBDatabase["transaction"]>
    ) {
      if (a[0] === "outbox") throw new DOMException("closing", "InvalidStateError");
      return real.apply(this, a);
    });
    const a = uuidv7();
    p.queue(putOutbox(a));
    expect(() => p.flushOnHide()).not.toThrow();
    await p.flush();
    vi.restoreAllMocks(); // (a fresh load reads the outbox in an outbox-only transaction too)
    expect(p.durable).toBe(true);
    expect(ids(await (await openPersistence(factory)).load())).toEqual([a]);
  });

  it("the in-memory fallback writes through its normal flush", async () => {
    const p = await openPersistence({
      open() {
        throw new Error("denied");
      },
    } as unknown as IDBFactory);
    const a = uuidv7();
    p.queue(putOutbox(a));
    p.flushOnHide();
    await p.flush();
    expect(ids(await p.load())).toEqual([a]);
  });
});

describe("deleteLocalData", () => {
  it("deletes the database, closing an open persistence connection instead of being blocked", async () => {
    const factory = new IDBFactory();
    const lost = vi.fn();
    const p = await openPersistence(factory, { onDurabilityLost: lost });
    p.queue({ type: "putMeta", key: "k", value: "v" });
    await p.flush();

    await deleteLocalData(factory);
    expect(p.durable).toBe(false); // the connection closed itself on versionchange
    expect(lost).toHaveBeenCalledTimes(1);

    const fresh = await openPersistence(factory);
    expect(fresh.durable).toBe(true);
    const loaded = await fresh.load();
    expect(loaded.meta.size).toBe(0);
    expect(loaded.entities).toEqual([]);
    expect(loaded.outbox).toEqual([]);
  });

  it("resolves for a database that does not exist", async () => {
    await expect(deleteLocalData(new IDBFactory())).resolves.toBeUndefined();
  });

  it("resolves without IndexedDB", async () => {
    const saved = globalThis.indexedDB;
    // @ts-expect-error simulate a browser without IndexedDB
    delete globalThis.indexedDB;
    try {
      await expect(deleteLocalData()).resolves.toBeUndefined();
    } finally {
      globalThis.indexedDB = saved;
    }
  });

  it("when a foreign connection ignores versionchange it stays pending (no reject) and resolves once that connection closes", async () => {
    const factory = new IDBFactory();
    const foreign = await openRaw(factory, 1, (db) => db.createObjectStore("entities"));
    let settled: "no" | "resolved" | "rejected" = "no";
    const done = deleteLocalData(factory).then(
      () => void (settled = "resolved"),
      () => void (settled = "rejected"),
    );
    await new Promise((r) => setTimeout(r, 50)); // `blocked` has fired by now
    expect(settled).toBe("no");
    foreign.close();
    await done;
    expect(settled).toBe("resolved");
    const names = (await factory.databases()).map((d) => d.name);
    expect(names).not.toContain("todopia");
  });
});

describe("archive store (ADR 0014)", () => {
  const denied = { open() { throw new Error("denied"); } } as unknown as IDBFactory;
  const impls: [string, () => Promise<Persistence>][] = [
    ["indexedDB", () => openPersistence(new IDBFactory())],
    ["memory", () => openPersistence(denied, { onDurabilityLost: () => {} })],
  ];
  const archTask = (id: string, rev: bigint, over: Parameters<typeof task>[1] = {}, ifMeta?: IfMeta): Write => ({
    type: "putArchive",
    kind: "task",
    row: task(id, over),
    rev,
    ifMeta,
  });
  const archLink = (taskId: string, tagId: string, rev: bigint, over: Parameters<typeof taskTag>[2] = {}): Write => ({
    type: "putArchive",
    kind: "task_tag",
    row: taskTag(taskId, tagId, over),
    rev,
  });
  /** Every archive record of `ws` as `kind:id@rev`, in key order. */
  const archived = async (p: Persistence, ws = "w") =>
    (await p.readArchive(ws, undefined, 10_000)).rows.map((r) => `${r.kind}:${r.row.id}@${r.rev}`);
  const live = async (p: Persistence) => (await p.load()).entities.map((e) => `${e.kind}:${e.row.id}`).sort();

  describe.each(impls)("%s", (_name, open) => {
    it("putArchive is written when nothing competes, and reads back the row and its rev", async () => {
      const p = await open();
      p.queue(archTask("t1", 7n, { title: "old", completedAt: timestampFromMs(100_000) }));
      await p.flush();
      const { rows, next } = await p.readArchive("w", undefined, 10);
      expect(next).toBeUndefined();
      expect(rows).toEqual([{ kind: "task", row: task("t1", { title: "old", completedAt: timestampFromMs(100_000) }), rev: 7n }]);
      expect(await live(p)).toEqual([]); // never part of the entities
    });

    it("reads flush queued writes first", async () => {
      const p = await open();
      p.queue(archTask("t1", 7n));
      expect(await archived(p)).toEqual(["task:t1@7"]);
    });

    it("putArchive is skipped under a live entity row, whatever the revs", async () => {
      const p = await open();
      p.queue({ type: "putEntity", kind: "task", row: task("t1"), rev: 5n });
      p.queue({ type: "putEntity", kind: "task_tag", row: taskTag("t1", "g1"), rev: 5n });
      await p.flush();
      p.queue(archTask("t1", 9n));
      p.queue(archLink("t1", "g1", 9n));
      await p.flush();
      expect(await archived(p)).toEqual([]);
      expect(await live(p)).toEqual(["task:t1", "task_tag:t1:g1"]);
    });

    it("putArchive is skipped under a newer tombstone and written over an older or equal one", async () => {
      const p = await open();
      p.queue({ type: "delEntity", kind: "task", id: "newer", rev: 10n, workspaceId: "w" });
      p.queue({ type: "delEntity", kind: "task", id: "older", rev: 8n, workspaceId: "w" });
      p.queue({ type: "delEntity", kind: "task", id: "equal", rev: 9n, workspaceId: "w" });
      await p.flush();
      p.queue(archTask("newer", 9n));
      p.queue(archTask("older", 9n));
      p.queue(archTask("equal", 9n)); // a replace tombstones at the snapshot rev; a page at that rev still counts
      await p.flush();
      expect(await archived(p)).toEqual(["task:equal@9", "task:older@9"]);
    });

    it("putArchive never lowers an archive rev (an equal one rewrites)", async () => {
      const p = await open();
      p.queue(archTask("t1", 10n, { title: "v10" }));
      await p.flush();
      p.queue(archTask("t1", 9n, { title: "v9" }));
      await p.flush();
      expect((await p.readArchive("w", undefined, 10)).rows.map((r) => (r.row as { title: string }).title)).toEqual(["v10"]);
      p.queue(archTask("t1", 10n, { title: "v10b" }));
      await p.flush();
      p.queue(archTask("t1", 11n, { title: "v11" }));
      expect(await archived(p)).toEqual(["task:t1@11"]);
    });

    it("a guarded putEntity or delEntity of a task or link drops its archive row (also a tombstoning delete)", async () => {
      const p = await open();
      p.queue(archTask("put", 5n));
      p.queue(archTask("purge", 5n));
      p.queue(archTask("del", 5n));
      p.queue(archLink("put", "g1", 5n));
      p.queue(archLink("purge", "g1", 5n));
      p.queue(archTask("kept", 5n));
      await p.flush();
      p.queue({ type: "putEntity", kind: "task", row: task("put"), rev: 6n });
      p.queue({ type: "putEntity", kind: "task_tag", row: taskTag("put", "g1"), rev: 6n });
      p.queue({ type: "delEntity", kind: "task", id: "purge", rev: 6n, workspaceId: "w" });
      p.queue({ type: "delEntity", kind: "task_tag", id: "purge:g1", rev: 6n, workspaceId: "w" });
      p.queue({ type: "delEntity", kind: "task", id: "del", workspaceId: "w" });
      await p.flush();
      expect(await archived(p)).toEqual(["task:kept@5"]);
      expect(await live(p)).toEqual(["task:put", "task_tag:put:g1"]);
      // the purge left a tombstone: the archive row does not come back from an older page
      p.queue(archTask("purge", 5n));
      expect(await archived(p)).toEqual(["task:kept@5"]);
    });

    it("an entity write skipped by its rev guard leaves the archive row alone", async () => {
      const p = await open();
      p.queue({ type: "delEntity", kind: "task", id: "t1", rev: 100n, workspaceId: "w" }); // e.g. a replace's tombstone
      await p.flush();
      p.queue(archTask("t1", 120n));
      await p.flush();
      p.queue({ type: "putEntity", kind: "task", row: task("t1"), rev: 90n }); // a lagging tab
      await p.flush();
      expect(await archived(p)).toEqual(["task:t1@120"]);
      expect(await live(p)).toEqual([]);
    });

    it("an entity write and a putArchive of the same row in one batch stay disjoint, in either order", async () => {
      const p = await open();
      p.queue(archTask("a", 5n));
      p.queue({ type: "putEntity", kind: "task", row: task("a"), rev: 6n });
      p.queue({ type: "putEntity", kind: "task", row: task("b"), rev: 6n });
      p.queue(archTask("b", 5n));
      p.queue({ type: "delEntity", kind: "task", id: "c", rev: 6n, workspaceId: "w" });
      p.queue(archTask("c", 5n));
      p.queue({ type: "delEntity", kind: "task", id: "d", rev: 4n, workspaceId: "w" });
      p.queue(archTask("d", 5n));
      await p.flush();
      expect(await archived(p)).toEqual(["task:d@5"]);
      expect(await live(p)).toEqual(["task:a", "task:b"]);
    });

    it("a list putEntity touches no archive row", async () => {
      const p = await open();
      p.queue(archTask("x", 5n));
      await p.flush();
      p.queue({ type: "putEntity", kind: "list", row: list("x"), rev: 6n });
      p.queue({ type: "delEntity", kind: "tag", id: "x", rev: 6n, workspaceId: "w" });
      await p.flush();
      expect(await archived(p)).toEqual(["task:x@5"]);
    });

    it("replaceWorkspace clears this workspace's archive and archive:<ws>, and keeps another workspace's", async () => {
      const p = await open();
      p.queue(archTask("t1", 5n));
      p.queue(archLink("t1", "g1", 5n));
      p.queue(archTask("u1", 5n, { workspaceId: "w2" }));
      p.queue({ type: "putMeta", key: "archive:w", value: "cursor-w" });
      p.queue({ type: "putMeta", key: "archive:w2", value: "complete" });
      await p.flush();
      await p.replaceWorkspace("w", [{ kind: "task", row: task("s1") }], 50n, "g1");
      expect(await archived(p)).toEqual([]);
      expect(await archived(p, "w2")).toEqual(["task:u1@5"]);
      const meta = (await p.load()).meta;
      expect(meta.has("archive:w")).toBe(false);
      expect(meta.get("archive:w2")).toBe("complete");
      expect(meta.get("cursor:w")).toBe(50n);
      // afterwards the archive fills again
      p.queue(archTask("t1", 60n));
      expect(await archived(p)).toEqual(["task:t1@60"]);
    });

    it("a write with ifMeta lands while the stored generation matches (absent = \"\"), and not after a replace", async () => {
      const p = await open();
      const at = (value: string) => ({ key: "archiveGen:w", value });
      p.queue(archTask("t1", 5n, {}, at("")));
      p.queue({ type: "putMeta", key: "archive:w", value: "c1", ifMeta: at("") });
      await p.flush();
      expect(await archived(p)).toEqual(["task:t1@5"]);
      expect((await p.load()).meta.get("archive:w")).toBe("c1");

      await p.replaceWorkspace("w", [], 50n, "g1");
      expect((await p.load()).meta.get("archiveGen:w")).toBe("g1");
      // A pass that started before the replace (generation "") writes nothing more...
      p.queue(archTask("t2", 6n, {}, at("")));
      p.queue({ type: "putMeta", key: "archive:w", value: "complete", ifMeta: at("") });
      await p.flush();
      expect(await archived(p)).toEqual([]);
      expect((await p.load()).meta.has("archive:w")).toBe(false);
      // ...a pass of the new generation does, in the same batch as its cursor.
      p.queue(archTask("t3", 60n, {}, at("g1")));
      p.queue({ type: "putMeta", key: "archive:w", value: "c2", ifMeta: at("g1") });
      await p.flush();
      expect(await archived(p)).toEqual(["task:t3@60"]);
      expect((await p.load()).meta.get("archive:w")).toBe("c2");
    });

    it("readArchive returns one workspace's tasks then links in key order, limit per call, next continues", async () => {
      const p = await open();
      for (const id of ["t3", "t1", "t2"]) p.queue(archTask(id, 5n));
      p.queue(archLink("t1", "g2", 5n));
      p.queue(archLink("t1", "g1", 5n));
      p.queue(archTask("other", 5n, { workspaceId: "w2" }));
      p.queue(archLink("other", "g1", 5n, { workspaceId: "w2" }));
      const seen: string[] = [];
      const pages: number[] = [];
      let after: Awaited<ReturnType<Persistence["readArchive"]>>["next"];
      for (let i = 0; i < 10; i++) {
        const page = await p.readArchive("w", after, 2);
        pages.push(page.rows.length);
        seen.push(...page.rows.map((r) => `${r.kind}:${r.row.id}`));
        after = page.next;
        if (!after) break;
      }
      expect(seen).toEqual(["task:t1", "task:t2", "task:t3", "task_tag:t1:g1", "task_tag:t1:g2"]);
      expect(pages).toEqual([2, 2, 1]);
      // a page that ends exactly at the last record has no next
      const exact = await p.readArchive("w", { kind: "task", id: "t3" }, 2);
      expect(exact.rows.map((r) => r.row.id)).toEqual(["t1:g1", "t1:g2"]);
      expect(exact.next).toBeUndefined();
      expect(await p.readArchive("nobody", undefined, 2)).toEqual({ rows: [] });
    });

    it("archiveGet returns the stored keys in the order asked and skips missing ones", async () => {
      const p = await open();
      p.queue(archTask("t1", 5n));
      p.queue(archTask("t2", 6n));
      p.queue(archLink("t1", "g1", 5n));
      p.queue(archTask("x", 5n, { workspaceId: "w2" }));
      const rows = await p.archiveGet("w", [
        { kind: "task_tag", id: "t1:g1" },
        { kind: "task", id: "missing" },
        { kind: "task", id: "t2" },
        { kind: "task_tag", id: "t2" }, // a task id under the link kind
        { kind: "task", id: "x" }, // another workspace's
      ]);
      expect(rows.map((r) => `${r.kind}:${r.row.id}@${r.rev}`)).toEqual(["task_tag:t1:g1@5", "task:t2@6"]);
      expect(await p.archiveGet("w", [])).toEqual([]);
    });

    it("archiveByOwner returns a task's direct subtasks and its links (not grandchildren)", async () => {
      const p = await open();
      p.queue(archTask("root", 5n));
      p.queue(archTask("c2", 5n, { parentTaskId: "root" }));
      p.queue(archTask("c1", 5n, { parentTaskId: "root" }));
      p.queue(archTask("gc", 5n, { parentTaskId: "c1" }));
      p.queue(archLink("root", "g1", 5n));
      p.queue(archLink("c1", "g1", 5n));
      p.queue(archTask("o", 5n, { workspaceId: "w2", parentTaskId: "root" }));
      const ids = async (owners: string[]) =>
        (await p.archiveByOwner("w", owners)).map((r) => `${r.kind}:${r.row.id}`);
      expect(await ids(["root"])).toEqual(["task:c1", "task:c2", "task_tag:root:g1"]);
      expect(await ids(["c1", "root", "c1"])).toEqual(["task:gc", "task_tag:c1:g1", "task:c1", "task:c2", "task_tag:root:g1"]);
      expect(await ids([""])).toEqual(["task:root"]); // the top level
      expect(await ids(["nobody"])).toEqual([]);
    });
  });

  it("a v1 database opens as v2 with its entities, outbox and meta intact and an empty archive", async () => {
    const factory = new IDBFactory();
    const m = mut(uuidv7(), Op.CREATE, "t2", { task: {} });
    const v1 = await openRaw(factory, 1, (db) => {
      db.createObjectStore("entities", { keyPath: ["kind", "id"] });
      db.createObjectStore("outbox", { keyPath: "id" });
      db.createObjectStore("meta");
    });
    await new Promise<void>((resolve, reject) => {
      const tx = v1.transaction(["entities", "outbox", "meta"], "readwrite");
      tx.objectStore("entities").put({ kind: "task", id: "t1", data: toBinary(TaskSchema, task("t1", { title: "v1" })), rev: 3n, ws: "w" });
      tx.objectStore("entities").put({ kind: "task", id: "gone", data: null, rev: 4n, ws: "w" });
      tx.objectStore("outbox").put({ id: m.clientMutId, ws: "w", data: toBinary(MutationSchema, m) });
      tx.objectStore("meta").put(4n, "cursor:w");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    v1.close();
    const lost = vi.fn();
    const p = await openPersistence(factory, { onDurabilityLost: lost });
    expect(p.durable).toBe(true);
    const loaded = await p.load("w");
    expect(loaded.entities).toEqual([{ kind: "task", row: task("t1", { title: "v1" }) }]);
    expect(loaded.outbox.map((x) => x.clientMutId)).toEqual([m.clientMutId]);
    expect(loaded.meta.get("cursor:w")).toBe(4n);
    expect(await archived(p)).toEqual([]);
    // the v1 tombstone still guards: an older page does not archive the row
    p.queue(archTask("gone", 3n));
    p.queue(archTask("old", 3n));
    expect(await archived(p)).toEqual(["task:old@3"]);
    expect(lost).not.toHaveBeenCalled();
  });

  it("load() (the warm start) never reads the archive store, on IndexedDB or in memory", async () => {
    const archiveReads = () => {
      const calls: string[] = [];
      for (const m of ["get", "getAll", "getAllKeys", "openCursor", "openKeyCursor", "count"] as const) {
        const real = IDBObjectStore.prototype[m] as (...a: unknown[]) => unknown;
        vi.spyOn(IDBObjectStore.prototype, m).mockImplementation(function (this: IDBObjectStore, ...a: unknown[]) {
          if (this.name === "archive") calls.push(m);
          return real.apply(this, a);
        } as never);
      }
      return calls;
    };
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    p.queue(archTask("t1", 5n));
    p.queue({ type: "putEntity", kind: "task", row: task("t2"), rev: 5n });
    await p.flush();
    const calls = archiveReads();
    const loaded = await (await openPersistence(factory)).load("w");
    expect(loaded.entities.map((e) => e.row.id)).toEqual(["t2"]);
    expect(calls).toEqual([]);
    vi.restoreAllMocks();

    // Memory (the fallback and a degraded session): `load` copies no archive record.
    const mem = await openPersistence(denied, { onDurabilityLost: () => {} });
    mem.queue(archTask("t1", 5n));
    await mem.flush();
    const values = vi.spyOn(Map.prototype, "values");
    await mem.load("w");
    const archiveMaps = values.mock.contexts.filter((m) =>
      [...(m as Map<string, unknown>).values()].some((v) => (v as { owner?: unknown }).owner !== undefined),
    );
    values.mockRestore();
    expect(archiveMaps).toEqual([]);
    expect(await archived(mem)).toEqual(["task:t1@5"]);
  });

  it("two tabs: a page applied by a lagging tab never archives a row the other tab stored", async () => {
    const factory = new IDBFactory();
    const A = await openPersistence(factory);
    const B = await openPersistence(factory);
    A.queue({ type: "putEntity", kind: "task", row: task("t1"), rev: 100n });
    await A.flush();
    B.queue(archTask("t1", 90n));
    B.queue(archTask("t2", 90n));
    await B.flush();
    A.queue({ type: "putEntity", kind: "task", row: task("t2"), rev: 101n }); // a delta after B's page
    await A.flush();
    const fresh = await openPersistence(factory);
    expect(await archived(fresh)).toEqual([]);
    expect(await live(fresh)).toEqual(["task:t1", "task:t2"]);
  });

  it("two tabs: a pass of the old generation finishing after the other tab's replace leaves no cursor and no rows", async () => {
    const factory = new IDBFactory();
    const A = await openPersistence(factory);
    const B = await openPersistence(factory);
    const gen = (value: string) => ({ key: "archiveGen:w", value });
    A.queue({ type: "putMeta", key: "archiveGen:w", value: "g0" });
    await A.flush();
    B.queue(archTask("t1", 5n, {}, gen("g0")));
    await B.flush();
    await A.replaceWorkspace("w", [], 50n, "g1"); // A re-bootstraps: archive and its meta are gone
    // B's pass (g0) finishes: its last page and "complete" must not survive the replace.
    B.queue(archTask("t2", 6n, {}, gen("g0")));
    B.queue({ type: "putMeta", key: "archive:w", value: "complete", ifMeta: gen("g0") });
    await B.flush();
    const fresh = await openPersistence(factory);
    expect(await archived(fresh)).toEqual([]);
    expect((await fresh.load()).meta.has("archive:w")).toBe(false);
  });

  it("an undecodable archive record is reported and skipped", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    p.queue(archTask("t1", 5n));
    await p.close();
    const raw = await openRaw(factory, 2);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction("archive", "readwrite");
      tx.objectStore("archive").put({ ws: "w", kind: "task", id: "t0", owner: "", rev: 5n, data: new Uint8Array([0x0a, 0x05, 0x61]) });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    raw.close();
    const lost = vi.fn();
    const q = await openPersistence(factory, { onDurabilityLost: lost });
    const page = await q.readArchive("w", undefined, 1);
    expect(page.rows).toEqual([]); // t0 was the page's only record
    expect(page.next).toEqual({ kind: "task", id: "t0" });
    expect(await archived(q)).toEqual(["task:t1@5"]);
    expect(await q.archiveGet("w", [{ kind: "task", id: "t0" }])).toEqual([]);
    expect(lost).toHaveBeenCalledTimes(3);
    expect(q.durable).toBe(true);
  });

  it("a degrade to memory keeps the archive rows readable and guarded", async () => {
    const factory = new IDBFactory();
    const lost = vi.fn();
    const p = await openPersistence(factory, { onDurabilityLost: lost });
    p.queue(archTask("t1", 5n));
    p.queue(archLink("t1", "g1", 5n));
    p.queue({ type: "delEntity", kind: "task", id: "dead", rev: 10n, workspaceId: "w" });
    await p.flush();
    (await openRaw(factory, 3)).close(); // our connection gets a versionchange and closes
    await vi.waitFor(() => expect(p.durable).toBe(false));
    expect(await archived(p)).toEqual(["task:t1@5", "task_tag:t1:g1@5"]);
    expect((await p.archiveByOwner("w", ["t1"])).map((r) => r.row.id)).toEqual(["t1:g1"]);
    p.queue(archTask("dead", 9n)); // the seeded tombstone still guards
    p.queue({ type: "putEntity", kind: "task", row: task("t1"), rev: 6n });
    expect(await archived(p)).toEqual(["task_tag:t1:g1@5"]);
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it("archive reads after close() resolve empty without touching the connection", async () => {
    const lost = vi.fn();
    const p = await openPersistence(new IDBFactory(), { onDurabilityLost: lost });
    p.queue(archTask("t1", 5n));
    await p.close();
    expect(await p.readArchive("w", undefined, 10)).toEqual({ rows: [] });
    expect(await p.archiveGet("w", [{ kind: "task", id: "t1" }])).toEqual([]);
    expect(await p.archiveByOwner("w", [""])).toEqual([]);
    expect(lost).not.toHaveBeenCalled();
  });

  it("queue() reports a putArchive whose row is not of its kind", async () => {
    const lost = vi.fn();
    const p = await openPersistence(new IDBFactory(), { onDurabilityLost: lost });
    p.queue({ type: "putArchive", kind: "task_tag", row: task("t1"), rev: 5n });
    expect(lost).toHaveBeenCalledTimes(1);
    expect(await archived(p)).toEqual([]);
  });
});
