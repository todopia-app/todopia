import { afterEach, describe, expect, it, vi } from "vitest";

// The calendar task menu's loader (owner 2026-11-22), the `draft-chunk` pattern: memoised, a failed import
// is forgotten so the next call retries, `loadedTaskMenu()` undefined until the module has landed.

afterEach(() => {
  vi.doUnmock("./TaskMenu.svelte");
  vi.resetModules();
});

type Loader = { loadTaskMenu(): Promise<unknown>; loadedTaskMenu(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./TaskMenu.svelte", factory as () => object);
  return import("./task-menu-chunk");
}

describe("task menu loader", () => {
  it("is memoised and reports the module once loaded", async () => {
    const factory = vi.fn(() => ({ default: "module" }));
    const l = await fresh(factory);
    expect(l.loadedTaskMenu()).toBeUndefined();
    const [a, b] = [l.loadTaskMenu(), l.loadTaskMenu()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedTaskMenu()).toBe(m);
    await l.loadTaskMenu();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { default: "module" };
    });
    await expect(l.loadTaskMenu()).rejects.toThrow();
    expect(l.loadedTaskMenu()).toBeUndefined();
    fail = false;
    await expect(l.loadTaskMenu()).resolves.toBeDefined();
    expect(l.loadedTaskMenu()).toBeDefined();
  });
});
