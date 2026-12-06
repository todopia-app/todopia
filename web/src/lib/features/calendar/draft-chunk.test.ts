import { afterEach, describe, expect, it, vi } from "vitest";

// The calendar's draft loader (M5c R1), the `search-chunk` pattern: memoised, a failed import is
// forgotten so the next call retries, `loadedDraft()` undefined until the module has landed.

afterEach(() => {
  vi.doUnmock("./Draft.svelte");
  vi.resetModules();
});

type Loader = { loadDraft(): Promise<unknown>; loadedDraft(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./Draft.svelte", factory as () => object);
  return import("./draft-chunk");
}

describe("draft loader", () => {
  it("is memoised and reports the module once loaded", async () => {
    const factory = vi.fn(() => ({ default: "module" }));
    const l = await fresh(factory);
    expect(l.loadedDraft()).toBeUndefined();
    const [a, b] = [l.loadDraft(), l.loadDraft()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedDraft()).toBe(m);
    await l.loadDraft();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { default: "module" };
    });
    await expect(l.loadDraft()).rejects.toThrow();
    expect(l.loadedDraft()).toBeUndefined();
    fail = false;
    await expect(l.loadDraft()).resolves.toBeDefined();
    expect(l.loadedDraft()).toBeDefined();
  });
});
