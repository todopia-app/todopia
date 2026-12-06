import { afterEach, describe, expect, it, vi } from "vitest";
import { ListKind, type List } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { list, ts } from "../../../test/sync-fixtures";

// The list set forms' step loader (list multi-selection, ADR 0039), the convert / duplicate pattern: unloaded until
// the module has landed, memoised, a failed import forgotten so the next call retries; and a set form run before it
// has landed is an effect that loads it and runs the command again: still one command and one undo step.

afterEach(() => {
  vi.doUnmock("./list-set-step");
  vi.resetModules();
});

type Loader = { loadListSet(): Promise<unknown>; loadedListSet(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./list-set-step", factory as () => object);
  return import("./list-set-chunk");
}

const cl = (id: string, sortKey: string, over: Partial<List> = {}) => list(id, { kind: ListKind.CUSTOM, sortKey, parentId: "", createdAt: ts(1), ...over });

describe("list set loader", () => {
  it("unloaded, then the module, memoised", async () => {
    const factory = vi.fn(() => ({ moveSet: "step" }));
    const l = await fresh(factory);
    expect(l.loadedListSet()).toBeUndefined();
    const [a, b] = [l.loadListSet(), l.loadListSet()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedListSet()).toBe(m);
    await l.loadListSet();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { moveSet: "step" };
    });
    await expect(l.loadListSet()).rejects.toThrow();
    expect(l.loadedListSet()).toBeUndefined();
    fail = false;
    await expect(l.loadListSet()).resolves.toBeDefined();
    expect(l.loadedListSet()).toBeDefined();
  });

  it("the real module is the set forms' step", async () => {
    vi.resetModules();
    const l = await import("./list-set-chunk");
    const m = await l.loadListSet();
    expect(typeof m.moveSet).toBe("function");
    expect(typeof m.deleteSet).toBe("function");
    expect(typeof m.trashSet).toBe("function");
  });

  it("before the chunk lands, list.move {ids} is an effect that loads it and runs the move: one undo step", async () => {
    vi.resetModules();
    const { createCommands } = await import("./runner.svelte");
    const { createRegistry } = await import("./registry");
    const { commandDefs } = await import("./defs");
    const { loadedListSet } = await import("./list-set-chunk");
    const engine = fakeEngine({ lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "A" }), cl("a", "a"), cl("b", "b"), cl("c", "c")] });
    const ctx = fakeContext(engine, { inboxId: () => "inbox" });
    const cmds = createCommands(ctx, createRegistry(commandDefs), { apple: false });
    const top = () => engine.listsIn(null).filter((l) => l.kind !== ListKind.INBOX).map((l) => l.id);
    expect(loadedListSet()).toBeUndefined();
    // Titles and `when` answer at once: the shell's.
    expect(cmds.title("list.move", { ids: ["c", "b"], parentId: null, index: 0 })).toBe("Move 2 lists");
    const r = cmds.run("list.move", { ids: ["c", "b"], parentId: null, index: 0 });
    expect(r).toBeInstanceOf(Promise);
    expect(engine.calls).toHaveLength(0);
    expect(await r).toEqual({ ok: true });
    expect(loadedListSet()).toBeDefined();
    expect(top()).toEqual(["b", "c", "a"]);
    expect(engine.calls).toHaveLength(1);
    cmds.undo();
    expect(top()).toEqual(["a", "b", "c"]);
    expect(cmds.canUndo).toBe(false);
  });
});
