import { flushSync } from "svelte";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { ackResult, connectSocket, flush, makeEnv, until, type Env } from "../../../test/sync-harness";
import { mut } from "../../../test/sync-fixtures";
import { deleteLocalData, openPersistence } from "./persistence";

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

const create = (id: string) => mut(uuidv7(), Op.CREATE, id, { task: { title: id } });

describe("SyncEngine.pending", () => {
  it("counts unsynced mutations: 0 -> 2 on mutate, back to 0 after the acks", async () => {
    env = makeEnv();
    await env.engine.start();
    expect(env.engine.pending).toBe(0);
    env.engine.mutate([create("t1"), create("t2")]);
    expect(env.engine.pending).toBe(2);

    const ws = await connectSocket(env);
    await until(() => ws.pushes().length === 1);
    expect(env.engine.pending).toBe(2); // in flight, not yet acked: still unsynced
    ackResult(ws, 100n);
    await until(() => env!.engine.pending === 0);
    expect(env.engine.pending).toBe(0);
  });

  it("is reactive", async () => {
    env = makeEnv();
    await env.engine.start();
    const seen: number[] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push(env!.engine.pending);
      });
    });
    flushSync();
    env.engine.mutate([create("t1")]);
    flushSync();
    env.engine.mutate([create("t2")]);
    flushSync();
    expect(seen).toEqual([0, 1, 2]);
    stop();
  });

  it("a rejected mutation no longer counts", async () => {
    env = makeEnv();
    await env.engine.start();
    const m = create("t1");
    env.engine.mutate([m]);
    const ws = await connectSocket(env);
    await until(() => ws.pushes().length === 1);
    ws.receive({
      msg: {
        case: "pushResult",
        value: {
          workspaceId: "w",
          results: [{ clientMutId: m.clientMutId, result: { case: "reject", value: { code: 1, message: "no" } } }],
        },
      },
    });
    await until(() => env!.engine.pending === 0);
  });

  it("inside an onReject callback pending already excludes the rejected mutation", async () => {
    env = makeEnv();
    await env.engine.start();
    const m = create("t1");
    const other = create("t2");
    env.engine.mutate([m, other]);
    const seen: number[] = [];
    env.engine.onReject(() => seen.push(env!.engine.pending));
    const ws = await connectSocket(env);
    await until(() => ws.pushes().length === 1);
    ws.receive({
      msg: {
        case: "pushResult",
        value: {
          workspaceId: "w",
          results: [{ clientMutId: m.clientMutId, result: { case: "reject", value: { code: 1, message: "no" } } }],
        },
      },
    });
    await until(() => seen.length === 1);
    expect(seen).toEqual([1]); // `other` has no verdict yet; the rejected one is gone
  });

  it("is restored from the persisted outbox after a restart", async () => {
    const storage = new IDBFactory();
    env = makeEnv({ storage });
    await env.engine.start();
    env.engine.mutate([create("t1"), create("t2")]);
    await env.engine.stop();

    env = makeEnv({ storage });
    await env.engine.start();
    expect(env.engine.pending).toBe(2);
  });
});

describe("deleteLocalData with an open engine", () => {
  it("is not blocked by the engine's own connection; the engine carries on in memory", async () => {
    const onDurabilityLost = vi.fn();
    env = makeEnv({ onDurabilityLost });
    await env.engine.start();
    env.engine.mutate([create("t1")]);
    await flush();

    await deleteLocalData(env.factory);
    expect(env.engine.durable).toBe(false);
    expect(onDurabilityLost).toHaveBeenCalledTimes(1);

    const fresh = await openPersistence(env.factory);
    const loaded = await fresh.load();
    expect(loaded.entities).toEqual([]);
    expect(loaded.outbox).toEqual([]);
    expect([...loaded.meta.keys()]).toEqual([]);
    await fresh.close();

    // the engine still works, in memory, and never recreates the wiped data
    env.engine.mutate([create("t2")]);
    expect(env.engine.pending).toBe(2);
    await flush();
    const after = await openPersistence(env.factory);
    expect((await after.load()).outbox).toEqual([]);
    await after.close();
  });
});
