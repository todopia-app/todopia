import { flushSync } from "svelte";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { EntityKind, Op, RejectCode, type LifeRecord } from "../core/pb/todopia/sync/v1/entities_pb";
import { ackResult, connectSocket, deltaMsg, flush, makeEnv, until, type Env } from "../../../test/sync-harness";
import { lifeRecord, list, mut } from "../../../test/sync-fixtures";

// The life pages' records (ADR 0096) in the store: a hard-deleted kind with two rows of one key allowed.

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

const RECORDS = [lifeRecord("r1", "habits", "read", { val: 1 }), lifeRecord("r2", "moods", "2027-01-04", { text: "Rain" }), lifeRecord("r3", "moods", "2027-01-04", { text: "Snow" })];
async function boot(storage = new IDBFactory()) {
  env = makeEnv({ storage });
  env.srv.snapshot = { syncId: 5n, lists: [list("inbox")], lifeRecords: RECORDS };
  await env.engine.start();
  return { engine: env.engine, ws: await connectSocket(env) };
}
const update = (id: string, data: string) => mut(uuidv7(), Op.UPDATE, id, { lifeRecord: { data }, paths: ["data"] });
const change = (syncId: bigint, id: string, op: Op, value?: LifeRecord, clientMutId = "") =>
  ({ syncId, entity: EntityKind.LIFE_RECORD, entityId: id, op, clientMutId, ...(value && { row: { case: "lifeRecord" as const, value } }) }) as NonNullable<Parameters<typeof deltaMsg>[2]>[number];

describe("life records in the store", () => {
  it("a snapshot holds every row, two of one key among them, and the device keeps them for the next start", async () => {
    const storage = new IDBFactory();
    const { engine } = await boot(storage);
    expect([...engine.lifeRecords.keys()].sort()).toEqual(["r1", "r2", "r3"]);
    await engine.stop();
    env = makeEnv({ storage });
    env.srv.snapshot = { syncId: 5n };
    await env.engine.start();
    expect(env.srv.requests).toEqual([]);
    expect(env.engine.lifeRecords.get("r2")).toMatchObject({ collection: "moods", key: "2027-01-04", data: '{"text":"Rain"}' });
  });

  it("another device's changes arrive, are told of, and are drawn", async () => {
    const { engine, ws } = await boot();
    const told: (readonly string[])[] = [];
    engine.onChange((batch) => told.push(batch.life_record));
    const seen: (string | undefined)[] = [];
    const stop = $effect.root(() => {
      $effect(() => void seen.push(engine.lifeRecords.get("r1")?.data));
    });
    flushSync();
    ws.receive(deltaMsg(5n, 8n, [change(6n, "r1", Op.UPDATE, lifeRecord("r1", "habits", "read", { val: 2 })), change(7n, "r4", Op.CREATE, lifeRecord("r4", "notes", "n", {})), change(8n, "r3", Op.PURGE)]));
    await flush(1);
    flushSync();
    expect([...engine.lifeRecords.keys()].sort()).toEqual(["r1", "r2", "r4"]);
    expect(told.flat().sort()).toEqual(["r1", "r3", "r4"]);
    expect(seen).toEqual(['{"val":1}', '{"val":2}']);
    stop();
  });

  it("what is written here shows at once and is sent once; its confirmation changes nothing", async () => {
    const { engine, ws } = await boot();
    const [write, make, remove] = [
      update("r1", '{"val":5}'),
      mut(uuidv7(), Op.CREATE, uuidv7(), { lifeRecord: { collection: "books", key: "emma", data: "{}" }, paths: ["collection", "key", "data"] }),
      mut(uuidv7(), Op.PURGE, "r2", { entity: EntityKind.LIFE_RECORD }),
    ];
    engine.mutate([write!, make!, remove!]);
    const now = () => [engine.lifeRecords.get("r1")?.data, engine.lifeRecords.has(make!.id), engine.lifeRecords.has("r2")];
    expect(now()).toEqual(['{"val":5}', true, false]);
    await until(() => ws.pushes().length === 1);
    expect(ws.pushes()[0]!.mutations.map((m) => [Op[m.op], m.entity, m.mask?.paths ?? []])).toEqual([
      ["UPDATE", EntityKind.LIFE_RECORD, ["data"]],
      ["CREATE", EntityKind.LIFE_RECORD, ["collection", "key", "data"]],
      ["PURGE", EntityKind.LIFE_RECORD, []],
    ]);
    ws.receive(
      deltaMsg(5n, 8n, [
        change(6n, "r1", Op.UPDATE, lifeRecord("r1", "habits", "read", { val: 5 }), write!.clientMutId),
        change(7n, make!.id, Op.CREATE, lifeRecord(make!.id, "books", "emma", {}), make!.clientMutId),
        change(8n, "r2", Op.PURGE, undefined, remove!.clientMutId),
      ]),
    );
    ackResult(ws, 8n);
    await flush(2);
    expect(engine.pending).toBe(0);
    expect(now()).toEqual(['{"val":5}', true, false]);
  });

  it("a write the server refuses goes back to what it was", async () => {
    const { engine, ws } = await boot();
    const m = update("r1", '{"val":5}');
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    ws.receive({ msg: { case: "pushResult", value: { workspaceId: "w", results: [{ clientMutId: m.clientMutId, result: { case: "reject", value: { code: RejectCode.INVALID, message: "no" } } }] } } });
    await flush(2);
    expect(engine.lifeRecords.get("r1")?.data).toBe('{"val":1}');
    expect(engine.pending).toBe(0);
  });
});
