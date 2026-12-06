import { afterEach, describe, expect, it, vi } from "vitest";

// `Popover`'s Tab order loader, the `core/lazy` pattern: memoised, a failed import is forgotten so the next call
// retries, `loadedTabOrder` undefined until the module has landed.

afterEach(() => {
  vi.doUnmock("./tab-order");
  vi.resetModules();
});

async function fresh(factory: () => object) {
  vi.resetModules();
  vi.doMock("./tab-order", factory);
  return import("./tab-order-chunk");
}

describe("the popover Tab order loader", () => {
  it("is memoised and reports the module once loaded", async () => {
    const factory = vi.fn(() => ({ onTab: () => {} }));
    const l = await fresh(factory);
    expect(l.loadedTabOrder()).toBeUndefined();
    const [a, b] = [l.loadTabOrder(), l.loadTabOrder()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedTabOrder()).toBe(m);
    await l.loadTabOrder();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { onTab: () => {} };
    });
    await expect(l.loadTabOrder()).rejects.toThrow();
    expect(l.loadedTabOrder()).toBeUndefined();
    fail = false;
    await expect(l.loadTabOrder()).resolves.toBeDefined();
  });
});
