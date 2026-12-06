import { afterEach, describe, expect, it, vi } from "vitest";
import { EntityKind, ListKind, Op, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { list, repeating, tag, task, taskTag, ts } from "../../../test/sync-fixtures";

// A command that links a tag before UUIDv5's lazy chunk has landed (shell budget; `app` preloads it at idle): `when`
// and titles stay synchronous, the run writes nothing and is an effect that awaits the chunk and runs the command
// again: still one command and one undo step. The other suites run with the chunk loaded (`test/setup-uuid5.ts`).

afterEach(() => {
  vi.doUnmock("../core/uuid5");
  vi.resetModules();
});

const U = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [TA, DATED, GA, GB, SERIES] = [U(1), U(2), U(11), U(12), U(21)];
const MON = Date.parse("2026-11-16T00:00:00Z") / 86_400_000;
const INBOX = "inbox";
const lists = () => [list(INBOX, { kind: ListKind.INBOX, sortKey: "A" })];

async function fresh() {
  vi.resetModules();
  const { createCommands } = await import("./runner.svelte");
  const { createRegistry } = await import("./registry");
  const { commandDefs } = await import("./defs");
  const { loadedUuid5 } = await import("../core/uuid5-chunk");
  const engine = fakeEngine({
    lists: lists(),
    tasks: [
      task(TA, { listId: INBOX, sortKey: "a", createdAt: ts(1) }),
      task(DATED, { listId: INBOX, sortKey: "b", createdAt: ts(1), scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" }),
      repeating(SERIES, "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { listId: INBOX, sortKey: "m" }),
    ],
    tags: [tag(GA, { name: "one" }), tag(GB, { name: "two" })],
    taskTags: [taskTag(SERIES, GB)],
  });
  const ctx = fakeContext(engine, { inboxId: () => INBOX });
  const cmds = createCommands(ctx, createRegistry(commandDefs), { apple: false });
  return { engine, ctx, cmds, loadedUuid5 };
}

describe("tag links before the UUIDv5 chunk lands", () => {
  it("task.addTag: available at once, then an effect that loads the chunk and runs again: one undo step", async () => {
    const f = await fresh();
    expect(f.loadedUuid5()).toBeUndefined();
    expect(f.cmds.available("task.addTag", { id: TA, tagId: GA })).toBe(true);
    const r = f.cmds.run("task.addTag", { id: TA, tagId: GA });
    expect(r).toBeInstanceOf(Promise);
    expect(f.engine.calls).toHaveLength(0);
    expect(await r).toEqual({ ok: true });
    expect(f.loadedUuid5()).toBeDefined();
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]).toHaveLength(1);
    expect(f.engine.calls[0]![0]).toMatchObject({ entity: EntityKind.TASK_TAG, op: Op.CREATE });
    expect(f.engine.tagsOf(TA).map((l) => l.tagId)).toEqual([GA]);
    f.cmds.undo();
    expect(f.engine.tagsOf(TA)).toEqual([]);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("task.addTag by a new name: the tag and its link in one step", async () => {
    const f = await fresh();
    expect(await f.cmds.run("task.addTag", { id: TA, name: "fresh" })).toEqual({ ok: true });
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]!.map((m) => m.entity)).toEqual([EntityKind.TAG, EntityKind.TASK_TAG]);
  });

  it("completing a repeating task that has a tag: its copy's link is built after the chunk", async () => {
    const f = await fresh();
    expect(f.cmds.available("task.toggleDone", { id: SERIES })).toBe(true);
    const r = f.cmds.run("task.toggleDone", { id: SERIES });
    expect(r).toBeInstanceOf(Promise);
    expect(f.engine.calls).toHaveLength(0);
    // Its side effects wait for the rerun and fire exactly once.
    expect(f.ctx.ui.completed).not.toHaveBeenCalled();
    expect(f.ctx.ui.notify).not.toHaveBeenCalled();
    expect(await r).toEqual({ ok: true });
    expect(f.ctx.ui.completed).toHaveBeenCalledTimes(1);
    expect(f.ctx.ui.notify).toHaveBeenCalledTimes(1);
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]!.filter((m) => m.entity === EntityKind.TASK_TAG && m.op === Op.CREATE)).toHaveLength(1);
    f.cmds.undo();
    expect(f.cmds.canUndo).toBe(false);
  });

  it("task.headerMove of a tagged series' occurrence to another day: available at once, the copy and its link after the chunk", async () => {
    const f = await fresh();
    const a = { id: SERIES, day: MON, after: null, session: "s", occurrence: "2026-11-23", schedule: { kind: "allDay" as const, start: "2026-11-16", end: "2026-11-16" } };
    expect(f.cmds.available("task.headerMove", a)).toBe(true);
    const r = f.cmds.run("task.headerMove", a);
    expect(r).toBeInstanceOf(Promise);
    expect(f.engine.calls).toHaveLength(0);
    expect(await r).toEqual({ ok: true });
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]!.filter((m) => m.entity === EntityKind.TASK_TAG && m.op === Op.CREATE)).toHaveLength(1);
  });

  it("task.unscheduleTo onto a Tag group: available at once, the link after the chunk, one step", async () => {
    const f = await fresh();
    const a = { id: DATED, to: { kind: "task-retag" as const, from: null, to: GA } };
    expect(f.cmds.available("task.unscheduleTo", a)).toBe(true);
    const r = f.cmds.run("task.unscheduleTo", a);
    expect(r).toBeInstanceOf(Promise);
    expect(f.engine.calls).toHaveLength(0);
    expect(await r).toEqual({ ok: true });
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.tagsOf(DATED).map((l) => l.tagId)).toEqual([GA]);
    f.cmds.undo();
    expect(f.engine.tagsOf(DATED)).toEqual([]);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("a failed load writes nothing and resolves cancelled; the next run retries", async () => {
    vi.resetModules();
    let fail = true;
    vi.doMock("../core/uuid5", () => {
      if (fail) throw new Error("offline");
      return { uuidv5: () => "00000000-0000-5000-8000-000000000000" };
    });
    const { createCommands } = await import("./runner.svelte");
    const { createRegistry } = await import("./registry");
    const { commandDefs } = await import("./defs");
    const engine = fakeEngine({ lists: lists(), tasks: [task(TA, { listId: INBOX, sortKey: "a", createdAt: ts(1) })], tags: [tag(GA, { name: "one" })] });
    const cmds = createCommands(fakeContext(engine, { inboxId: () => INBOX }), createRegistry(commandDefs), { apple: false });
    expect(await cmds.run("task.addTag", { id: TA, tagId: GA })).toEqual({ ok: false, error: "cancelled" });
    expect(engine.calls).toHaveLength(0);
    fail = false;
    expect(await cmds.run("task.addTag", { id: TA, tagId: GA })).toEqual({ ok: true });
    expect(engine.calls).toHaveLength(1);
  });
});
