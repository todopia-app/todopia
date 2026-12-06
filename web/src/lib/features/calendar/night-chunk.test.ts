import { afterEach, describe, expect, it, vi } from "vitest";

// The night strip's loader ("Hide the night", spec 2026-11-30 §10), the `draft-chunk` pattern: memoised, a failed import
// is forgotten so the next call retries, `loadedNight()` undefined until the module has landed.

afterEach(() => {
  vi.doUnmock("./night/night");
  vi.resetModules();
});

type Loader = { loadNight(): Promise<unknown>; loadedNight(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./night/night", factory as () => object);
  return import("./night-chunk");
}

describe("night loader", () => {
  it("is memoised and reports the module once loaded", async () => {
    const factory = vi.fn(() => ({ NightStrip: "strip", NightChips: "chips", NightGutter: "gutter" }));
    const l = await fresh(factory);
    expect(l.loadedNight()).toBeUndefined();
    const [a, b] = [l.loadNight(), l.loadNight()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedNight()).toBe(m);
    await l.loadNight();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { NightStrip: "strip", NightChips: "chips", NightGutter: "gutter" };
    });
    await expect(l.loadNight()).rejects.toThrow();
    expect(l.loadedNight()).toBeUndefined();
    fail = false;
    await expect(l.loadNight()).resolves.toBeDefined();
    expect(l.loadedNight()).toBeDefined();
  });
});
