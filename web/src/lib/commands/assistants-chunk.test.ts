import { afterEach, describe, expect, it, vi } from "vitest";

// The AI assistants' steps' loader (AI assistants spec §6), the `import-chunk` pattern: memoised, and a failed import is
// forgotten so the next call retries.

afterEach(() => {
  vi.doUnmock("./assistants-step");
  vi.resetModules();
});

type Loader = { loadAssistants(): Promise<unknown> };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./assistants-step", factory as () => object);
  return import("./assistants-chunk");
}

describe("assistants loader", () => {
  it("loads the module once, memoised", async () => {
    const factory = vi.fn(() => ({ undoStep: "step" }));
    const l = await fresh(factory);
    const [a, b] = [l.loadAssistants(), l.loadAssistants()];
    expect(a).toBe(b);
    await a;
    await l.loadAssistants();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { undoStep: "step" };
    });
    await expect(l.loadAssistants()).rejects.toThrow();
    fail = false;
    await expect(l.loadAssistants()).resolves.toBeDefined();
  });

  it("the real module holds Disconnect's and Undo's steps", async () => {
    vi.resetModules();
    const l = await import("./assistants-chunk");
    const m = await l.loadAssistants();
    expect(typeof m.disconnectStep).toBe("function");
    expect(typeof m.undoStep).toBe("function");
  });
});
