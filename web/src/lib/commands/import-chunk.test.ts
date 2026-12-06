import { afterEach, describe, expect, it, vi } from "vitest";

// The undo step's loader (TickTick import spec §10), the `duplicate-chunk` pattern: memoised, and a failed import is
// forgotten so the next call retries.

afterEach(() => {
  vi.doUnmock("./import-step");
  vi.resetModules();
});

type Loader = { loadImport(): Promise<unknown> };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./import-step", factory as () => object);
  return import("./import-chunk");
}

describe("import loader", () => {
  it("loads the module once, memoised", async () => {
    const factory = vi.fn(() => ({ undoStep: "step" }));
    const l = await fresh(factory);
    const [a, b] = [l.loadImport(), l.loadImport()];
    expect(a).toBe(b);
    await a;
    await l.loadImport();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { undoStep: "step" };
    });
    await expect(l.loadImport()).rejects.toThrow();
    fail = false;
    await expect(l.loadImport()).resolves.toBeDefined();
  });

  it("the real module is the undo step", async () => {
    vi.resetModules();
    const l = await import("./import-chunk");
    const m = await l.loadImport();
    expect(typeof m.undoStep).toBe("function");
  });
});
