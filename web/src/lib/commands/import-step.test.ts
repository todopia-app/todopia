import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImportClient, ImportResult, UndoResult } from "../imports/client";
import { undoStep } from "./import-step";
import type { CommandContext } from "./types";

// The undo of an import (TickTick import spec §5.7): ask with the numbers, call the server, tell the result.

const ARGS = { runId: "r1", counts: { tasks: 15, lists: 2, tags: 1 } };

function setup(over: { workspaceId?: string | undefined; confirm?: boolean; result?: ImportResult<UndoResult> } = {}) {
  const undo = vi.fn<ImportClient["undo"]>(async () => over.result ?? { ok: true, value: { tasks: 15, lists: 2, tags: 1, kept: 0, purged_from_trash: 0 } });
  const client = { undo } as unknown as ImportClient;
  const ui = { confirm: vi.fn(async () => over.confirm ?? true), notify: vi.fn() };
  const ctx = { account: { account: "workspaceId" in over && over.workspaceId === undefined ? undefined : { workspaceId: over.workspaceId ?? "w1" } }, ui } as unknown as CommandContext;
  return { ctx, client, undo, ui };
}

afterEach(() => vi.unstubAllGlobals());

describe("undoStep", () => {
  it("asks the owner's question with the run's numbers, in a danger confirm", async () => {
    const f = setup();
    await undoStep(f.ctx, ARGS, f.client);
    expect(f.ui.confirm).toHaveBeenCalledWith({
      title: "Delete what this import created?",
      body: "15 tasks, 2 lists and 1 tag will be deleted for good. Tasks you added to them since are kept.",
      confirmLabel: "Delete for good",
      danger: true,
    });
  });

  it("a cancel calls nothing and says nothing", async () => {
    const f = setup({ confirm: false });
    expect(await undoStep(f.ctx, ARGS, f.client)).toEqual({ ok: false, error: "cancelled" });
    expect(f.undo).not.toHaveBeenCalled();
    expect(f.ui.notify).not.toHaveBeenCalled();
  });

  it("a confirm calls undo for the workspace's run and notices the result", async () => {
    const f = setup({ result: { ok: true, value: { tasks: 15, lists: 2, tags: 1, kept: 2, purged_from_trash: 3 } } });
    expect(await undoStep(f.ctx, ARGS, f.client)).toEqual({ ok: true });
    expect(f.undo).toHaveBeenCalledWith("w1", "r1");
    expect(f.ui.notify).toHaveBeenCalledWith({
      message: "Import undone: 15 tasks, 2 lists and 1 tag deleted for good. 3 of your items already in the Trash were deleted with them. 2 of your tasks were kept.",
    });
  });

  it("a failure is an error notice with its sentence, and a failed outcome", async () => {
    const f = setup({ result: { ok: false, code: "already_undone" } });
    expect(await undoStep(f.ctx, ARGS, f.client)).toEqual({ ok: false, error: "unavailable" });
    expect(f.ui.notify).toHaveBeenCalledWith({ tone: "error", message: "This import was already undone." });
    const g = setup({ result: { ok: false, code: "offline" } });
    await undoStep(g.ctx, ARGS, g.client);
    expect(g.ui.notify).toHaveBeenCalledWith({ tone: "error", message: "Could not reach the server — try again." });
  });

  it("without an account (signed out meanwhile) asks nothing", async () => {
    const f = setup({ workspaceId: undefined });
    expect(await undoStep(f.ctx, ARGS, f.client)).toEqual({ ok: false, error: "unavailable" });
    expect(f.ui.confirm).not.toHaveBeenCalled();
  });

  it("by default calls the server over fetch with the session cookie", async () => {
    const fetchStub = vi.fn(async () => new Response(JSON.stringify({ tasks: 1, lists: 0, tags: 0, kept: 0, purged_from_trash: 0 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchStub);
    const f = setup();
    expect(await undoStep(f.ctx, ARGS)).toEqual({ ok: true });
    expect(fetchStub).toHaveBeenCalledWith("/api/import/runs/r1/undo?ws=w1", expect.objectContaining({ method: "POST", credentials: "same-origin" }));
  });
});
