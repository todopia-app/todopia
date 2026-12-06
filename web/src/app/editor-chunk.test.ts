import { describe, expect, it, vi } from "vitest";
import { createChunkLoader } from "./editor-chunk";

describe("createChunkLoader", () => {
  it("imports once and answers every later call with the same module", async () => {
    const mod = { name: "editor" };
    const importer = vi.fn(() => Promise.resolve(mod));
    const load = createChunkLoader(importer);
    const first = load();
    expect(load()).toBe(first); // while pending: the same promise
    expect(await first).toBe(mod);
    expect(await load()).toBe(mod);
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it("answers a loaded chunk in a microtask", async () => {
    const load = createChunkLoader(() => Promise.resolve({}));
    await load();
    let seen = false;
    void load().then(() => (seen = true));
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toBe(true);
  });

  it("does not keep a rejection: the next call imports again", async () => {
    const mod = {};
    const importer = vi.fn<() => Promise<object>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(mod);
    const load = createChunkLoader(importer);
    await expect(load()).rejects.toThrow("offline");
    expect(await load()).toBe(mod);
    expect(importer).toHaveBeenCalledTimes(2);
  });
});
