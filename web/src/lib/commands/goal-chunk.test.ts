import { afterEach, describe, expect, it, vi } from "vitest";
import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { goal, goalCheckin, list, task } from "../../../test/sync-fixtures";

// The goal commands' step loader (goals spec §8), the list set pattern: unloaded until the module has landed,
// memoised, a failed import forgotten so the next call retries; and a goal command run before it has landed is an
// effect that loads it and runs the command again: still one command and one undo step.

afterEach(() => {
  vi.doUnmock("./goal-step");
  vi.resetModules();
});

type Loader = { loadGoalStep(): Promise<unknown>; loadedGoalStep(): unknown };
async function fresh(factory: () => unknown): Promise<Loader> {
  vi.resetModules();
  vi.doMock("./goal-step", factory as () => object);
  return import("./goal-chunk");
}

/** The real runner over fresh modules, the step not loaded yet. */
async function unloaded(o: Parameters<typeof fakeEngine>[0]) {
  vi.resetModules();
  const { createCommands } = await import("./runner.svelte");
  const { createRegistry } = await import("./registry");
  const { commandDefs } = await import("./defs");
  const { loadedGoalStep } = await import("./goal-chunk");
  const engine = fakeEngine({ lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "A" })], ...o });
  const ctx = fakeContext(engine, { inboxId: () => "inbox" });
  return { engine, loadedGoalStep, cmds: createCommands(ctx, createRegistry(commandDefs), { apple: false }) };
}

describe("goal step loader", () => {
  it("unloaded, then the module, memoised", async () => {
    const factory = vi.fn(() => ({ steps: "step" }));
    const l = await fresh(factory);
    expect(l.loadedGoalStep()).toBeUndefined();
    const [a, b] = [l.loadGoalStep(), l.loadGoalStep()];
    expect(a).toBe(b);
    const m = await a;
    expect(l.loadedGoalStep()).toBe(m);
    await l.loadGoalStep();
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed import, so the next call retries", async () => {
    let fail = true;
    const l = await fresh(() => {
      if (fail) throw new Error("offline");
      return { steps: "step" };
    });
    await expect(l.loadGoalStep()).rejects.toThrow();
    expect(l.loadedGoalStep()).toBeUndefined();
    fail = false;
    await expect(l.loadGoalStep()).resolves.toBeDefined();
    expect(l.loadedGoalStep()).toBeDefined();
  });

  it("the real module is the goal commands' step", async () => {
    vi.resetModules();
    const l = await import("./goal-chunk");
    const m = await l.loadGoalStep();
    expect(Object.keys(m.steps).sort()).toEqual(["goal.create", "goal.delete", "goal.deleteCheckin", "goal.edit", "goal.editCheckin", "goal.log", "goal.press", "goal.reorder", "list.applyGoal", "list.setGoal", "task.orderStep", "task.setGoal"]);
  });

  it("before the chunk lands, goal.log is an effect that loads it and logs: one undo step", async () => {
    const f = await unloaded({ goals: [goal("g1")] });
    expect(f.loadedGoalStep()).toBeUndefined();
    // Titles and `when` answer at once: the shell's.
    expect(f.cmds.available("goal.log", { goalId: "g1", value: 5 })).toBe(true);
    const r = f.cmds.run("goal.log", { goalId: "g1", value: 5.678 });
    expect(r).toBeInstanceOf(Promise);
    expect(f.engine.calls).toHaveLength(0);
    expect(await r).toEqual({ ok: true });
    expect(f.loadedGoalStep()).toBeDefined();
    expect([...f.engine.checkins.values()].map((c) => c.value)).toEqual([5.68]);
    f.cmds.undo();
    expect(f.engine.checkins.size).toBe(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("before the chunk lands, goal.deleteCheckin is an effect that purges the day: one undo step brings it back", async () => {
    const f = await unloaded({ goals: [goal("g1")], goalCheckins: [goalCheckin("c1", "g1", { date: "2026-12-05", value: 3 })] });
    expect(await f.cmds.run("goal.deleteCheckin", { id: "c1" })).toEqual({ ok: true });
    expect(f.engine.checkins.size).toBe(0);
    f.cmds.undo();
    expect([...f.engine.checkins.keys()]).toEqual(["c1"]);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("before the chunk lands, task.setGoal is an effect that links the tasks: one undo step", async () => {
    const f = await unloaded({ goals: [goal("g1")], tasks: [task("t1"), task("t2")] });
    expect(await f.cmds.run("task.setGoal", { taskIds: ["t1", "t2"], goalId: "g1" })).toEqual({ ok: true });
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.tasks.get("t1")?.goalId).toBe("g1");
    f.cmds.undo();
    expect(f.engine.tasks.get("t2")?.goalId).toBe("");
    expect(f.cmds.canUndo).toBe(false);
  });

  it("a goal deleted while the chunk loads is unavailable then: nothing is written", async () => {
    const f = await unloaded({ goals: [goal("g1")] });
    const r = f.cmds.run("goal.delete", { id: "g1" });
    f.engine.goalRows.delete("g1");
    expect(await r).toEqual({ ok: false, error: "cancelled" });
    expect(f.engine.calls).toHaveLength(0);
  });
});
