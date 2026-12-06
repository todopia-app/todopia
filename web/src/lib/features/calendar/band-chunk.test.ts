import { afterEach, describe, expect, it, vi } from "vitest";

// The calendar's rubber band loader (multi-selection §6.2), the `search-chunk` pattern: memoised, a failed import is
// forgotten so the next call retries, `loadedBand()` undefined until the module has landed.

afterEach(() => {
  vi.doUnmock("./band");
  vi.resetModules();
});

type Loader = { loadBand(): Promise<unknown>; loadedBand(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./band", factory as () => object);
  return import("./band-chunk");
}

describe("band loader", () => {
  it("is memoised and reports the module once loaded", async () => {
    const factory = vi.fn(() => ({ default: "module" }));
    const l = await fresh(factory);
    expect(l.loadedBand()).toBeUndefined();
    const [a, b] = [l.loadBand(), l.loadBand()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedBand()).toBe(m);
    await l.loadBand();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { default: "module" };
    });
    await expect(l.loadBand()).rejects.toThrow();
    expect(l.loadedBand()).toBeUndefined();
    fail = false;
    await expect(l.loadBand()).resolves.toBeDefined();
    expect(l.loadedBand()).toBeDefined();
  });
});
