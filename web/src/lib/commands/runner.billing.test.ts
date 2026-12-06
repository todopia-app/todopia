import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest } from "../core/id";
import { setWeekStart } from "../model/settings";
import { renameTask } from "../model/task";
import { createRegistry } from "./registry";
import { createCommands, type Commands } from "./runner.svelte";
import type { AnyCommand, CommandContext } from "./types";
import { fakeAccess, fakeContext, fakeEngine, type FakeContext, type FakeEngine } from "../../../test/commands-fixtures";
import { settings, task } from "../../../test/sync-fixtures";

// Billing spec §5.4 ("Commands refuse up front"): while the account cannot edit, the runner refuses every step that
// holds a mutation of a kind other than `user_settings` — nothing applied, no undo entry, the outcome "paywall" — and
// `billing.open` runs after the run. Stub commands with real ids stand in for a data step, a preference and an input.

const live = (ctx: CommandContext, id: string) => {
  const t = ctx.engine.tasks.get(id);
  return t !== undefined && !t.deletedAt ? t : undefined;
};

const paywall = vi.fn();

const stubs: AnyCommand[] = [
  {
    id: "task.rename",
    title: "Rename task",
    when: (ctx, a) => live(ctx, a.id) !== undefined,
    run: (ctx, a) => {
      ctx.ui.notify({ message: "Renamed", action: { label: "Undo", command: "app.undo" } });
      return { kind: "data", mutations: [renameTask(live(ctx, a.id)!, a.title)] };
    },
  },
  {
    id: "settings.weekStart",
    title: "Week start",
    run: (ctx, a) => ({ kind: "data", mutations: [setWeekStart(ctx.engine.settings.get("s1")!, a.day)!], undo: false }),
  },
  {
    id: "task.new",
    title: "New task",
    input: true,
    run: (ctx) => {
      ctx.ui.focus({ kind: "newTask" });
      return { kind: "effect" };
    },
  },
  {
    // An effect that mixes held ports (navigate, focus) with unheld ones (a scroll, a picker): `calendar.goToDate`'s shape.
    id: "calendar.goToDate",
    title: "Go to date",
    run: (ctx, a) => {
      ctx.ui.navigate({ name: "home" });
      ctx.ui.focus({ kind: "calendar" });
      if (a) ctx.calendar.scrollTo({ day: a.day });
      else void ctx.ui.pickDate({ title: "Go to date" });
      ctx.ui.notify({ message: "after" });
      return { kind: "effect" };
    },
  },
  {
    id: "billing.open",
    title: "Choose a plan…",
    run: () => {
      paywall();
      return { kind: "effect" };
    },
  },
];

let engine: FakeEngine;
let ctx: FakeContext;
let cmds: Commands;
const access = fakeAccess();

/** Lets the paywall's scheduled run (after the current run) happen. */
const settle = () => Promise.resolve();

beforeEach(() => {
  resetUuidv7ForTest();
  paywall.mockClear();
  access.current = { ...access.current, canEdit: true };
  engine = fakeEngine({ tasks: [task("t1", { title: "old" })], settings: [settings("s1", "u1", { weekStart: 1 })] });
  ctx = fakeContext(engine, { access });
  cmds = createCommands(ctx, createRegistry(stubs), { apple: true });
});
afterEach(() => cmds.dispose());

const expire = () => (access.current = { ...access.current, canEdit: false });

describe("the runner without access (billing spec §5.4)", () => {
  it("refusesDataMutationWhenExpired", async () => {
    expire();
    expect(cmds.run("task.rename", { id: "t1", title: "new" })).toBe("paywall");
    expect(engine.calls).toHaveLength(0);
    expect(engine.tasks.get("t1")?.title).toBe("old");
    expect(cmds.canUndo).toBe(false);
    // The step's own notice ("Renamed · Undo") is not shown for a step that never happened.
    expect(ctx.ui.notify).not.toHaveBeenCalled();
    // `billing.open` runs after the run, not inside it (ADR 0005).
    expect(paywall).not.toHaveBeenCalled();
    await settle();
    expect(paywall).toHaveBeenCalledTimes(1);
  });

  it("runSaved applies an editor's save of text typed before the end, without the paywall", async () => {
    expire();
    expect(cmds.runSaved("task.rename", { id: "t1", title: "new" })).toBe("ran");
    expect(engine.calls).toHaveLength(1);
    expect(engine.tasks.get("t1")?.title).toBe("new");
    // One ordinary step: its notice shows and it undoes once access returns.
    expect(cmds.canUndo).toBe(true);
    await settle();
    expect(paywall).not.toHaveBeenCalled();
    // Only that call: a plain run is still refused.
    expect(cmds.run("task.rename", { id: "t1", title: "newer" })).toBe("paywall");
    expect(engine.tasks.get("t1")?.title).toBe("new");
  });

  it("allowsSettingsWhenExpired", async () => {
    expire();
    expect(cmds.run("settings.weekStart", { day: 7 })).toBe("ran");
    expect(engine.calls).toHaveLength(1);
    expect(engine.settings.get("s1")?.weekStart).toBe(7);
    await settle();
    expect(paywall).not.toHaveBeenCalled();
  });

  it("undoRefusedWhenExpired", async () => {
    expect(cmds.run("task.rename", { id: "t1", title: "new" })).toBe("ran");
    expect(engine.calls).toHaveLength(1);
    expire();
    cmds.undo();
    expect(engine.calls).toHaveLength(1);
    expect(engine.tasks.get("t1")?.title).toBe("new");
    expect(cmds.canUndo).toBe(true);
    expect(cmds.canRedo).toBe(false);
    await settle();
    expect(paywall).toHaveBeenCalledTimes(1);
    // Access back: the same entry undoes.
    access.current = { ...access.current, canEdit: true };
    cmds.undo();
    expect(engine.tasks.get("t1")?.title).toBe("old");
  });

  it("refuses an input command before its run: no input opens, the paywall does", async () => {
    expire();
    expect(cmds.available("task.new")).toBe(true);
    expect(cmds.canEdit).toBe(false);
    expect(cmds.run("task.new")).toBe("paywall");
    expect(ctx.ui.focus).not.toHaveBeenCalled();
    await settle();
    expect(paywall).toHaveBeenCalledTimes(1);
  });

  it("runs everything as before while access lasts", async () => {
    expect(cmds.canEdit).toBe(true);
    expect(cmds.run("task.new")).toBe("ran");
    expect(ctx.ui.focus).toHaveBeenCalledWith({ kind: "newTask" });
    expect(cmds.run("task.rename", { id: "t1", title: "new" })).toBe("ran");
    expect(ctx.ui.notify).toHaveBeenCalledTimes(1);
    await settle();
    expect(paywall).not.toHaveBeenCalled();
  });

  it("keeps the order of an effect's side effects: held ports play before a scroll or a picker", async () => {
    expire();
    const order: string[] = [];
    ctx.ui.navigate.mockImplementation(() => void order.push("navigate"));
    ctx.ui.focus.mockImplementation(() => void order.push("focus"));
    ctx.ui.notify.mockImplementation(() => void order.push("notify"));
    ctx.ui.pickDate.mockImplementation(() => (order.push("pickDate"), Promise.resolve(undefined)));
    const scrollTo = vi.spyOn(ctx.calendar, "scrollTo").mockImplementation(() => void order.push("scrollTo"));
    expect(cmds.run("calendar.goToDate", { day: 20_000 })).toBe("ran");
    expect(order).toEqual(["navigate", "focus", "scrollTo", "notify"]);
    order.length = 0;
    expect(cmds.run("calendar.goToDate")).toBe("ran");
    expect(order).toEqual(["navigate", "focus", "pickDate", "notify"]);
    scrollTo.mockRestore();
    await settle();
    expect(paywall).not.toHaveBeenCalled();
  });

  it("opens the paywall once for refusals in one turn", async () => {
    expire();
    cmds.run("task.rename", { id: "t1", title: "a" });
    cmds.run("task.new");
    await settle();
    expect(paywall).toHaveBeenCalledTimes(1);
  });
});
