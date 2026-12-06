import { describe, expect, it, vi } from "vitest";
import { createLazyChunk } from "./lazy";

describe("createLazyChunk", () => {
  it("imports once, answers the kept module, and shows it synchronously only once loaded", async () => {
    const mod = { name: "m" };
    const importer = vi.fn(() => Promise.resolve(mod));
    const c = createLazyChunk(importer);
    expect(c.loaded()).toBeUndefined();
    const [a, b] = await Promise.all([c.load(), c.load()]);
    expect([a, b, c.loaded()]).toEqual([mod, mod, mod]);
    await c.load();
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it("keeps no failed import: the next load retries", async () => {
    const mod = { name: "m" };
    const importer = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(mod);
    const c = createLazyChunk(importer);
    await expect(c.load()).rejects.toThrow("offline");
    expect(c.loaded()).toBeUndefined();
    await expect(c.load()).resolves.toBe(mod);
    expect(importer).toHaveBeenCalledTimes(2);
  });
});
