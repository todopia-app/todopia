import { afterEach, describe, expect, it, vi } from "vitest";
import { EntityKind, ListKind, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { list, repeating, ts } from "../../../test/sync-fixtures";

// The rare steps' loader (shell cuts 2026-11-23: the trash commands' steps and `task.deleteRepeat`'s in one chunk), the convert /
// list set pattern: unloaded until the module has landed, memoised, a failed import forgotten so the next call retries; a trash
// command run before it has landed is an effect that loads it and runs the command again: still one command and one undo step,
// and Delete forever / Empty trash still end in a PURGE that is no undo step (ADR 0016); the delete question of a series loads it
// before its answer builds the step.

afterEach(() => {
  vi.doUnmock("./rare-steps");
  vi.resetModules();
});

type Loader = { loadRareSteps(): Promise<unknown>; loadedRareSteps(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./rare-steps", factory as () => object);
  return import("./rare-steps-chunk");
}

const ROOT = { kind: "list" as const, id: "work", batch: "bl" };

/** A real registry and runner over an engine whose trash holds the list "work" (one batch). */
async function trashed() {
  vi.resetModules();
  const { createCommands } = await import("./runner.svelte");
  const { createRegistry } = await import("./registry");
  const { commandDefs } = await import("./defs");
  const { loadedRareSteps } = await import("./rare-steps-chunk");
  const engine = fakeEngine({
    lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "A" }), list("work", { kind: ListKind.CUSTOM, sortKey: "a", parentId: "", deletedAt: ts(5), trashBatchId: "bl" })],
  });
  const ctx = fakeContext(engine, { inboxId: () => "inbox" });
  const cmds = createCommands(ctx, createRegistry(commandDefs), { apple: false });
  return { engine, ctx, cmds, loadedRareSteps };
}

describe("trash step loader", () => {
  it("unloaded, then the module, memoised", async () => {
    const factory = vi.fn(() => ({ restore: "step" }));
    const l = await fresh(factory);
    expect(l.loadedRareSteps()).toBeUndefined();
    const [a, b] = [l.loadRareSteps(), l.loadRareSteps()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedRareSteps()).toBe(m);
    await l.loadRareSteps();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { restore: "step" };
    });
    await expect(l.loadRareSteps()).rejects.toThrow();
    expect(l.loadedRareSteps()).toBeUndefined();
    fail = false;
    await expect(l.loadRareSteps()).resolves.toBeDefined();
    expect(l.loadedRareSteps()).toBeDefined();
  });

  it("the real module is the trash commands' step and the repeat delete step", async () => {
    vi.resetModules();
    const l = await import("./rare-steps-chunk");
    const m = await l.loadRareSteps();
    for (const name of ["canRestore", "canPurge", "canEmpty", "restore", "purgeNow", "emptyNow", "deleteRepeatStep"] as const) expect(typeof m[name]).toBe("function");
  });

  it("before the chunk lands `when` is the shell's: a root was passed, a batch exists", async () => {
    const t = await trashed();
    expect(t.loadedRareSteps()).toBeUndefined();
    expect(t.cmds.available("trash.restore", ROOT)).toBe(true);
    expect(t.cmds.available("trash.purge", ROOT)).toBe(true);
    expect(t.cmds.available("trash.empty")).toBe(true);
    expect(t.cmds.title("trash.restore", ROOT)).toBe("Restore");
  });

  it("before the chunk lands, trash.restore is an effect that loads it and restores: one undo step", async () => {
    const t = await trashed();
    const r = t.cmds.run("trash.restore", ROOT);
    expect(r).toBeInstanceOf(Promise);
    expect(t.engine.calls).toHaveLength(0);
    expect(await r).toEqual({ ok: true });
    expect(t.loadedRareSteps()).toBeDefined();
    expect(t.engine.calls).toEqual([[expect.objectContaining({ op: Op.RESTORE, entity: EntityKind.LIST, id: "work", trashBatchId: "bl" })]]);
    expect(t.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "List restored", action: { label: "Undo", command: "app.undo" } });
    t.cmds.undo();
    expect(t.engine.lists.get("work")!.deletedAt).toBeDefined();
    expect(t.cmds.canUndo).toBe(false);
  });

  it("before the chunk lands, an effect for a root that is gone meanwhile is cancelled and writes nothing", async () => {
    const t = await trashed();
    const r = t.cmds.run("trash.restore", { ...ROOT, id: "vanished" });
    // The shell's predicate lets a root through; the exact check, once the step is loaded, refuses it.
    expect(r).toBeInstanceOf(Promise);
    expect(await r).toEqual({ ok: false, error: "cancelled" });
    expect(t.engine.calls).toHaveLength(0);
  });

  it("Delete forever loads the step before it asks, then purges with no undo step", async () => {
    const t = await trashed();
    t.ctx.ui.confirm.mockResolvedValue(true);
    expect(t.loadedRareSteps()).toBeUndefined();
    expect(await t.cmds.run("trash.purge", ROOT)).toEqual({ ok: true });
    expect(t.loadedRareSteps()).toBeDefined();
    expect(t.engine.calls).toEqual([[expect.objectContaining({ op: Op.PURGE, entity: EntityKind.LIST, id: "work", trashBatchId: "bl" })]]);
    expect(t.cmds.canUndo).toBe(false);
  });

  it("Empty trash loads the step before it asks; cancelled sends nothing", async () => {
    const t = await trashed();
    t.ctx.ui.confirm.mockResolvedValue(false);
    expect(await t.cmds.run("trash.empty")).toEqual({ ok: false, error: "cancelled" });
    expect(t.loadedRareSteps()).toBeDefined();
    expect(t.engine.calls).toHaveLength(0);
    t.ctx.ui.confirm.mockResolvedValue(true);
    expect(await t.cmds.run("trash.empty")).toEqual({ ok: true });
    expect(t.engine.calls).toEqual([[expect.objectContaining({ op: Op.PURGE, id: "work" })]]);
    expect(t.cmds.canUndo).toBe(false);
  });

  it("a failed load asks nothing and is cancelled", async () => {
    const t = await trashed();
    vi.doMock("./rare-steps", () => {
      throw new Error("offline");
    });
    vi.resetModules();
    const { loadQuestions } = await import("./questions-chunk");
    const q = await loadQuestions();
    expect(await q.purge(t.ctx as never, ROOT)).toEqual({ ok: false, error: "cancelled" });
    expect(t.ctx.ui.confirm).not.toHaveBeenCalled();
  });

  describe("task.delete of a series, the chunk not yet loaded", () => {
    // A daily all-day series from 2026-11-23, in a real registry and runner.
    async function setup() {
      vi.resetModules();
      const { createCommands } = await import("./runner.svelte");
      const { createRegistry } = await import("./registry");
      const { commandDefs } = await import("./defs");
      const { loadedRareSteps } = await import("./rare-steps-chunk");
      const engine = fakeEngine({
        lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "A" })],
        tasks: [repeating("w", "FREQ=DAILY", "2026-11-23", { listId: "inbox", title: "Stand-up" })],
      });
      const ctx = fakeContext(engine, { inboxId: () => "inbox" });
      const cmds = createCommands(ctx, createRegistry(commandDefs), { apple: false });
      return { engine, ctx, cmds, loadedRareSteps };
    }

    it("the question loads the chunk; its answer builds the step: one undo step", async () => {
      const t = await setup();
      t.ctx.ui.answer = "unfinished";
      expect(t.loadedRareSteps()).toBeUndefined();
      // Before the chunk lands the internal command is unavailable, the delete command itself is not.
      expect(t.cmds.available("task.delete", { id: "w", occurrence: "2026-11-23" })).toBe(true);
      expect(t.cmds.available("task.deleteRepeat", { id: "w", occurrence: "2026-11-23", scope: "unfinished" })).toBe(false);
      const r = t.cmds.run("task.delete", { id: "w", occurrence: "2026-11-23" });
      expect(r).toBeInstanceOf(Promise);
      expect(await r).toEqual({ ok: true });
      expect(t.loadedRareSteps()).toBeDefined();
      expect(t.engine.calls).toHaveLength(1);
      expect(t.engine.tasks.get("w")!.deletedAt).toBeDefined();
      t.cmds.undo();
      expect(t.engine.tasks.get("w")!.deletedAt).toBeUndefined();
      expect(t.cmds.canUndo).toBe(false);
    });

    it("a cancelled question writes nothing, and a failed load is cancelled after the answer", async () => {
      const t = await setup();
      t.ctx.ui.answer = undefined;
      expect(await t.cmds.run("task.delete", { id: "w", occurrence: "2026-11-23" })).toEqual({ ok: false, error: "cancelled" });
      expect(t.engine.calls).toHaveLength(0);
      const u = await setup();
      vi.doMock("./rare-steps", () => {
        throw new Error("offline");
      });
      vi.resetModules();
      const { createCommands } = await import("./runner.svelte");
      const { createRegistry } = await import("./registry");
      const { commandDefs } = await import("./defs");
      const cmds = createCommands(u.ctx, createRegistry(commandDefs), { apple: false });
      u.ctx.ui.answer = "unfinished";
      expect(await cmds.run("task.delete", { id: "w", occurrence: "2026-11-23" })).toEqual({ ok: false, error: "cancelled" });
      expect(u.engine.calls).toHaveLength(0);
    });
  });
});
