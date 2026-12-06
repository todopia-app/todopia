import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { BLOBS_DB, deleteBlobsDatabase, openBlobs } from "./db";
import { BLOBS_DB as SHELL_NAME } from "./name";

// The device store `todopia-blobs` (M5d A17) over fake-indexeddb.

const blob = (s: string, type = "image/png") => new Blob([s], { type });

describe("openBlobs", () => {
  it("put / get / drop by rendition; a Blob keeps its bytes and type", async () => {
    const db = await openBlobs(new IDBFactory());
    await db.put("a", "o", blob("original"));
    await db.put("a", "p", blob("preview", "image/webp"));
    const o = await db.get("a", "o");
    expect(await o?.text()).toBe("original");
    expect(o?.type).toBe("image/png");
    expect((await db.get("a", "p"))?.type).toBe("image/webp");
    expect(await db.get("a", "x" as "o")).toBeUndefined();
    expect(await db.get("b", "o")).toBeUndefined();
    await db.drop("a", "o");
    expect(await db.get("a", "o")).toBeUndefined();
    expect(await db.get("a", "p")).toBeDefined();
    db.close();
  });

  it("drop without a rendition removes both renditions and the local record; forget only the record", async () => {
    const db = await openBlobs(new IDBFactory());
    await db.put("a", "o", blob("o"));
    await db.put("a", "p", blob("p"));
    await db.setLocal({ id: "a", state: "uploading", progress: 0.5 });
    await db.put("b", "p", blob("p"));
    await db.setLocal({ id: "b", state: "preparing" });
    await db.forget("b");
    expect(await db.local("b")).toBeUndefined();
    expect(await db.get("b", "p")).toBeDefined();
    await db.drop("a");
    expect(await db.get("a", "o")).toBeUndefined();
    expect(await db.get("a", "p")).toBeUndefined();
    expect(await db.local("a")).toBeUndefined();
    expect(await db.ids()).toEqual(["b"]);
    db.close();
  });

  it("local records are listed; ids() names every attachment with bytes or a record, once", async () => {
    const db = await openBlobs(new IDBFactory());
    await db.setLocal({ id: "c", state: "failed", reason: "quota" });
    await db.setLocal({ id: "a", state: "preparing" });
    await db.setLocal({ id: "a", state: "uploading", progress: 0.25 }); // replaces
    await db.put("a", "o", blob("o"));
    await db.put("b", "p", blob("p"));
    await db.put("b", "o", blob("o"));
    expect(await db.locals()).toEqual([
      { id: "a", state: "uploading", progress: 0.25 },
      { id: "c", state: "failed", reason: "quota" },
    ]);
    expect(await db.local("c")).toEqual({ id: "c", state: "failed", reason: "quota" });
    expect(await db.ids()).toEqual(["a", "b", "c"]);
    db.close();
  });

  it("a second openBlobs on the same factory sees the data", async () => {
    const f = new IDBFactory();
    const one = await openBlobs(f);
    await one.put("a", "p", blob("kept"));
    await one.setLocal({ id: "a", state: "preparing" });
    const two = await openBlobs(f);
    expect(await (await two.get("a", "p"))?.text()).toBe("kept");
    expect(await two.locals()).toEqual([{ id: "a", state: "preparing" }]);
    one.close();
    two.close();
  });

  it("the database is todopia-blobs, separate from todopia", async () => {
    const f = new IDBFactory();
    const db = await openBlobs(f);
    expect(BLOBS_DB).toBe("todopia-blobs");
    expect(SHELL_NAME).toBe(BLOBS_DB); // the account controller's wipe deletes this very database
    expect((await f.databases()).map((d) => d.name)).toEqual(["todopia-blobs"]);
    db.close();
  });

  it("putOriginal writes the original and its record in one transaction (fix round 1: a reload between them lost the upload)", async () => {
    const f = new IDBFactory();
    const db = await openBlobs(f);
    await db.putOriginal({ id: "a", state: "preparing" }, blob("original"));
    expect(await (await db.get("a", "o"))?.text()).toBe("original");
    expect(await db.local("a")).toEqual({ id: "a", state: "preparing" });
    // The bytes' write fails after the record's was issued: neither is kept.
    const orig = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...a: Parameters<IDBObjectStore["put"]>) {
      if (this.name === "bytes") throw new DOMException("full", "QuotaExceededError");
      return orig.apply(this, a);
    };
    try {
      await expect(db.putOriginal({ id: "b", state: "preparing" }, blob("o"))).rejects.toMatchObject({ name: "QuotaExceededError" });
    } finally {
      IDBObjectStore.prototype.put = orig;
    }
    expect(await db.local("b")).toBeUndefined();
    expect(await db.get("b", "o")).toBeUndefined();
    // An abort after both were issued (a real QuotaExceededError aborts the transaction) keeps neither too.
    const add = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...a: Parameters<IDBObjectStore["put"]>) {
      const r = add.apply(this, a);
      if (this.name === "bytes") this.transaction.abort();
      return r;
    };
    try {
      await expect(db.putOriginal({ id: "c", state: "preparing" }, blob("o"))).rejects.toThrow();
    } finally {
      IDBObjectStore.prototype.put = add;
    }
    expect(await db.local("c")).toBeUndefined();
    expect(await db.get("c", "o")).toBeUndefined();
    db.close();
  });

  it("a QuotaExceededError from put reaches the caller as itself", async () => {
    const f = new IDBFactory();
    const db = await openBlobs(f);
    const orig = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      throw new DOMException("full", "QuotaExceededError");
    };
    try {
      await expect(db.put("a", "o", blob("o"))).rejects.toMatchObject({ name: "QuotaExceededError" });
    } finally {
      IDBObjectStore.prototype.put = orig;
    }
    db.close();
  });
});

describe("deleteBlobsDatabase", () => {
  it("deletes the database, closing this page's open connection instead of blocking on it", async () => {
    const f = new IDBFactory();
    const db = await openBlobs(f);
    await db.put("a", "p", blob("p"));
    await deleteBlobsDatabase(f);
    expect(await f.databases()).toEqual([]);
    // the closed connection refuses further work instead of re-creating the database
    await expect(db.put("b", "p", blob("p"))).rejects.toThrow();
    expect(await f.databases()).toEqual([]);
    const fresh = await openBlobs(f);
    expect(await fresh.ids()).toEqual([]);
    fresh.close();
  });

  it("resolves when there is no database", async () => {
    await expect(deleteBlobsDatabase(new IDBFactory())).resolves.toBeUndefined();
  });
});
