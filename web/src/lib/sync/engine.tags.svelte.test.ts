import { create as createMsg } from "@bufbuild/protobuf";
import { flushSync } from "svelte";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { EntityKind, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import { openPersistence } from "./persistence";
import { ackResult, connectSocket, deltaMsg, flush, makeEnv, until, type Env } from "../../../test/sync-harness";
import { list, mut, tag, task, taskTag, ts } from "../../../test/sync-fixtures";

// M2c: the tag and task_tag kinds (spec §4, ADR 0007).

const KINDS = "attachment,calendar_account,entitlement,external_calendar,external_event,goal,goal_checkin,life_record,list,tag,task,task_tag,user_settings+trash"; // meta `kinds:<ws>`: the kind set + the snapshot shape (ADR 0016)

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

const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);

const linkChange = (syncId: bigint, taskId: string, tagId: string, clientMutId = "") => ({
  syncId,
  entity: EntityKind.TASK_TAG,
  entityId: `${taskId}:${tagId}`,
  op: Op.CREATE,
  clientMutId,
  row: { case: "taskTag" as const, value: taskTag(taskId, tagId) },
});
const purgeChange = (syncId: bigint, entity: EntityKind, entityId: string, clientMutId = "") => ({
  syncId,
  entity,
  entityId,
  op: Op.PURGE,
  clientMutId,
});

async function boot(storage = new IDBFactory()) {
  env = makeEnv({ storage });
  env.srv.snapshot = {
    syncId: 5n,
    lists: [list("l1")],
    tasks: [task("t1"), task("t2"), task("t3")],
    tags: [tag("g1", { name: "work" }), tag("g2", { name: "home" })],
    taskTags: [taskTag("t1", "g1"), taskTag("t1", "g2"), taskTag("t2", "g1")],
  };
  await env.engine.start();
  const ws = await connectSocket(env);
  return { engine: env.engine, ws, e: env };
}

describe("tags and links", () => {
  it("bootstrap fills tags and links, readable through the indexes", async () => {
    const { engine } = await boot();
    expect([...engine.tags.keys()].sort()).toEqual(["g1", "g2"]);
    expect(engine.tags.get("g1")?.name).toBe("work");
    expect([...engine.taskTags.keys()].sort()).toEqual(["t1:g1", "t1:g2", "t2:g1"]);
    expect(ids(engine.tagsOf("t1"))).toEqual(["t1:g1", "t1:g2"]);
    expect(ids(engine.tagsOf("t3"))).toEqual([]);
    expect(ids(engine.taggedWith("g1"))).toEqual(["t1:g1", "t2:g1"]);
    expect(ids(engine.taggedWith("nope"))).toEqual([]);
  });

  it("a delta with a link CREATE and a link PURGE updates tagsOf and taggedWith reactively", async () => {
    const { engine, ws } = await boot();
    const seen: { of: string[]; with: string[] }[] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push({ of: ids(engine.tagsOf("t3")), with: ids(engine.taggedWith("g2")) });
      });
    });
    flushSync();
    expect(seen.at(-1)).toEqual({ of: [], with: ["t1:g2"] });

    ws.receive(deltaMsg(5n, 6n, [linkChange(6n, "t3", "g2")]));
    await flush(1);
    flushSync();
    expect(seen.at(-1)).toEqual({ of: ["t3:g2"], with: ["t1:g2", "t3:g2"] });

    ws.receive(deltaMsg(6n, 7n, [purgeChange(7n, EntityKind.TASK_TAG, "t1:g2")]));
    await flush(1);
    flushSync();
    expect(seen.at(-1)).toEqual({ of: ["t3:g2"], with: ["t3:g2"] });
    expect(engine.taskTags.has("t1:g2")).toBe(false);
    stop();
  });

  it("a task PURGE cascade (one PURGE change per link, then the task) removes its links", async () => {
    const { engine, ws, e } = await boot();
    const m = mut(uuidv7(), Op.PURGE, "t1");
    engine.mutate([m]);
    // A pending local PURGE does not remove the links: selectors hide them, the server's
    // cascade removes them.
    expect(engine.tasks.has("t1")).toBe(false);
    expect(ids(engine.tagsOf("t1"))).toEqual(["t1:g1", "t1:g2"]);
    await until(() => ws.pushes().length === 1);

    ws.receive(
      deltaMsg(5n, 8n, [
        purgeChange(6n, EntityKind.TASK_TAG, "t1:g1", m.clientMutId),
        purgeChange(7n, EntityKind.TASK_TAG, "t1:g2", m.clientMutId),
        purgeChange(8n, EntityKind.TASK, "t1", m.clientMutId),
      ]),
    );
    ackResult(ws, 8n);
    await flush(2);
    expect(ids(engine.tagsOf("t1"))).toEqual([]);
    expect(ids(engine.taggedWith("g1"))).toEqual(["t2:g1"]);
    expect(engine.tasks.has("t1")).toBe(false);
    expect(engine.pending).toBe(0);

    await engine.stop();
    const loaded = await (await openPersistence(e.factory)).load();
    expect(loaded.entities.filter((x) => x.kind === "task_tag").map((x) => x.row.id)).toEqual(["t2:g1"]);
    env = undefined;
  });

  it("a tag PURGE cascade removes the tag's links from both indexes", async () => {
    const { engine, ws } = await boot();
    const m = mut(uuidv7(), Op.PURGE, "g1", { entity: EntityKind.TAG });
    engine.mutate([m]);
    expect(engine.tags.has("g1")).toBe(false);
    expect(ids(engine.taggedWith("g1"))).toEqual(["t1:g1", "t2:g1"]); // until the server's cascade
    await until(() => ws.pushes().length === 1);

    ws.receive(
      deltaMsg(5n, 8n, [
        purgeChange(6n, EntityKind.TASK_TAG, "t1:g1", m.clientMutId),
        purgeChange(7n, EntityKind.TASK_TAG, "t2:g1", m.clientMutId),
        purgeChange(8n, EntityKind.TAG, "g1", m.clientMutId),
      ]),
    );
    ackResult(ws, 8n);
    await flush(2);
    expect(ids(engine.taggedWith("g1"))).toEqual([]);
    expect(ids(engine.tagsOf("t1"))).toEqual(["t1:g2"]);
    expect(ids(engine.tagsOf("t2"))).toEqual([]);
    expect([...engine.tags.keys()]).toEqual(["g2"]);
    expect(engine.pending).toBe(0);
  });

  it("a task PURGE cascade whose Ack arrives before the delta: links stay until the delta, then go", async () => {
    const { engine, ws } = await boot();
    const m = mut(uuidv7(), Op.PURGE, "t1");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    ackResult(ws, 8n);
    await flush(2);
    expect(engine.pending).toBe(0);
    expect(engine.tasks.has("t1")).toBe(false); // acked-awaiting-delta still masks the task
    expect(ids(engine.tagsOf("t1"))).toEqual(["t1:g1", "t1:g2"]);

    ws.receive(
      deltaMsg(5n, 8n, [
        purgeChange(6n, EntityKind.TASK_TAG, "t1:g1", m.clientMutId),
        purgeChange(7n, EntityKind.TASK_TAG, "t1:g2", m.clientMutId),
        purgeChange(8n, EntityKind.TASK, "t1", m.clientMutId),
      ]),
    );
    await flush(2);
    expect(ids(engine.tagsOf("t1"))).toEqual([]);
    expect(ids(engine.taggedWith("g2"))).toEqual([]);
    expect(engine.tasks.has("t1")).toBe(false);
  });

  it("a RESTORE re-emits links: a missing link is added, an existing one is updated in place", async () => {
    const { engine, ws } = await boot();
    const before = engine.taskTags.get("t1:g2")!;
    // Another device restored task t4 (trashed when this device bootstrapped, so it has neither
    // the task nor its link) and tag g2 (its link t1:g2 is re-emitted with a new updated_at).
    const restore = <R,>(syncId: bigint, entity: EntityKind, id: string, row: R) => ({
      syncId,
      entity,
      entityId: id,
      op: Op.RESTORE,
      clientMutId: "other-device",
      row,
    });
    ws.receive(
      deltaMsg(5n, 9n, [
        restore(6n, EntityKind.TASK, "t4", { case: "task" as const, value: task("t4") }),
        restore(7n, EntityKind.TASK_TAG, "t4:g1", { case: "taskTag" as const, value: taskTag("t4", "g1") }),
        restore(8n, EntityKind.TAG, "g2", { case: "tag" as const, value: tag("g2", { name: "home" }) }),
        restore(9n, EntityKind.TASK_TAG, "t1:g2", {
          case: "taskTag" as const,
          value: taskTag("t1", "g2", { updatedAt: ts(99_000) }),
        }),
      ]),
    );
    await flush(1);
    expect(engine.tasks.has("t4")).toBe(true);
    expect(ids(engine.tagsOf("t4"))).toEqual(["t4:g1"]);
    expect(ids(engine.taggedWith("g1"))).toEqual(["t1:g1", "t2:g1", "t4:g1"]);
    expect(ids(engine.taggedWith("g2"))).toEqual(["t1:g2"]);
    const after = engine.taskTags.get("t1:g2")!;
    expect(after).toBe(before); // same reactive object, updated in place
    expect(after.updatedAt?.seconds).toBe(99n);
  });

  it("a change whose row is of another kind than its entity is skipped", async () => {
    const { engine, ws } = await boot();
    ws.receive(
      deltaMsg(5n, 7n, [
        { syncId: 6n, entity: EntityKind.TASK, entityId: "x1", op: Op.CREATE, row: { case: "tag", value: tag("x1") } },
        { syncId: 7n, entity: EntityKind.TASK_TAG, entityId: "t3:g1", op: Op.CREATE, row: { case: "task", value: task("t3:g1") } },
      ]),
    );
    await flush(1);
    expect(engine.tasks.has("x1")).toBe(false);
    expect(engine.tags.has("x1")).toBe(false);
    expect(engine.taskTags.has("t3:g1")).toBe(false);
    expect(engine.tasks.has("t3:g1")).toBe(false);
  });

  it("links to trashed tasks and tags stay readable (the caller filters)", async () => {
    const { engine } = await boot();
    engine.mutate([
      mut(uuidv7(), Op.DELETE, "g1", { tag: {}, trashBatchId: "b1" }),
      mut(uuidv7(), Op.DELETE, "t2", { trashBatchId: "b2" }),
    ]);
    expect(engine.tags.get("g1")?.deletedAt).toBeDefined();
    expect(ids(engine.taggedWith("g1"))).toEqual(["t1:g1", "t2:g1"]);
    expect(ids(engine.tagsOf("t2"))).toEqual(["t2:g1"]);
  });

  it("mutate accepts TAG and TASK_TAG: a new tag and its link show at once; a link PURGE hides it", async () => {
    const { engine, ws } = await boot();
    engine.mutate([
      mut(uuidv7(), Op.CREATE, "g3", { tag: { name: "errand" } }),
      mut(uuidv7(), Op.CREATE, "t3:g3", { taskTag: { taskId: "t3", tagId: "g3" } }),
    ]);
    expect(engine.tags.get("g3")?.name).toBe("errand");
    expect(ids(engine.tagsOf("t3"))).toEqual(["t3:g3"]);
    expect(ids(engine.taggedWith("g3"))).toEqual(["t3:g3"]);
    engine.mutate([mut(uuidv7(), Op.PURGE, "t1:g1", { entity: EntityKind.TASK_TAG })]);
    expect(ids(engine.tagsOf("t1"))).toEqual(["t1:g2"]);
    await until(() => ws.pushes().length === 1);
    expect(ws.pushes()[0]!.mutations.map((x) => x.entity)).toEqual([EntityKind.TAG, EntityKind.TASK_TAG]);
  });

  it("mutate of a TAG patch on a TASK_TAG entity throws before anything is applied", async () => {
    const { engine } = await boot();
    const wrong = createMsg(MutationSchema, {
      clientMutId: uuidv7(),
      id: "t3:g1",
      op: Op.CREATE,
      entity: EntityKind.TASK_TAG,
      patch: { case: "tag", value: tag("t3:g1") },
    });
    expect(() => engine.mutate([wrong])).toThrow(/does not match/);
    expect(engine.taskTags.has("t3:g1")).toBe(false);
    expect(engine.tags.has("t3:g1")).toBe(false);
  });

  it("tags and links survive a restart: rendered from IndexedDB without a bootstrap", async () => {
    const storage = new IDBFactory();
    const { engine } = await boot(storage);
    await engine.stop();

    env = makeEnv({ storage });
    await env.engine.start();
    expect(env.engine.tags.get("g2")?.name).toBe("home");
    expect(ids(env.engine.tagsOf("t1"))).toEqual(["t1:g1", "t1:g2"]);
    await connectSocket(env);
    expect(env.srv.requests).toEqual([]);
  });

  it(`a stored kind set "list,task" (a pre-M2c client) re-bootstraps once and records "${KINDS}"`, async () => {
    const storage = new IDBFactory();
    const p = await openPersistence(storage);
    p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
    p.queue({ type: "putMeta", key: "kinds:w", value: "list,task" });
    p.queue({ type: "putEntity", kind: "task", row: task("t1"), rev: 9n });
    await p.close();

    const { engine, e } = await boot(storage);
    expect(e.srv.requests).toEqual(["GET /sync/bootstrap"]);
    expect(ids(engine.tagsOf("t1"))).toEqual(["t1:g1", "t1:g2"]);
    await engine.stop();
    const loaded = await (await openPersistence(storage)).load();
    expect(loaded.meta.get("kinds:w")).toBe(KINDS);
    env = undefined;
  });
});
