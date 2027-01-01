import { flushSync } from "svelte";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { EntityKind, Op, RejectCode } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { openPersistence } from "./persistence";
import type { ChangeBatch } from "./engine";
import { ackResult, connectSocket, deltaMsg, flush, makeEnv, until, type Env } from "../../../test/sync-harness";
import { list, mut, tag, task, taskTag, ts } from "../../../test/sync-fixtures";

// M5a (ADR 0016, spec §9): the trash in the snapshot, batch RESTORE / PURGE over the whole batch,
// the visible batch index.

const SHAPE = "attachment,calendar_account,entitlement,external_calendar,external_event,goal,goal_checkin,life_record,list,tag,task,task_tag,user_settings+trash";

let env: Env | undefined;

beforeEach(() => {
  resetUuidv7ForTest();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});
afterEach(async () => {
  await env?.engine.stop();
  env = undefined;
  vi.useRealTimers();
});

const gone = (batch: string) => ({ deletedAt: ts(1_000), trashBatchId: batch });
const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);

/** The workspace: list L (trashed, batch B) with t1..t3 (trashed with it), t9 (batch C), live t5. */
function trashSnapshot() {
  return {
    syncId: 5n,
    lists: [list("inbox"), list("L", gone("B"))],
    tasks: [
      task("t1", { listId: "L", ...gone("B") }),
      task("t2", { listId: "L", ...gone("B") }),
      task("t3", { listId: "L", parentTaskId: "t1", ...gone("B") }),
      task("t9", { listId: "inbox", ...gone("C") }),
      task("t5", { listId: "inbox" }),
    ],
    tags: [tag("g1", gone("G")), tag("g2")],
    taskTags: [taskTag("t5", "g1"), taskTag("t1", "g2")],
  };
}

async function boot(storage = new IDBFactory(), open = true) {
  env = makeEnv({ storage });
  env.srv.snapshot = trashSnapshot();
  await env.engine.start();
  const ws = open ? await connectSocket(env) : undefined;
  if (!open) await until(() => env!.engine.lists.has("L"), "bootstrap");
  return { engine: env.engine, ws: ws!, e: env };
}

const restore = (id: string, batch: string, entity = EntityKind.LIST) =>
  mut(uuidv7(), Op.RESTORE, id, { entity, trashBatchId: batch });
const purge = (id: string, batch: string, entity = EntityKind.LIST) =>
  mut(uuidv7(), Op.PURGE, id, { entity, trashBatchId: batch });

const rejectMsg = (m: Mutation) => ({
  msg: {
    case: "pushResult" as const,
    value: {
      workspaceId: "w",
      results: [{ clientMutId: m.clientMutId, result: { case: "reject" as const, value: { code: RejectCode.NOT_FOUND, message: "x" } } }],
    },
  },
});

const purgeChange = (syncId: bigint, entity: EntityKind, entityId: string, clientMutId = "") => ({
  syncId,
  entity,
  entityId,
  op: Op.PURGE,
  clientMutId,
});

const visibleTrash = (engine: Env["engine"]) => ({
  L: engine.lists.get("L")?.deletedAt !== undefined,
  t1: engine.tasks.get("t1")?.deletedAt !== undefined,
  t2: engine.tasks.get("t2")?.deletedAt !== undefined,
  t3: engine.tasks.get("t3")?.deletedAt !== undefined,
  t9: engine.tasks.get("t9")?.deletedAt !== undefined,
});

describe("snapshot shape", () => {
  it(`a bootstrap records "${SHAPE}"; a stored kind set without +trash re-bootstraps once`, async () => {
    const storage = new IDBFactory();
    const p = await openPersistence(storage);
    p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
    p.queue({ type: "putMeta", key: "kinds:w", value: "list,tag,task,task_tag,user_settings" });
    p.queue({ type: "putEntity", kind: "task", row: task("stale"), rev: 9n });
    await p.close();

    const { engine, e } = await boot(storage);
    expect(e.srv.requests).toEqual(["GET /sync/bootstrap"]);
    expect(engine.tasks.has("stale")).toBe(false);
    expect(engine.lists.get("L")?.deletedAt).toBeDefined(); // the trash came with the snapshot
    await engine.stop();
    expect((await (await openPersistence(storage)).load("w")).meta.get("kinds:w")).toBe(SHAPE);

    // The next start trusts the cursor: no second bootstrap.
    env = makeEnv({ storage });
    await env.engine.start();
    await connectSocket(env);
    expect(env.srv.requests).toEqual([]);
    expect(env.engine.trashBatches()).toEqual(["B", "C", "G"]);
  });
});

describe("batch RESTORE", () => {
  it("restores every confirmed row of the batch in one change batch; other batches untouched", async () => {
    const { engine } = await boot();
    const batches: ChangeBatch[] = [];
    engine.onChange((b) => batches.push(b));
    engine.mutate([restore("L", "B")]);
    expect(visibleTrash(engine)).toEqual({ L: false, t1: false, t2: false, t3: false, t9: true });
    expect(engine.tasks.get("t1")?.trashBatchId).toBe("");
    expect(batches).toHaveLength(1);
    expect(batches[0]!.list).toEqual(["L"]);
    expect([...batches[0]!.task].sort()).toEqual(["t1", "t2", "t3"]);
    expect(engine.tags.get("g1")?.deletedAt).toBeDefined();
  });

  it("a reject rolls the whole batch back in one change batch", async () => {
    const { engine, ws } = await boot();
    const m = restore("L", "B");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    const batches: ChangeBatch[] = [];
    engine.onChange((b) => batches.push(b));
    ws.receive(rejectMsg(m));
    await flush(2);
    expect(visibleTrash(engine)).toEqual({ L: true, t1: true, t2: true, t3: true, t9: true });
    expect(batches).toHaveLength(1);
    expect([...batches[0]!.task].sort()).toEqual(["t1", "t2", "t3"]);
  });

  it("a row restored by a delta meanwhile keeps the delta's state, also after a reject", async () => {
    const { engine, ws } = await boot();
    const m = restore("L", "B");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    // Elsewhere t2 was restored on its own (another batch's undo) and renamed.
    ws.receive(deltaMsg(5n, 6n, [{ syncId: 6n, entity: EntityKind.TASK, entityId: "t2", op: Op.RESTORE, row: { case: "task", value: task("t2", { listId: "L", title: "back" }) } }]));
    await flush(2);
    expect(engine.tasks.get("t2")).toMatchObject({ title: "back", deletedAt: undefined });
    ws.receive(rejectMsg(m));
    await flush(2);
    expect(visibleTrash(engine)).toEqual({ L: true, t1: true, t2: false, t3: true, t9: true });
    expect(engine.tasks.get("t2")?.title).toBe("back");
  });

  it("a row that joins the batch by a delta (the server's cascade) is restored with it", async () => {
    const { engine, ws } = await boot();
    engine.mutate([restore("L", "B")]);
    ws.receive(deltaMsg(5n, 6n, [{ syncId: 6n, entity: EntityKind.TASK, entityId: "t5", op: Op.DELETE, row: { case: "task", value: task("t5", { listId: "inbox", ...gone("B") }) } }]));
    await flush(2);
    expect(engine.tasks.get("t5")?.deletedAt).toBeUndefined();
  });

  it("the server's changes take over: acked, then the batch's restored rows arrive", async () => {
    const { engine, ws } = await boot();
    const m = restore("L", "B");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    ackResult(ws, 7n);
    await flush(2);
    expect(visibleTrash(engine).t1).toBe(false); // acked-awaiting-delta still overlays the batch
    const row = (id: string, over = {}) => ({ syncId: 7n, entity: EntityKind.TASK, entityId: id, op: Op.RESTORE, clientMutId: m.clientMutId, row: { case: "task" as const, value: task(id, { listId: "L", ...over }) } });
    ws.receive(deltaMsg(5n, 7n, [
      { syncId: 7n, entity: EntityKind.LIST, entityId: "L", op: Op.RESTORE, clientMutId: m.clientMutId, row: { case: "list", value: list("L") } },
      row("t1"),
      row("t2"),
      row("t3", { parentTaskId: "t1" }),
    ]));
    await flush(2);
    expect(visibleTrash(engine)).toEqual({ L: false, t1: false, t2: false, t3: false, t9: true });
    expect(engine.pending).toBe(0);
    expect(engine.trashBatches()).toEqual(["C", "G"]);
  });
});

describe("batch ops: change, ack and cursor orders", () => {
  const restoredRow = (syncId: bigint, id: string, cmid: string, over = {}) => ({
    syncId,
    entity: EntityKind.TASK,
    entityId: id,
    op: Op.RESTORE,
    clientMutId: cmid,
    row: { case: "task" as const, value: task(id, { listId: "L", ...over }) },
  });
  const restoredList = (syncId: bigint, cmid: string) => ({
    syncId,
    entity: EntityKind.LIST,
    entityId: "L",
    op: Op.RESTORE,
    clientMutId: cmid,
    row: { case: "list" as const, value: list("L") },
  });

  it("an acked batch RESTORE split over two catch-up pages keeps masking until the cursor reaches its ack", async () => {
    const { engine, ws } = await boot();
    const m = restore("L", "B");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    ackResult(ws, 9n); // the batch's last change
    await flush(2);
    // Page 1: the root and t1 (the root's change does not unmask an acked batch op).
    ws.receive(deltaMsg(5n, 7n, [restoredList(6n, m.clientMutId), restoredRow(7n, "t1", m.clientMutId)]));
    await flush(2);
    expect(visibleTrash(engine)).toEqual({ L: false, t1: false, t2: false, t3: false, t9: true });
    // Page 2: the rest; the cursor reaches the ack and the overlay ends.
    ws.receive(deltaMsg(7n, 9n, [restoredRow(8n, "t2", m.clientMutId), restoredRow(9n, "t3", m.clientMutId, { parentTaskId: "t1" })]));
    await flush(2);
    expect(visibleTrash(engine)).toEqual({ L: false, t1: false, t2: false, t3: false, t9: true });
    expect(engine.trashBatches()).toEqual(["C", "G"]);
    expect(engine.pending).toBe(0);
  });

  it("the batch's changes before its ack: the overlay ends with them and the ack changes nothing", async () => {
    const { engine, ws } = await boot();
    const m = purge("L", "B");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    ws.receive(deltaMsg(5n, 9n, [
      purgeChange(6n, EntityKind.TASK_TAG, "t1:g2", m.clientMutId),
      purgeChange(7n, EntityKind.TASK, "t3", m.clientMutId),
      purgeChange(8n, EntityKind.TASK, "t1", m.clientMutId),
      purgeChange(8n, EntityKind.TASK, "t2", m.clientMutId),
      purgeChange(9n, EntityKind.LIST, "L", m.clientMutId),
    ]));
    await flush(2);
    expect(engine.lists.has("L")).toBe(false);
    expect(engine.tasks.has("t1")).toBe(false);
    const batches: ChangeBatch[] = [];
    engine.onChange((b) => batches.push(b));
    ackResult(ws, 9n);
    await flush(2);
    expect(batches).toEqual([]);
    expect(engine.pending).toBe(0);
    expect(engine.tasks.has("t9")).toBe(true);
  });

  it("an ack at or below the cursor drops the overlay of the whole batch at once", async () => {
    const { engine, ws } = await boot();
    const m = restore("L", "B");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    // The cursor passes the ack's sync_id through a delta whose changes do not name the mutation
    // (here: the batch was restored and t2 re-trashed elsewhere), then the ack arrives.
    ws.receive(deltaMsg(5n, 8n, [
      restoredList(6n, ""),
      restoredRow(6n, "t1", ""),
      restoredRow(6n, "t3", "", { parentTaskId: "t1" }),
      { syncId: 8n, entity: EntityKind.TASK, entityId: "t2", op: Op.DELETE, row: { case: "task", value: task("t2", { listId: "L", ...gone("B2") }) } },
    ]));
    await flush(2);
    expect(visibleTrash(engine).t2).toBe(true); // another batch now: not a member of B
    ackResult(ws, 7n);
    await flush(2);
    expect(visibleTrash(engine)).toEqual({ L: false, t1: false, t2: true, t3: false, t9: true });
    expect(engine.trashBatches()).toEqual(["B2", "C", "G"]);
    expect(engine.pending).toBe(0);
  });

  it("several batch ops in one push result roll back together, each reject reported once", async () => {
    const { engine, ws } = await boot();
    const a = purge("L", "B");
    const b = purge("t9", "C", EntityKind.TASK);
    engine.mutate([a, b]);
    expect(engine.trashBatches()).toEqual(["G"]);
    await until(() => ws.pushes().length === 1);
    const seen: string[] = [];
    engine.onReject((r) => seen.push(`${r.mutation.id}:${engine.lists.has("L")}:${engine.tasks.has("t9")}`));
    ws.receive({
      msg: {
        case: "pushResult",
        value: {
          workspaceId: "w",
          results: [a, b].map((m) => ({ clientMutId: m.clientMutId, result: { case: "reject" as const, value: { code: RejectCode.NOT_FOUND, message: "x" } } })),
        },
      },
    });
    await flush(2);
    expect(seen).toEqual(["L:true:true", "t9:true:true"]);
    expect(engine.trashBatches()).toEqual(["B", "C", "G"]);
  });
});

describe("batch PURGE", () => {
  it("hides the batch's rows at once; the server's PURGE changes then remove them and the overlay ends", async () => {
    const { engine, ws } = await boot();
    const m = purge("L", "B");
    engine.mutate([m]);
    expect(engine.lists.has("L")).toBe(false);
    expect(["t1", "t2", "t3"].some((id) => engine.tasks.has(id))).toBe(false);
    expect(engine.tasks.has("t9")).toBe(true);
    expect(engine.trashBatches()).toEqual(["C", "G"]);
    await until(() => ws.pushes().length === 1);
    ackResult(ws, 9n);
    await flush(2);
    expect(engine.lists.has("L")).toBe(false);
    // Leaf first, links first, one change per row, each with our client_mut_id.
    ws.receive(deltaMsg(5n, 9n, [
      purgeChange(6n, EntityKind.TASK_TAG, "t1:g2", m.clientMutId),
      purgeChange(7n, EntityKind.TASK, "t3", m.clientMutId),
      purgeChange(8n, EntityKind.TASK, "t1", m.clientMutId),
      purgeChange(8n, EntityKind.TASK, "t2", m.clientMutId),
      purgeChange(9n, EntityKind.LIST, "L", m.clientMutId),
    ]));
    await flush(2);
    expect(engine.lists.has("L")).toBe(false);
    expect(engine.taskTags.has("t1:g2")).toBe(false);
    expect(engine.pending).toBe(0);
  });

  it("a reject brings the batch back", async () => {
    const { engine, ws } = await boot();
    const m = purge("L", "B");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    ws.receive(rejectMsg(m));
    await flush(2);
    expect(visibleTrash(engine)).toEqual({ L: true, t1: true, t2: true, t3: true, t9: true });
    expect(engine.trashBatches()).toEqual(["B", "C", "G"]);
  });

  it("a per-row PURGE (no batch id) still removes only its row", async () => {
    const { engine } = await boot();
    engine.mutate([mut(uuidv7(), Op.PURGE, "t2", { entity: EntityKind.TASK })]);
    expect(engine.tasks.has("t2")).toBe(false);
    expect(engine.tasks.has("t1")).toBe(true);
    expect(engine.lists.has("L")).toBe(true);
  });
});

describe("batch ops after a reload (outbox restored)", () => {
  it("a pending batch RESTORE and a pending batch PURGE overlay their batches at hydrate", async () => {
    const storage = new IDBFactory();
    const a = await boot(storage, false);
    a.engine.mutate([restore("L", "B"), purge("t9", "C", EntityKind.TASK)]);
    await a.engine.stop();
    env = makeEnv({ storage });
    await env.engine.start();
    expect(visibleTrash(env.engine)).toMatchObject({ L: false, t1: false, t2: false, t3: false });
    expect(env.engine.tasks.has("t9")).toBe(false);
    expect(env.engine.trashBatches()).toEqual(["G"]);
  });
});

describe("trashBatches / inBatch", () => {
  it("return the visible trash per batch", async () => {
    const { engine } = await boot();
    expect(engine.trashBatches()).toEqual(["B", "C", "G"]);
    const b = engine.inBatch("B");
    expect(ids(b.lists)).toEqual(["L"]);
    expect(ids(b.tasks)).toEqual(["t1", "t2", "t3"]);
    expect(ids(b.tags)).toEqual([]);
    expect(ids(engine.inBatch("G").tags)).toEqual(["g1"]);
    expect(engine.inBatch("nope")).toEqual({ lists: [], tasks: [], tags: [], goals: [], goalCheckins: [] });
  });

  it("re-run on a delete, an optimistic restore and a purge; not on an unrelated edit", async () => {
    const { engine } = await boot();
    const runs: { batches: string[]; inB: string[] }[] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        runs.push({ batches: [...engine.trashBatches()], inB: ids(engine.inBatch("B").tasks) });
      });
    });
    flushSync();
    expect(runs).toHaveLength(1);
    engine.mutate([mut(uuidv7(), Op.UPDATE, "t5", { task: { listId: "inbox", title: "edited" }, paths: ["title"] })]);
    flushSync();
    expect(runs).toHaveLength(1);
    engine.mutate([mut(uuidv7(), Op.DELETE, "t5", { trashBatchId: "D" })]);
    flushSync();
    expect(runs.at(-1)).toEqual({ batches: ["B", "C", "D", "G"], inB: ["t1", "t2", "t3"] });
    engine.mutate([restore("L", "B")]);
    flushSync();
    expect(runs.at(-1)).toEqual({ batches: ["C", "D", "G"], inB: [] });
    engine.mutate([purge("t9", "C", EntityKind.TASK)]);
    flushSync();
    expect(runs.at(-1)).toEqual({ batches: ["D", "G"], inB: [] });
    expect(runs).toHaveLength(4);
    stop();
  });
});
