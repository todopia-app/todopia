import { afterEach, describe, expect, it, vi } from "vitest";

// UUIDv5's loader (shell budget): unloaded until the module has landed, memoised, and a failed import is forgotten so the
// next call retries.

afterEach(() => {
  vi.doUnmock("./uuid5");
  vi.resetModules();
});

type Loader = { loadUuid5(): Promise<unknown>; loadedUuid5(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./uuid5", factory as () => object);
  return import("./uuid5-chunk");
}

describe("uuid5 loader", () => {
  it("unloaded, then the module, memoised", async () => {
    const factory = vi.fn(() => ({ uuidv5: "fn" }));
    const l = await fresh(factory);
    expect(l.loadedUuid5()).toBeUndefined();
    const [a, b] = [l.loadUuid5(), l.loadUuid5()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedUuid5()).toBe(m);
    await l.loadUuid5();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { uuidv5: "fn" };
    });
    await expect(l.loadUuid5()).rejects.toThrow();
    expect(l.loadedUuid5()).toBeUndefined();
    fail = false;
    await expect(l.loadUuid5()).resolves.toBeDefined();
    expect(l.loadedUuid5()).toBeDefined();
  });

  it("the real module is UUIDv5", async () => {
    vi.resetModules();
    const l = await import("./uuid5-chunk");
    const m = await l.loadUuid5();
    expect(typeof m.uuidv5).toBe("function");
  });
});
