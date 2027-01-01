import { beforeEach, describe, expect, it, vi } from "vitest";
import { ListKind, Plan } from "../../core/pb/todopia/sync/v1/entities_pb";
import { resetUuidv7ForTest } from "../../core/id";
import { loadDuplicate } from "../duplicate-chunk";
import { createCommands } from "../runner.svelte";
import { createRegistry } from "../registry";
import { commandDefs } from ".";
import type { CommandContext } from "../types";
import { fakeAccess, fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { list, repeating, settings, task } from "../../../../test/sync-fixtures";

// The billing commands and the refusal of the real definitions without access (billing spec §5.4).

const INBOX = "inbox";

function setup(access = fakeAccess(), demo = false) {
  const engine = fakeEngine({
    lists: [list(INBOX, { kind: ListKind.INBOX, sortKey: "A" })],
    tasks: [task("t1", { listId: INBOX, title: "old" }), repeating("r1", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { listId: INBOX, sortKey: "b" })],
    settings: [settings("s1", "u1", { weekStart: 1 })],
  });
  const ctx = fakeContext(engine, {
    inboxId: () => INBOX,
    account: { account: { userId: "u1" }, engine } as unknown as CommandContext["account"],
    access,
    demo,
  });
  const cmds = createCommands(ctx, createRegistry(commandDefs), { apple: false });
  return { engine, ctx, cmds, access };
}

beforeEach(() => resetUuidv7ForTest());

describe("billing commands (billing spec §5.4)", () => {
  it("are hidden with billing off: no row, or UNLIMITED (self-host, the demo)", () => {
    const off = setup();
    expect(off.cmds.available("billing.open")).toBe(false);
    const unlimited = setup(fakeAccess({ plan: Plan.UNLIMITED, billing: false }));
    expect(unlimited.cmds.available("billing.open")).toBe(false);
  });

  it("billing.open is 'Choose a plan…' with billing on", () => {
    const trial = setup(fakeAccess({ plan: Plan.TRIAL, billing: true }));
    expect(trial.cmds.title("billing.open")).toBe("Choose a plan…");
    expect(trial.cmds.available("billing.open")).toBe(true);
    expect(trial.cmds.available("billing.open", { plan: "lifetime" })).toBe(true);
  });

  it("billing.open opens the paywall, on a plan's checkout when one is named", () => {
    const f = setup(fakeAccess({ plan: Plan.TRIAL, billing: true }));
    expect(f.cmds.run("billing.open")).toBe("ran");
    expect(f.ctx.ui.openPaywall).toHaveBeenLastCalledWith(undefined);
    expect(f.cmds.run("billing.open", { plan: "lifetime" })).toBe("ran");
    expect(f.ctx.ui.openPaywall).toHaveBeenLastCalledWith("lifetime");
    expect(f.cmds.run("billing.open", { plan: "year-pass" })).toBe("ran");
    expect(f.ctx.ui.openPaywall).toHaveBeenLastCalledWith("year-pass");
    expect(f.ctx.ui.navigate).not.toHaveBeenCalled();
  });

  it("billing.upgrade is the Chill level's alone and opens the Lifetime; no calendar connects there (ADR 0110)", () => {
    const chill = setup(fakeAccess({ plan: Plan.CHILL, billing: true, level: "chill" }));
    (chill.ctx.account.account as { workspaceId?: string }).workspaceId = "w1";
    expect(chill.cmds.run("billing.upgrade")).toBe("ran");
    expect(chill.ctx.ui.openPaywall).toHaveBeenLastCalledWith("lifetime");
    expect(chill.cmds.available("calendars.connect", { provider: "google" })).toBe(false);
    const year = setup(fakeAccess({ plan: Plan.YEAR_PASS, billing: true }));
    (year.ctx.account.account as { workspaceId?: string }).workspaceId = "w1";
    expect(year.cmds.available("billing.upgrade")).toBe(false);
    expect(year.cmds.available("calendars.connect", { provider: "google" })).toBe(true);
  });

  it("billing.offer is a running trial's only, and internal", () => {
    const trial = setup(fakeAccess({ plan: Plan.TRIAL, billing: true }));
    expect(trial.cmds.meta("billing.offer").internal).toBe(true);
    expect(trial.cmds.run("billing.offer")).toBe("ran");
    expect(trial.ctx.ui.offerLifetime).toHaveBeenCalledTimes(1);
    for (const access of [{ plan: Plan.LIFETIME, billing: true }, { plan: Plan.YEAR_PASS, billing: true }, { plan: Plan.TRIAL, billing: true, canEdit: false }, { plan: Plan.UNLIMITED, billing: false }])
      expect(setup(fakeAccess(access)).cmds.available("billing.offer")).toBe(false);
  });

  it("billing.open needs the server: off in the demo", () => {
    const demo = setup(fakeAccess({ plan: Plan.TRIAL, billing: true }), true);
    expect(demo.cmds.available("billing.open")).toBe(false);
  });

  it("data.export is 'Export data', every account's: billing off, expired, the demo", () => {
    expect(setup().cmds.title("data.export")).toBe("Export data");
    expect(setup().cmds.available("data.export")).toBe(true);
    expect(setup(fakeAccess({ plan: Plan.TRIAL, billing: true, canEdit: false })).cmds.available("data.export")).toBe(true);
    expect(setup(fakeAccess(), true).cmds.available("data.export")).toBe(true);
    expect(setup().cmds.meta("data.export").internal).toBeFalsy();
  });
});

describe("the definitions without access (billing spec §5.4)", () => {
  const expired = () => setup(fakeAccess({ plan: Plan.TRIAL, billing: true, canEdit: false }));

  it("task.new opens no draft and runs billing.open after the run", async () => {
    const f = expired();
    expect(f.cmds.available("task.new")).toBe(true);
    expect(f.cmds.run("task.new")).toBe("paywall");
    expect(f.ctx.ui.focus).not.toHaveBeenCalled();
    expect(f.ctx.ui.openPaywall).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(f.ctx.ui.openPaywall).toHaveBeenCalledTimes(1); // billing.open ran
  });

  it("every input command is refused up front", () => {
    const f = expired();
    expect(f.cmds.run("task.newSubtask", { id: "t1" })).toBe("paywall");
    expect(f.cmds.run("task.startRename", { id: "t1" })).toBe("paywall");
    expect(f.cmds.run("list.new", {})).toBe("paywall");
    expect(f.cmds.run("calendar.newTask")).toBe("paywall");
    expect(f.ctx.ui.focus).not.toHaveBeenCalled();
  });

  it("pickers and questions before a data change are refused up front: nothing opens, nothing is asked", () => {
    const f = expired();
    expect(f.cmds.run("task.pickCover", { id: "t1" })).toBe("paywall");
    expect(f.cmds.run("list.pickCover", { id: INBOX })).toBe("paywall");
    expect(f.cmds.run("task.pickList", { id: "t1" })).toBe("paywall");
    expect(f.ctx.ui.pickListCover).not.toHaveBeenCalled();
    expect(f.ctx.ui.pickList).not.toHaveBeenCalled();
    // A repeating task's delete asks which occurrences: not without access.
    expect(f.cmds.available("task.delete", { id: "r1" })).toBe(true);
    expect(f.cmds.run("task.delete", { id: "r1" })).toBe("paywall");
    expect(f.ctx.ui.ask).not.toHaveBeenCalled();
    expect(f.engine.calls).toHaveLength(0);
  });

  it("an image in the description takes no resize without access", () => {
    const f = expired();
    const image = { setSize: vi.fn() };
    f.ctx.ui.selectedImage.mockReturnValue(image);
    expect(f.cmds.available("attachment.setSize", { size: "small" })).toBe(false);
    const can = setup();
    can.ctx.ui.selectedImage.mockReturnValue(image);
    expect(can.cmds.available("attachment.setSize", { size: "small" })).toBe(true);
  });

  it("task.create and task.rename change nothing; a preference still applies", () => {
    const f = expired();
    expect(f.cmds.run("task.create", { title: "new" })).toBe("paywall");
    expect(f.cmds.run("task.rename", { id: "t1", title: "new" })).toBe("paywall");
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("settings.weekStart", { day: 7 })).toBe("ran");
    expect(f.engine.settings.get("s1")?.weekStart).toBe(7);
  });

  it("a refused duplicate leaves the selection and the editor as they were (its reads play no held call)", async () => {
    await loadDuplicate();
    const f = expired();
    f.ctx.ui.select({ id: "t1" });
    f.ctx.ui.openEditor({ id: "t1", mode: "compact" });
    const before = f.ctx.ui.selection();
    vi.mocked(f.ctx.ui.select).mockClear();
    vi.mocked(f.ctx.ui.openEditor).mockClear();
    // An effect: its data step (task.copy) is refused after the copy chunk's microtask.
    expect(await f.cmds.run("task.duplicate", { id: "t1" })).toEqual({ ok: false, error: "cancelled" });
    expect(f.ctx.ui.select).not.toHaveBeenCalled();
    expect(f.ctx.ui.openEditor).not.toHaveBeenCalled();
    expect(f.ctx.ui.notify).not.toHaveBeenCalled();
    expect(f.ctx.ui.selection()).toEqual(before);
    expect(f.ctx.ui.editor()?.id).toBe("t1");
    expect(f.engine.calls).toHaveLength(0);
  });

  it("completing a task shows no completion moment and no notice", () => {
    const f = expired();
    expect(f.cmds.run("task.toggleDone", { id: "t1" })).toBe("paywall");
    expect(f.ctx.ui.completed).not.toHaveBeenCalled();
    expect(f.ctx.ui.notify).not.toHaveBeenCalled();
    expect(f.engine.calls).toHaveLength(0);
  });
});
