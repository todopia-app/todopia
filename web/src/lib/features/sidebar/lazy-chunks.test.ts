import { afterEach, describe, expect, it, vi } from "vitest";

// The sidebar's lazy loaders (M5c R1), the `search-chunk` pattern: memoised, a failed import is
// forgotten so the next call retries, `loaded*` undefined until the module has landed. Each case
// takes fresh copies of the loader and of its target module (`doMock` + `resetModules`).

afterEach(() => {
  vi.doUnmock("./tree-keys");
  vi.doUnmock("../../widgets/TagGroupRow.svelte");
  vi.doUnmock("./drafts");
  vi.doUnmock("./GoalRows.svelte");
  vi.resetModules();
});

const cases = [
  { name: "tree keys", loader: "./tree-keys-chunk", load: "loadTreeKeys", loaded: "loadedTreeKeys", target: "./tree-keys" },
  { name: "tag group row", loader: "./tag-group-chunk", load: "loadTagGroupRow", loaded: "loadedTagGroupRow", target: "../../widgets/TagGroupRow.svelte" },
  { name: "inline drafts", loader: "./drafts-chunk", load: "loadDrafts", loaded: "loadedDrafts", target: "./drafts" },
  { name: "goal rows", loader: "./goal-rows-chunk", load: "loadGoalRows", loaded: "loadedGoalRows", target: "./GoalRows.svelte" },
] as const;

describe.each(cases)("$name loader", (c) => {
  type Loader = Record<string, () => Promise<unknown>> & Record<string, () => unknown>;
  async function fresh(factory: () => unknown) {
    vi.resetModules();
    vi.doMock(c.target, factory as () => object);
    return (await import(/* @vite-ignore */ c.loader)) as unknown as Loader;
  }

  it("is memoised and reports the module once loaded", async () => {
    const factory = vi.fn(() => ({ default: "module" }));
    const l = await fresh(factory);
    expect(l[c.loaded]!()).toBeUndefined();
    const [a, b] = [l[c.load]!(), l[c.load]!()];
    expect(a).toBe(b);
    const m = await a;
    expect(l[c.loaded]!()).toBe(m);
    await l[c.load]!();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { default: "module" };
    });
    await expect(l[c.load]!()).rejects.toThrow();
    expect(l[c.loaded]!()).toBeUndefined();
    fail = false;
    await expect(l[c.load]!()).resolves.toBeDefined();
    expect(l[c.loaded]!()).toBeDefined();
  });
});
