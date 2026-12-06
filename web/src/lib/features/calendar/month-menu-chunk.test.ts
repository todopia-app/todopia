import { afterEach, describe, expect, it, vi } from "vitest";

// The month label's dropdown loader (UX polish 4), the `draft-chunk` pattern: memoised, a failed import
// is forgotten so the next call retries, `loadedMonthMenu()` undefined until the module has landed.

afterEach(() => {
  vi.doUnmock("./MonthMenu.svelte");
  vi.resetModules();
});

type Loader = { loadMonthMenu(): Promise<unknown>; loadedMonthMenu(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./MonthMenu.svelte", factory as () => object);
  return import("./month-menu-chunk");
}

describe("month menu loader", () => {
  it("is memoised and reports the module once loaded", async () => {
    const factory = vi.fn(() => ({ default: "module" }));
    const l = await fresh(factory);
    expect(l.loadedMonthMenu()).toBeUndefined();
    const [a, b] = [l.loadMonthMenu(), l.loadMonthMenu()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedMonthMenu()).toBe(m);
    await l.loadMonthMenu();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { default: "module" };
    });
    await expect(l.loadMonthMenu()).rejects.toThrow();
    expect(l.loadedMonthMenu()).toBeUndefined();
    fail = false;
    await expect(l.loadMonthMenu()).resolves.toBeDefined();
    expect(l.loadedMonthMenu()).toBeDefined();
  });
});
