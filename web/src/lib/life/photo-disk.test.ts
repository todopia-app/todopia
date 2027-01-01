import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { openPhotoDisk, type StoredPhoto } from "./photo-disk";

const photo = (id: string, state: StoredPhoto["state"]): StoredPhoto => ({ id, blob: new Blob([id], { type: "image/webp" }), state });

describe("the pictures' database", () => {
  it("keeps a picture over a reload, and tells which ones wait to be sent", async () => {
    const factory = new IDBFactory();
    const disk = await openPhotoDisk(factory, "photos");
    await disk.put(photo("a", "unsent"));
    await disk.put(photo("b", "sent"));
    await disk.put(photo("c", "refused"));
    disk.close();
    const again = await openPhotoDisk(factory, "photos");
    expect(await again.get("a")).toMatchObject({ id: "a", state: "unsent" });
    expect(await again.get("nobody")).toBeUndefined();
    expect((await again.unsent()).map(({ id }) => id)).toEqual(["a"]);
    await again.put(photo("a", "sent"));
    expect(await again.unsent()).toEqual([]);
    again.close();
  });

  it("lets go when it is deleted (sign-out), and refuses to work after that", async () => {
    const factory = new IDBFactory();
    const disk = await openPhotoDisk(factory, "photos");
    await new Promise<void>((resolve, reject) => {
      const deletion = factory.deleteDatabase("photos");
      deletion.onsuccess = () => resolve();
      deletion.onblocked = deletion.onerror = () => reject(new Error("held"));
    });
    await expect(disk.put(photo("a", "unsent"))).rejects.toThrow("closed");
    await expect(disk.get("a")).rejects.toThrow("closed");
  });

  it("does not open where the browser has none", async () => {
    const factory = new IDBFactory();
    factory.open = () => {
      throw new DOMException("no storage", "SecurityError");
    };
    await expect(openPhotoDisk(factory, "photos")).rejects.toThrow("no storage");
  });
});
