import { afterEach, describe, expect, it, vi } from "vitest";

// The copy step's loader (duplicate tasks spec §10, O1 = B; pre-flight F1, F4), the `band-chunk` pattern:
// unloaded until the module has landed, memoised, and a failed import is forgotten so the next call retries.

afterEach(() => {
  vi.doUnmock("./duplicate-step");
  vi.resetModules();
});

type Loader = { loadDuplicate(): Promise<unknown>; loadedDuplicate(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./duplicate-step", factory as () => object);
  return import("./duplicate-chunk");
}

describe("duplicate loader", () => {
  it("unloaded, then the module, memoised", async () => {
    const factory = vi.fn(() => ({ duplicateStep: "step" }));
    const l = await fresh(factory);
    expect(l.loadedDuplicate()).toBeUndefined();
    const [a, b] = [l.loadDuplicate(), l.loadDuplicate()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedDuplicate()).toBe(m);
    await l.loadDuplicate();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { duplicateStep: "step" };
    });
    await expect(l.loadDuplicate()).rejects.toThrow();
    expect(l.loadedDuplicate()).toBeUndefined();
    fail = false;
    await expect(l.loadDuplicate()).resolves.toBeDefined();
    expect(l.loadedDuplicate()).toBeDefined();
  });

  it("the real module is the copy step", async () => {
    vi.resetModules();
    const l = await import("./duplicate-chunk");
    const m = await l.loadDuplicate();
    expect(typeof m.duplicateStep).toBe("function");
  });
});
