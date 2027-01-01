import { flushSync } from "svelte";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { AttachmentKind, EntityKind, Op, UploadState } from "../core/pb/todopia/sync/v1/entities_pb";
import { openPersistence } from "./persistence";
import { ackResult, connectSocket, deltaMsg, flush, makeEnv, type Env } from "../../../test/sync-harness";
import { attachment, list, mut, task } from "../../../test/sync-fixtures";

// M5d: the attachment kind (spec §4.1, §6.1): the store indexed by task, the snapshot and the
// delta, IndexedDB under "attachment", the stored kind set, a client CREATE, `isConfirmed` (A20).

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

const KINDS = "attachment,calendar_account,entitlement,external_calendar,external_event,goal,goal_checkin,life_record,list,tag,task,task_tag,user_settings+trash";
const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);

const attChange = (syncId: bigint, id: string, over: Parameters<typeof attachment>[1] = {}, clientMutId = "", op = Op.CREATE) => ({
  syncId,
  entity: EntityKind.ATTACHMENT,
  entityId: id,
  op,
  clientMutId,
  row: op === Op.PURGE ? { case: undefined } : { case: "attachment" as const, value: attachment(id, over) },
});

async function boot(storage = new IDBFactory()) {
  env = makeEnv({ storage });
  env.srv.snapshot = {
    syncId: 5n,
    lists: [list("l1")],
    tasks: [task("t1"), task("t2")],
    attachments: [
      attachment("a2", { taskId: "t1", kind: AttachmentKind.IMAGE, sizeBytes: 2048n, uploadState: UploadState.READY, referenced: true }),
      attachment("a1", { taskId: "t1", waveform: new Uint8Array([1, 2, 3]) }),
      attachment("a3", { taskId: "t2" }),
    ],
  };
  await env.engine.start();
  const ws = await connectSocket(env);
  return { engine: env.engine, ws, e: env };
}

describe("attachments in the store", () => {
  it("a snapshot hydrates them: by id, by task (ordered by id), all", async () => {
    const { engine } = await boot();
    expect(engine.attachment("a2")).toMatchObject({ taskId: "t1", kind: AttachmentKind.IMAGE, sizeBytes: 2048n, referenced: true });
    expect(engine.attachment("nope")).toBeUndefined();
    expect(ids(engine.attachmentsOf("t1"))).toEqual(["a1", "a2"]);
    expect(ids(engine.attachmentsOf("t2"))).toEqual(["a3"]);
    expect(engine.attachmentsOf("none")).toEqual([]);
    expect(ids([...engine.attachments()]).sort()).toEqual(["a1", "a2", "a3"]);
    expect([...engine.attachment("a1")!.waveform]).toEqual([1, 2, 3]);
  });

  it("a delta adds one and updates one; readers of the task re-run", async () => {
    const { engine, ws } = await boot();
    const seen: string[][] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push(ids(engine.attachmentsOf("t2")));
      });
    });
    flushSync();
    ws.receive(deltaMsg(5n, 6n, [attChange(6n, "a4", { taskId: "t2" })]));
    await flush(3);
    flushSync();
    expect(seen).toEqual([["a3"], ["a3", "a4"]]);
    ws.receive(deltaMsg(6n, 7n, [attChange(7n, "a4", { taskId: "t2", referenced: true, uploadState: UploadState.READY }, "", Op.UPDATE)]));
    await flush(3);
    expect(engine.attachment("a4")).toMatchObject({ referenced: true, uploadState: UploadState.READY });
    stop();
  });

  it("a server UPDATE (Task 7 ruling: the kind is immutable for client ops only): ready + preview fields, referenced, re-homing", async () => {
    const { engine, ws } = await boot();
    ws.receive(
      deltaMsg(5n, 6n, [
        attChange(6n, "a1", { taskId: "t2", kind: AttachmentKind.IMAGE, uploadState: UploadState.READY, previewMime: "image/webp", previewBytes: 99n, width: 40, height: 30, referenced: true }, "", Op.UPDATE),
      ]),
    );
    await flush(3);
    expect(engine.attachment("a1")).toMatchObject({ taskId: "t2", uploadState: UploadState.READY, previewMime: "image/webp", previewBytes: 99n, width: 40, height: 30, referenced: true });
    expect(ids(engine.attachmentsOf("t1"))).toEqual(["a2"]); // re-homed: the task index follows
    expect(ids(engine.attachmentsOf("t2"))).toEqual(["a1", "a3"]);
    ws.receive(deltaMsg(6n, 7n, [attChange(7n, "a1", { taskId: "t2", referenced: false }, "", Op.UPDATE)]));
    await flush(3);
    expect(engine.attachment("a1")?.referenced).toBe(false);
  });

  it("a PURGE change removes it", async () => {
    const { engine, ws } = await boot();
    ws.receive(deltaMsg(5n, 6n, [attChange(6n, "a3", {}, "", Op.PURGE)]));
    await flush(3);
    expect(engine.attachment("a3")).toBeUndefined();
    expect(ids(engine.attachmentsOf("t2"))).toEqual([]);
  });

  it("onChange names the attachment ids", async () => {
    const { engine, ws } = await boot();
    const batches: string[][] = [];
    engine.onChange((b) => batches.push([...b.attachment]));
    ws.receive(deltaMsg(5n, 6n, [attChange(6n, "a4", { taskId: "t2" })]));
    await flush(3);
    expect(batches).toEqual([["a4"]]);
  });
});

describe("a client CREATE", () => {
  it("shows at once, goes to the server as ATTACHMENT with the attachment arm, and the ack keeps it", async () => {
    const { engine, ws } = await boot();
    const clientMutId = uuidv7();
    engine.mutate([mut(clientMutId, Op.CREATE, "n1", { attachment: { taskId: "t1", name: "n.pdf", sizeBytes: 9n }, paths: ["task_id", "name", "size_bytes"] })]);
    flushSync();
    expect(ids(engine.attachmentsOf("t1"))).toEqual(["a1", "a2", "n1"]);
    await vi.advanceTimersByTimeAsync(20);
    const sent = ws.pushes().at(-1)!.mutations[0]!;
    expect(sent.entity).toBe(EntityKind.ATTACHMENT);
    expect(sent.patch.case).toBe("attachment");
    ackResult(ws, 6n);
    ws.receive(deltaMsg(5n, 6n, [attChange(6n, "n1", { taskId: "t1", name: "n.pdf", sizeBytes: 9n }, clientMutId)]));
    await flush(3);
    expect(engine.attachment("n1")).toMatchObject({ name: "n.pdf", sizeBytes: 9n });
  });

  it("a rejected CREATE rolls back", async () => {
    const { engine, ws } = await boot();
    const onReject = vi.fn();
    engine.onReject(onReject);
    const clientMutId = uuidv7();
    engine.mutate([mut(clientMutId, Op.CREATE, "n1", { attachment: { taskId: "t1" }, paths: ["task_id"] })]);
    await vi.advanceTimersByTimeAsync(20);
    ws.receive({ msg: { case: "pushResult", value: { workspaceId: "w", results: [{ clientMutId, result: { case: "reject", value: { code: 9, message: "full" } } }] } } });
    await flush(3);
    expect(onReject).toHaveBeenCalledOnce();
    expect(onReject.mock.calls[0]![0].code).toBe(9);
    expect(engine.attachment("n1")).toBeUndefined();
  });

  it("an UPDATE of an attachment from the client changes nothing (the server rejects it; rebase mirrors that)", async () => {
    const { engine } = await boot();
    engine.mutate([mut(uuidv7(), Op.UPDATE, "a1", { attachment: { name: "renamed" }, paths: ["name"] })]);
    expect(engine.attachment("a1")!.name).toBe("a1");
  });
});

describe("isConfirmed (A20)", () => {
  it("is true for a row of the snapshot, false for an unknown one or another kind's id", async () => {
    const { engine } = await boot();
    expect(engine.isConfirmed(EntityKind.ATTACHMENT, "a1")).toBe(true);
    expect(engine.isConfirmed(EntityKind.ATTACHMENT, "nope")).toBe(false);
    expect(engine.isConfirmed(EntityKind.TASK, "a1")).toBe(false);
    expect(engine.isConfirmed(EntityKind.TASK, "t1")).toBe(true);
  });

  it("is false while only the local CREATE exists, true after the ack, and stays true after the delta", async () => {
    const { engine, ws } = await boot();
    const clientMutId = uuidv7();
    engine.mutate([mut(clientMutId, Op.CREATE, "n1", { attachment: { taskId: "t1" }, paths: ["task_id"] })]);
    flushSync();
    expect(engine.attachment("n1")).toBeDefined(); // the optimistic row is visible...
    expect(engine.isConfirmed(EntityKind.ATTACHMENT, "n1")).toBe(false); // ...but the server has not got it
    await vi.advanceTimersByTimeAsync(20);
    expect(engine.isConfirmed(EntityKind.ATTACHMENT, "n1")).toBe(false); // sent is not acknowledged
    ackResult(ws, 6n);
    await flush(3);
    expect(engine.isConfirmed(EntityKind.ATTACHMENT, "n1")).toBe(true); // acked, its delta still to come
    ws.receive(deltaMsg(5n, 6n, [attChange(6n, "n1", { taskId: "t1" }, clientMutId)]));
    await flush(3);
    expect(engine.isConfirmed(EntityKind.ATTACHMENT, "n1")).toBe(true);
  });

  it("is true for a row another device created (a delta only)", async () => {
    const { engine, ws } = await boot();
    ws.receive(deltaMsg(5n, 6n, [attChange(6n, "r1", { taskId: "t1" })]));
    await flush(3);
    expect(engine.isConfirmed(EntityKind.ATTACHMENT, "r1")).toBe(true);
  });

  it("is false again once a rejected CREATE rolls back", async () => {
    const { engine, ws } = await boot();
    const clientMutId = uuidv7();
    engine.mutate([mut(clientMutId, Op.CREATE, "n1", { attachment: { taskId: "t1" }, paths: ["task_id"] })]);
    await vi.advanceTimersByTimeAsync(20);
    ws.receive({ msg: { case: "pushResult", value: { workspaceId: "w", results: [{ clientMutId, result: { case: "reject", value: { code: 9, message: "full" } } }] } } });
    await flush(3);
    expect(engine.isConfirmed(EntityKind.ATTACHMENT, "n1")).toBe(false);
  });
});

describe("persistence", () => {
  it("a row round-trips through IndexedDB under the kind name attachment, bigint and bytes intact", async () => {
    const storage = new IDBFactory();
    const { engine } = await boot(storage);
    await engine.stop();
    const loaded = await (await openPersistence(storage)).load("w");
    const rows = loaded.entities.filter((x) => x.kind === "attachment");
    expect(rows.map((x) => x.row.id).sort()).toEqual(["a1", "a2", "a3"]);
    expect(loaded.meta.get("kinds:w")).toBe(KINDS);

    env = makeEnv({ storage });
    await env.engine.start();
    expect(env.engine.attachment("a2")?.sizeBytes).toBe(2048n);
    expect([...env.engine.attachment("a1")!.waveform]).toEqual([1, 2, 3]);
    expect(env.srv.requests).toEqual([]); // hydrated offline
  });

  it("a stored kind set without attachment (a pre-M5d client) re-bootstraps once", async () => {
    const storage = new IDBFactory();
    const p = await openPersistence(storage);
    p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
    p.queue({ type: "putMeta", key: "kinds:w", value: "list,tag,task,task_tag,user_settings+trash" });
    p.queue({ type: "putEntity", kind: "task", row: task("stale"), rev: 9n });
    await p.close();

    const { engine, e } = await boot(storage);
    expect(e.srv.requests).toEqual(["GET /sync/bootstrap"]);
    expect(engine.tasks.has("stale")).toBe(false);
    expect(ids(engine.attachmentsOf("t1"))).toEqual(["a1", "a2"]);
    await engine.stop();
    const loaded = await (await openPersistence(storage)).load("w");
    expect(loaded.meta.get("kinds:w")).toBe(KINDS);
    env = undefined;
  });
});
