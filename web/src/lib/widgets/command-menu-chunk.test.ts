import { afterEach, describe, expect, it, vi } from "vitest";

// The menu's loader (context menus 2026-12-20), the `draft-chunk` pattern: memoised, a failed import
// is forgotten so the next call retries, `loadedCommandMenu()` undefined until the module has landed.

afterEach(() => {
  vi.doUnmock("./CommandMenuView.svelte");
  vi.resetModules();
});

type Loader = { loadCommandMenu(): Promise<unknown>; loadedCommandMenu(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./CommandMenuView.svelte", factory as () => object);
  return import("./command-menu-chunk");
}

describe("command menu loader", () => {
  it("is memoised and reports the module once loaded", async () => {
    const factory = vi.fn(() => ({ default: "module" }));
    const l = await fresh(factory);
    expect(l.loadedCommandMenu()).toBeUndefined();
    const [a, b] = [l.loadCommandMenu(), l.loadCommandMenu()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedCommandMenu()).toBe(m);
    await l.loadCommandMenu();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { default: "module" };
    });
    await expect(l.loadCommandMenu()).rejects.toThrow();
    expect(l.loadedCommandMenu()).toBeUndefined();
    fail = false;
    await expect(l.loadCommandMenu()).resolves.toBeDefined();
    expect(l.loadedCommandMenu()).toBeDefined();
  });
});
