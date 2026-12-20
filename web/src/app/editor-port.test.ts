import { describe, expect, it, vi } from "vitest";
import { commandDefs, createCommands, createRegistry } from "../lib/commands";
import { fakeContext, fakeEngine, fakeUi } from "../../test/commands-fixtures";
import { task } from "../../test/sync-fixtures";
import { createEditorPort } from "./editor-port.svelte";

// The task editor's ports (spec M2c §6.5 "Flush"): a change of the editor's target or visibility
// applies in a microtask, after the mounted editor's `flush()`, so a flush is never inside the
// command that asked for the change (ADR 0005).

const tick = () => Promise.resolve();

function sessions() {
  let n = 0;
  return () => `s${++n}`;
}

describe("createEditorPort", () => {
  it("carries focus: false of a re-target that must not move focus; any other open takes it (default)", async () => {
    const e = createEditorPort(sessions());
    e.port.openEditor({ id: "t1", mode: "compact" });
    await tick();
    expect(e.current?.focus).toBe(true);
    e.port.openEditor({ id: "t2", mode: "compact", focus: false });
    await tick();
    expect(e.current).toEqual({ id: "t2", mode: "compact", session: "s2", focus: false });
    // An open of the shown task (Enter, a click on its row) takes focus after all: same session.
    e.port.openEditor({ id: "t2", mode: "compact" });
    await tick();
    expect(e.current).toEqual({ id: "t2", mode: "compact", session: "s2", focus: true });
    // Two calls in one tick: the last one's focus applies.
    e.port.openEditor({ id: "t3", mode: "compact" });
    e.port.openEditor({ id: "t3", mode: "compact", focus: false });
    await tick();
    expect(e.current).toEqual({ id: "t3", mode: "compact", session: "s3", focus: false });
    e.port.openEditor({ id: "t2", mode: "compact", focus: false });
    e.port.openEditor({ id: "t2", mode: "compact" });
    await tick();
    expect(e.current).toEqual({ id: "t2", mode: "compact", session: "s4", focus: true });
    // An open for a rename (`focus: "title"`, task.startRename on a task the sidebar hides) carries it to the editor.
    e.port.openEditor({ id: "t4", mode: "compact", focus: "title" });
    await tick();
    expect(e.current).toEqual({ id: "t4", mode: "compact", session: "s5", focus: "title" });
    e.port.openEditor({ id: "t2", mode: "compact" });
    await tick();
    // ⤢ remounts the editor in full: that open takes focus.
    e.port.openEditor({ id: "t2", mode: "compact", focus: false });
    await tick();
    e.port.openEditor({ id: "t2", mode: "full", focus: false });
    await tick();
    expect(e.current).toEqual({ id: "t2", mode: "full", session: "s6", focus: true });
  });

  it("applies an open in a microtask; editor() answers the requested target at once", async () => {
    const e = createEditorPort(sessions());
    e.port.openEditor({ id: "t1", mode: "compact" });
    expect(e.current).toBeNull();
    expect(e.port.editor()).toEqual({ id: "t1", mode: "compact" });
    await tick();
    expect(e.current).toEqual({ id: "t1", mode: "compact", session: "s1", focus: true });
    expect(e.port.editor()).toEqual({ id: "t1", mode: "compact" });
  });

  it("flushes the registered editor first, in the microtask, while the old target still shows", async () => {
    const e = createEditorPort(sessions());
    e.port.openEditor({ id: "t1", mode: "compact" });
    await tick();
    const seen: unknown[] = [];
    e.register({ flush: () => seen.push(e.current?.id) });

    e.port.openEditor({ id: "t2", mode: "compact" });
    expect(seen).toEqual([]); // not inside the caller
    await tick();
    expect(seen).toEqual(["t1"]);
    expect(e.current?.id).toBe("t2");

    e.port.closeEditor();
    expect(e.port.editor()).toBeNull();
    expect(seen).toEqual(["t1"]);
    await tick();
    expect(seen).toEqual(["t1", "t2"]);
    expect(e.current).toBeNull();
  });

  it("several changes in one tick flush once and apply the last", async () => {
    const e = createEditorPort(sessions());
    const flush = vi.fn();
    e.register({ flush });
    e.port.openEditor({ id: "t1", mode: "compact" });
    e.port.openEditor({ id: "t2", mode: "full" });
    await tick();
    expect(flush).toHaveBeenCalledOnce();
    expect(e.current).toEqual({ id: "t2", mode: "full", session: "s1", focus: true });
  });

  it("keeps the session across a mode change of the same task; a new task or a reopen starts a new one", async () => {
    const e = createEditorPort(sessions());
    e.port.openEditor({ id: "t1", mode: "compact" });
    await tick();
    e.port.openEditor({ id: "t1", mode: "full" }); // ⤢: not an open (ADR 0008 session survives)
    await tick();
    expect(e.current).toEqual({ id: "t1", mode: "full", session: "s1", focus: true });
    e.port.openEditor({ id: "t1", mode: "full" }); // the same target again: nothing changes
    await tick();
    expect(e.current).toEqual({ id: "t1", mode: "full", session: "s1", focus: true });

    e.port.openEditor({ id: "t2", mode: "full" });
    await tick();
    expect(e.current).toEqual({ id: "t2", mode: "full", session: "s2", focus: true });

    e.port.closeEditor();
    await tick();
    e.port.openEditor({ id: "t2", mode: "compact" });
    await tick();
    expect(e.current).toEqual({ id: "t2", mode: "compact", session: "s3", focus: true });
  });

  it("carries the cover picker's request token (task cover A16): a counter per request, kept for the task, gone with it", async () => {
    const e = createEditorPort(sessions());
    e.port.openEditor({ id: "t1", mode: "compact" });
    await tick();
    expect(e.current?.cover).toBeUndefined();
    // "Set cover…" on the open editor: the same session, a first token.
    e.port.openEditor({ id: "t1", mode: "compact", cover: true });
    await tick();
    expect(e.current).toEqual({ id: "t1", mode: "compact", session: "s1", focus: true, cover: 1 });
    // A plain open keeps the token (the host has handled it); another request bumps it.
    e.port.openEditor({ id: "t1", mode: "compact" });
    await tick();
    expect(e.current?.cover).toBe(1);
    e.port.openEditor({ id: "t1", mode: "compact", cover: true });
    await tick();
    expect(e.current).toEqual({ id: "t1", mode: "compact", session: "s1", focus: true, cover: 2 });
    // The size changes with the request: one remount, the token carried.
    e.port.openEditor({ id: "t1", mode: "full", cover: true });
    await tick();
    expect(e.current).toEqual({ id: "t1", mode: "full", session: "s1", focus: true, cover: 3 });
    // Another task: a new session, no token unless it asks.
    e.port.openEditor({ id: "t2", mode: "full" });
    await tick();
    expect(e.current).toEqual({ id: "t2", mode: "full", session: "s2", focus: true });
    e.port.openEditor({ id: "t3", mode: "full", cover: true });
    await tick();
    expect(e.current).toEqual({ id: "t3", mode: "full", session: "s3", focus: true, cover: 4 });
    // editor() answers the target, never the token.
    expect(e.port.editor()).toEqual({ id: "t3", mode: "full" });
  });

  it("carries the new-subtask request's token as the cover's: a counter per request, kept for the task, gone with it", async () => {
    const e = createEditorPort(sessions());
    e.port.openEditor({ id: "t1", mode: "compact", subtask: true });
    await tick();
    expect(e.current).toEqual({ id: "t1", mode: "compact", session: "s1", focus: true, subtask: 1 });
    e.port.openEditor({ id: "t1", mode: "full" });
    await tick();
    expect(e.current).toMatchObject({ mode: "full", session: "s1", subtask: 1 });
    e.port.openEditor({ id: "t1", mode: "full", subtask: true });
    await tick();
    expect(e.current).toMatchObject({ session: "s1", subtask: 2 });
    e.port.openEditor({ id: "t2", mode: "full" });
    await tick();
    expect(e.current).toEqual({ id: "t2", mode: "full", session: "s2", focus: true });
  });

  it("task.pickCover through the real port: the open editor gets the request", async () => {
    const e = createEditorPort(sessions());
    const ctx = fakeContext(fakeEngine({ tasks: [task("t1", { listId: "l1" })] }), { ui: { ...fakeUi(), openEditor: vi.fn(e.port.openEditor), closeEditor: vi.fn(e.port.closeEditor), editor: vi.fn(e.port.editor) } });
    const cmds = createCommands(ctx, createRegistry(commandDefs), { apple: false });
    expect(cmds.run("task.pickCover", { id: "t1" })).toBe("ran");
    await tick();
    expect(e.current).toMatchObject({ id: "t1", mode: "compact", cover: 1 });
    expect(cmds.run("task.pickCover", { id: "t1" })).toBe("ran");
    await tick();
    expect(e.current).toMatchObject({ id: "t1", session: "s1", cover: 2 });
  });

  it("carries an occurrence (M5b A12): a re-target to another occurrence of the task keeps the session; editor() reports it", async () => {
    const e = createEditorPort(sessions());
    e.port.openEditor({ id: "r", mode: "compact", occurrence: "2026-11-20" });
    expect(e.port.editor()).toEqual({ id: "r", mode: "compact", occurrence: "2026-11-20" });
    await tick();
    expect(e.current).toEqual({ id: "r", mode: "compact", session: "s1", focus: true, occurrence: "2026-11-20" });
    expect(e.port.editor()).toEqual({ id: "r", mode: "compact", occurrence: "2026-11-20" });

    // A click on another occurrence's card: the same editor, the same session (one undo step per field).
    e.port.openEditor({ id: "r", mode: "compact", occurrence: "2026-11-27" });
    await tick();
    expect(e.current).toEqual({ id: "r", mode: "compact", session: "s1", focus: true, occurrence: "2026-11-27" });

    // ⤢ keeps it; a re-target without focus keeps the focus the editor has.
    e.port.openEditor({ id: "r", mode: "full", occurrence: "2026-11-27" });
    await tick();
    expect(e.current).toEqual({ id: "r", mode: "full", session: "s1", focus: true, occurrence: "2026-11-27" });

    // The series (a sidebar row, or a stale occurrence dropped by the host): the same session again.
    e.port.openEditor({ id: "r", mode: "full", focus: false });
    await tick();
    expect(e.current).toEqual({ id: "r", mode: "full", session: "s1", focus: true });
    expect(e.port.editor()).toEqual({ id: "r", mode: "full" });

    // `j` / `k` onto an occurrence: no focus.
    e.port.openEditor({ id: "t1", mode: "compact", focus: false });
    await tick();
    e.port.openEditor({ id: "t1", mode: "compact", focus: false, occurrence: "2026-11-18" });
    await tick();
    expect(e.current).toEqual({ id: "t1", mode: "compact", session: "s2", focus: false, occurrence: "2026-11-18" });

    // Another task's occurrence: a new session.
    e.port.openEditor({ id: "r", mode: "compact", occurrence: "2026-11-20" });
    await tick();
    expect(e.current?.session).toBe("s3");
  });

  it("an unregistered editor is not flushed; unregistering an older editor keeps the newer one", async () => {
    const e = createEditorPort(sessions());
    const a = { flush: vi.fn() };
    const b = { flush: vi.fn() };
    const offA = e.register(a);
    const offB = e.register(b);
    offA();
    e.port.openEditor({ id: "t1", mode: "compact" });
    await tick();
    expect(a.flush).not.toHaveBeenCalled();
    expect(b.flush).toHaveBeenCalledOnce();
    offB();
    e.port.closeEditor();
    await tick();
    expect(b.flush).toHaveBeenCalledOnce();
  });

  it("task.open from a row while the description is dirty saves the text as its own step (never inside task.open)", async () => {
    const engine = fakeEngine({
      tasks: [task("t1", { title: "One", descriptionMd: "old" }), task("t2", { title: "Two" })],
    });
    const e = createEditorPort(sessions());
    const ctx = fakeContext(engine, { ui: { ...fakeUi(), openEditor: vi.fn(e.port.openEditor), closeEditor: vi.fn(e.port.closeEditor), editor: vi.fn(e.port.editor) } });
    const commands = createCommands(ctx, createRegistry(commandDefs));
    commands.run("task.open", { id: "t1" });
    await tick();

    // The mounted editor has unsaved text: its flush saves it through a command.
    let dirty = true;
    e.register({
      flush: () => {
        if (!dirty) return;
        dirty = false;
        expect(commands.run("task.setDescription", { id: "t1", md: "typed", session: e.current!.session })).toBe("ran");
      },
    });

    expect(commands.run("task.open", { id: "t2" })).toBe("ran");
    expect(engine.tasks.get("t1")!.descriptionMd).toBe("old"); // nothing saved inside task.open
    await tick();
    expect(engine.tasks.get("t1")!.descriptionMd).toBe("typed");
    expect(e.current?.id).toBe("t2");

    commands.undo(); // the save is one step of its own (task.open is an effect, not a step)
    expect(engine.tasks.get("t1")!.descriptionMd).toBe("old");
    expect(commands.canUndo).toBe(false);
  });
});
