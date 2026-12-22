import { create as createMsg } from "@bufbuild/protobuf";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { EntityKind, Op, RejectCode } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { openPersistence } from "./persistence";
import {
  CONNECT_TIMEOUT_MS,
  PING_MS,
  STABLE_AFTER_MS,
  POLL_MS,
  WS_RETRY_IN_FALLBACK_MS,
  backoffDelay,
  PROTOCOL_VERSION,
} from "./transport";
import {
  ackResult,
  connectSocket,
  deltaMsg,
  fakeFetch,
  fakeServer,
  flush,
  makeEnv,
  until,
  caughtUp,
  type Env,
} from "../../../test/sync-harness";
import { list, mut, task } from "../../../test/sync-fixtures";

const taskChange = (syncId: bigint, id: string, over: Parameters<typeof task>[1] = {}, op = Op.UPDATE) => ({
  syncId,
  entity: EntityKind.TASK,
  entityId: id,
  op,
  row: { case: "task" as const, value: task(id, over) },
});

const rejectMsg = (m: Mutation, code: RejectCode, message = "nope") => ({
  msg: {
    case: "pushResult" as const,
    value: {
      workspaceId: "w",
      results: [{ clientMutId: m.clientMutId, result: { case: "reject" as const, value: { code, message } } }],
    },
  },
});

const create = (id: string, title = id) => mut(uuidv7(), Op.CREATE, id, { task: { title } });
const rename = (id: string, title: string) =>
  mut(uuidv7(), Op.UPDATE, id, { task: { title }, paths: ["title"] });

let env: Env | undefined;
const stubs: (() => void)[] = [];

beforeEach(() => {
  resetUuidv7ForTest();
  // setImmediate stays real: fake-indexeddb schedules with it.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});
afterEach(async () => {
  await env?.engine.stop();
  env = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  stubs.splice(0).forEach((f) => f());
});

/** Boot an engine on a snapshot and connect its first socket. */
async function boot(
  snapshot: Env["srv"]["snapshot"] = { syncId: 5n, tasks: [task("t1", { title: "old" })] },
  over: Parameters<typeof makeEnv>[0] = {},
) {
  env = makeEnv(over);
  env.srv.snapshot = snapshot;
  await env.engine.start();
  const ws = await connectSocket(env);
  return { e: env, engine: env.engine, ws };
}

describe("SyncEngine", () => {
  it("does not claim to be offline before the transport has looked: a reload's first frame said so", async () => {
    env = makeEnv();
    expect(env.engine.status).toBe("connecting");
    await env.engine.start();
    expect(env.engine.status).toBe("connecting");
  });

  it("mutate is synchronous: visible changes before any await", async () => {
    const { engine } = await boot();
    engine.mutate([create("t2", "fresh")]);
    expect(engine.tasks.get("t2")?.title).toBe("fresh");
    engine.mutate([rename("t1", "edited")]);
    expect(engine.tasks.get("t1")?.title).toBe("edited");
  });

  it("mutate programmer errors throw before anything is applied", async () => {
    const { engine } = await boot();
    expect(() => engine.mutate([create("a"), mut("", Op.CREATE, "b", { task: {} })])).toThrow(/clientMutId/);
    expect(engine.tasks.has("a")).toBe(false);
    const m = create("dup");
    engine.mutate([m]);
    expect(() => engine.mutate([m])).toThrow(/duplicate/);
    const wrong = createMsg(MutationSchema, {
      clientMutId: uuidv7(),
      id: "x",
      op: Op.CREATE,
      entity: EntityKind.LIST,
      patch: { case: "task", value: task("x") },
    });
    expect(() => engine.mutate([wrong])).toThrow(/does not match/);
  });

  it("mutate before start() throws; after stop() it is a no-op with a console warning; start() stays rejected", async () => {
    env = makeEnv();
    expect(() => env!.engine.mutate([create("a")])).toThrow(/started/);
    await env.engine.start();
    await env.engine.stop();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => env!.engine.mutate([create("a")])).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(env.engine.tasks.has("a")).toBe(false);
    warn.mockRestore();
    await expect(env.engine.start()).rejects.toThrow(/stopped/);
  });

  it("first start bootstraps over HTTP, stores the cursor, then connects with since = cursor", async () => {
    env = makeEnv();
    env.srv.snapshot = { syncId: 5n, tasks: [task("t1")], lists: [list("l1")] };
    await env.engine.start();
    const ws = await connectSocket(env);
    expect(env.srv.requests).toEqual(["GET /sync/bootstrap"]);
    expect(env.engine.tasks.get("t1")?.title).toBe("t1");
    expect(env.engine.lists.has("l1")).toBe(true);
    const hello = ws.sent[0]!.msg;
    expect(hello.case).toBe("hello");
    if (hello.case !== "hello") return;
    expect(hello.value.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(hello.value.subscriptions[0]).toMatchObject({ workspaceId: "w", since: 5n });
    expect(env.sockets[0]!.url).toBe("ws://test/sync/ws");
    expect(env.sockets[0]!.binaryType).toBe("arraybuffer");
  });

  describe("status", () => {
    it("connecting -> syncing -> synced (on caught_up), and back to connecting on drop", async () => {
      env = makeEnv();
      env.srv.snapshot = { syncId: 5n };
      const seen: string[] = [env.engine.status];
      const note = () => {
        if (seen.at(-1) !== env!.engine.status) seen.push(env!.engine.status);
      };
      await env.engine.start();
      await until(() => env!.sockets.length === 1);
      note();
      const ws = env.sockets[0]!;
      ws.open();
      await until(() => ws.sent.length === 1);
      ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
      await flush(2);
      note();
      ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "t1", { title: "x" })])); // a page, not the last
      await flush(1);
      note();
      expect(env.engine.status).toBe("syncing");
      ws.receive(deltaMsg(6n, 6n, [], true));
      await flush(1);
      note();
      expect(env.engine.status).toBe("synced");
      ws.drop();
      await flush(2);
      note();
      expect(seen).toEqual(["connecting", "syncing", "synced", "connecting"]);
    });

    it("there is no quiet-period heuristic: without caught_up it stays syncing", async () => {
      const { engine } = await boot();
      await vi.advanceTimersByTimeAsync(5000);
      expect(engine.status).toBe("syncing");
    });

    it("caught_up is honoured even when the delta carries nothing new (to_sync_id <= cursor)", async () => {
      const { engine, ws } = await boot();
      caughtUp(ws, 5n);
      await flush(1);
      expect(engine.status).toBe("synced");
    });

    it("synced requires an empty outbox (acked-awaiting included) and no push in flight", async () => {
      const { engine, ws } = await boot();
      caughtUp(ws, 5n);
      await flush(1);
      expect(engine.status).toBe("synced");
      engine.mutate([rename("t1", "mine")]);
      expect(engine.status).toBe("syncing"); // pending
      await until(() => ws.pushes().length === 1);
      expect(engine.status).toBe("syncing"); // in flight
      ackResult(ws, 6n);
      await flush(2);
      expect(engine.status).toBe("syncing"); // acked, delta not here yet
      ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "t1", { title: "mine" })]));
      await flush(1);
      expect(engine.status).toBe("synced");
    });

    it("a mutation made offline keeps a connected, caught-up engine at syncing until it is delivered", async () => {
      env = makeEnv();
      await env.engine.start();
      env.engine.mutate([create("early")]);
      const ws = await connectSocket(env);
      caughtUp(ws, 1n);
      await flush(1);
      expect(env.engine.status).toBe("syncing");
    });
  });

  describe("push", () => {
    it("ack removes from the persisted outbox but keeps the effect until the delta arrives", async () => {
      const { engine, ws, e } = await boot();
      const m = rename("t1", "mine");
      engine.mutate([m]);
      await until(() => ws.pushes().length === 1);
      expect(ws.pushes()[0]!.mutations.map((x) => x.clientMutId)).toEqual([m.clientMutId]);
      ackResult(ws, 6n); // the delta has not arrived yet
      await flush(2);
      expect(engine.tasks.get("t1")?.title).toBe("mine"); // no flicker back to "old"
      await engine.stop();
      const loaded = await (await openPersistence(e.factory)).load();
      expect(loaded.outbox).toEqual([]);
    });

    it("delta before ack: visible never leaves the edited value", async () => {
      const { engine, ws } = await boot();
      engine.mutate([rename("t1", "mine")]);
      await until(() => ws.pushes().length === 1);
      ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "t1", { title: "mine" })]));
      await flush(1);
      expect(engine.tasks.get("t1")?.title).toBe("mine");
      ackResult(ws, 6n);
      await flush(2);
      expect(engine.tasks.get("t1")?.title).toBe("mine");
    });

    it("ack first, then a delta that carries a different title: the server value wins once the cursor passes", async () => {
      const { engine, ws } = await boot();
      engine.mutate([rename("t1", "mine")]);
      await until(() => ws.pushes().length === 1);
      ackResult(ws, 7n);
      await flush(2);
      // A remote edit at sync 6 does not drop our acked effect (cursor 6 < 7): ours still applies on top.
      ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "t1", { title: "remote" })]));
      await flush(1);
      expect(engine.tasks.get("t1")?.title).toBe("mine");
      ws.receive(deltaMsg(6n, 7n, [taskChange(7n, "t1", { title: "mine" })]));
      await flush(1);
      expect(engine.tasks.get("t1")?.title).toBe("mine");
    });

    it("reject rolls back, removes from the outbox and calls onReject with the code", async () => {
      const { engine, ws, e } = await boot();
      const got = vi.fn();
      engine.onReject(() => {
        throw new Error("boom"); // must not break the engine
      });
      engine.onReject(got);
      const m = rename("t1", "mine");
      engine.mutate([m, create("t2")]);
      await until(() => ws.pushes().length === 1);
      ws.receive(rejectMsg(m, RejectCode.DELETED, "gone"));
      await flush(2);
      expect(engine.tasks.get("t1")?.title).toBe("old");
      expect(engine.tasks.has("t2")).toBe(true); // other pending work is untouched
      expect(got).toHaveBeenCalledTimes(1);
      expect(got.mock.calls[0]![0]).toMatchObject({ code: RejectCode.DELETED, message: "gone" });
      expect(got.mock.calls[0]![0].mutation.clientMutId).toBe(m.clientMutId);
      await engine.stop();
      const loaded = await (await openPersistence(e.factory)).load();
      expect(loaded.outbox.map((x) => x.id)).toEqual(["t2"]);
    });

    it("unsubscribed onReject callbacks are not called", async () => {
      const { engine, ws } = await boot();
      const got = vi.fn();
      const off = engine.onReject(got);
      off();
      const m = rename("t1", "mine");
      engine.mutate([m]);
      await until(() => ws.pushes().length === 1);
      ws.receive(rejectMsg(m, RejectCode.INVALID));
      await flush(2);
      expect(got).not.toHaveBeenCalled();
    });

    it("batches split by size: 3 mutations of 400 KB are two frames, each under 1 MiB", async () => {
      const { engine, ws } = await boot();
      const big = "x".repeat(400_000);
      engine.mutate([create("b1", big), create("b2", big), create("b3", big)]);
      await until(() => ws.pushes().length === 1);
      await flush(3);
      expect(ws.pushes()).toHaveLength(1); // one push in flight at a time
      expect(ws.pushes()[0]!.mutations).toHaveLength(2);
      ackResult(ws, 8n);
      await until(() => ws.pushes().length === 2);
      expect(ws.pushes()[1]!.mutations).toHaveLength(1);
      const pushFrames = ws.frameBytes.filter((_, i) => ws.sent[i]!.msg.case === "push");
      expect(pushFrames.every((n) => n <= 1 << 20)).toBe(true);
    });

    it("a single mutation above 1 MiB still goes out alone", async () => {
      const { engine, ws } = await boot();
      engine.mutate([create("huge", "x".repeat(1_100_000)), create("small")]);
      await until(() => ws.pushes().length === 1);
      expect(ws.pushes()[0]!.mutations.map((m) => m.id)).toEqual(["huge"]);
    });

    it("batches hold at most 100 mutations and keep order", async () => {
      const { engine, ws } = await boot();
      const ms = Array.from({ length: 250 }, (_, i) => create(`n${i}`));
      engine.mutate(ms);
      for (let n = 1; n <= 3; n++) {
        await until(() => ws.pushes().length === n);
        if (n < 3) ackResult(ws, BigInt(10 + n));
      }
      expect(ws.pushes().map((p) => p.mutations.length)).toEqual([100, 100, 50]);
      expect(ws.pushes().flatMap((p) => p.mutations.map((m) => m.clientMutId))).toEqual(
        ms.map((m) => m.clientMutId),
      );
    });

    it("sends pending mutations when the link opens, and resends every un-acked one after a reconnect", async () => {
      const { engine, e } = await boot();
      const m1 = rename("t1", "a");
      engine.mutate([m1]);
      await until(() => e.sockets[0]!.pushes().length === 1);
      e.sockets[0]!.drop(); // no result ever arrived
      const ws2 = await connectSocket(e, 1, 600);
      await until(() => ws2.pushes().length === 1);
      expect(ws2.pushes()[0]!.mutations[0]!.clientMutId).toBe(m1.clientMutId);
    });

    it("a mutation made while offline is sent when the connection comes up", async () => {
      env = makeEnv();
      await env.engine.start();
      env.engine.mutate([create("early")]);
      const ws = await connectSocket(env);
      await until(() => ws.pushes().length === 1);
      expect(ws.pushes()[0]!.mutations[0]!.id).toBe("early");
    });
  });

  describe("delta", () => {
    it("rebases over pending: a pending title edit survives a remote priority change", async () => {
      const { engine, ws } = await boot({ syncId: 5n, tasks: [task("t1", { title: "old", priority: 1 })] });
      engine.mutate([rename("t1", "mine")]);
      ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "t1", { title: "old", priority: 3 })]));
      await flush(1);
      const t = engine.tasks.get("t1")!;
      expect(t.title).toBe("mine");
      expect(t.priority).toBe(3);
    });

    it("applies PURGE (a change without a row) and persists the cursor", async () => {
      const { engine, ws, e } = await boot({ syncId: 5n, tasks: [task("t1"), task("t2")] });
      ws.receive(deltaMsg(5n, 6n, [{ syncId: 6n, entity: EntityKind.TASK, entityId: "t1", op: Op.PURGE }]));
      await flush(1);
      expect([...engine.tasks.keys()]).toEqual(["t2"]);
      await engine.stop();
      const loaded = await (await openPersistence(e.factory)).load();
      expect(loaded.meta.get("cursor:w")).toBe(6n);
      expect(loaded.entities.map((x) => x.row.id)).toEqual(["t2"]);
    });

    it("ignores stale and duplicate deltas", async () => {
      const { engine, ws } = await boot();
      ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "t1", { title: "v6" })]));
      ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "t1", { title: "dup" })]));
      ws.receive(deltaMsg(4n, 5n, [taskChange(5n, "t1", { title: "stale" })]));
      await flush(1);
      expect(engine.tasks.get("t1")?.title).toBe("v6");
    });

    it("an overlapping delta applies only the changes after the cursor", async () => {
      const { engine, ws } = await boot();
      ws.receive(deltaMsg(5n, 7n, [taskChange(6n, "a"), taskChange(7n, "t1", { title: "v7" })]));
      ws.receive(deltaMsg(5n, 8n, [taskChange(7n, "t1", { title: "again" }), taskChange(8n, "b")]));
      await flush(1);
      expect(engine.tasks.get("t1")?.title).toBe("v7");
      expect(engine.tasks.has("b")).toBe(true);
    });

    it("a gap in sync ids drops the link and reconnects from the cursor", async () => {
      const { engine, e } = await boot();
      e.sockets[0]!.receive(deltaMsg(9n, 10n, [taskChange(10n, "x")]));
      await flush(2);
      expect(engine.tasks.has("x")).toBe(false);
      const ws2 = await connectSocket(e, 1);
      const hello = ws2.sent[0]!.msg;
      expect(hello.case === "hello" && hello.value.subscriptions[0]!.since).toBe(5n);
    });

    it("deltas for another workspace are ignored", async () => {
      const { engine, ws } = await boot();
      ws.receive({ msg: { case: "delta", value: { workspaceId: "other", fromSyncId: 5n, toSyncId: 6n, changes: [taskChange(6n, "z")] } } });
      await flush(1);
      expect(engine.tasks.has("z")).toBe(false);
    });
  });

  describe("reset", () => {
    it("re-bootstraps wholesale, keeps the outbox and resends pending", async () => {
      const { engine, ws, e } = await boot({ syncId: 5n, tasks: [task("t1", { title: "old" }), task("t2")] });
      const m = rename("t1", "mine");
      engine.mutate([m, create("t9", "pending-create")]);
      await until(() => ws.pushes().length === 1);

      e.srv.snapshot = { syncId: 20n, tasks: [task("t1", { title: "server" }), task("t3")] };
      ws.receive({ msg: { case: "resetRequired", value: { workspaceId: "w" } } });
      await flush(3);
      const ws2 = await connectSocket(e, 1);
      expect(e.srv.requests.filter((r) => r === "GET /sync/bootstrap")).toHaveLength(2);
      expect(engine.tasks.has("t2")).toBe(false); // absent from the snapshot: dropped
      expect(engine.tasks.has("t3")).toBe(true);
      expect(engine.tasks.get("t1")?.title).toBe("mine"); // pending rebased onto the new base
      expect(engine.tasks.get("t9")?.title).toBe("pending-create");
      const hello = ws2.sent[0]!.msg;
      expect(hello.case === "hello" && hello.value.subscriptions[0]!.since).toBe(20n);
      await until(() => ws2.pushes().length === 1);
      expect(ws2.pushes()[0]!.mutations.map((x) => x.clientMutId)).toContain(m.clientMutId);
    });

    it("the dropped entities are removed from IndexedDB too", async () => {
      const { ws, e, engine } = await boot({ syncId: 5n, tasks: [task("t1"), task("t2")] });
      e.srv.snapshot = { syncId: 9n, tasks: [task("t1")] };
      ws.receive({ msg: { case: "resetRequired", value: { workspaceId: "w" } } });
      await connectSocket(e, 1);
      await engine.stop();
      const loaded = await (await openPersistence(e.factory)).load();
      expect(loaded.entities.map((x) => x.row.id)).toEqual(["t1"]);
      expect(loaded.meta.get("cursor:w")).toBe(9n);
    });

    it("a 409 from pull in the HTTP fallback also re-bootstraps", async () => {
      env = makeEnv();
      let first = true;
      env.srv.pull = () => {
        if (!first) return { toSyncId: 0n, changes: [], hasMore: false };
        first = false;
        return new Response(new Uint8Array(), { status: 409 });
      };
      await env.engine.start();
      for (let i = 0; i < 3; i++) {
        await until(() => env!.sockets.length > i);
        env.sockets[i]!.fail();
        await vi.advanceTimersByTimeAsync(2000);
      }
      await until(() => env!.srv.requests.includes("GET /sync/pull"));
      await until(() => env!.srv.requests.filter((r) => r === "GET /sync/bootstrap").length === 2);
    });
  });

  describe("reconnect", () => {
    it("backoff schedule bounds", () => {
      for (let n = 0; n < 40; n++) {
        const base = Math.min(30_000, 500 * 2 ** n);
        expect(backoffDelay(n, () => 0)).toBe(base * 0.5);
        expect(backoffDelay(n, () => 0.5)).toBe(base);
        expect(backoffDelay(n, () => 0.999999)).toBeLessThan(base * 1.5);
        expect(backoffDelay(n, () => 0.999999)).toBeGreaterThan(base * 1.49);
      }
      expect(backoffDelay(0)).toBeGreaterThanOrEqual(250);
      expect(backoffDelay(30)).toBeLessThan(45_000);
    });

    it("retries after 500 ms, then 1 s; the schedule resets only after catch-up and 10 s of stable link", async () => {
      env = makeEnv();
      const at = () => env!.sockets.length;
      await env.engine.start();
      await until(() => at() === 1);
      env.sockets[0]!.fail();
      await vi.advanceTimersByTimeAsync(499);
      expect(at()).toBe(1);
      await vi.advanceTimersByTimeAsync(2);
      expect(at()).toBe(2); // 500 ms
      env.sockets[1]!.fail();
      await vi.advanceTimersByTimeAsync(999);
      expect(at()).toBe(2);
      await vi.advanceTimersByTimeAsync(2);
      expect(at()).toBe(3); // 1000 ms
      const ws = env.sockets[2]!;
      ws.open();
      await until(() => ws.sent.length === 1);
      ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
      caughtUp(ws, 1n);
      await vi.advanceTimersByTimeAsync(STABLE_AFTER_MS + 100);
      ws.drop();
      await vi.advanceTimersByTimeAsync(499);
      expect(at()).toBe(3);
      await vi.advanceTimersByTimeAsync(2);
      expect(at()).toBe(4); // back to 500 ms
    });

    it("accept-then-close does not reset the backoff: the exponent keeps growing and the fallback is reached", async () => {
      env = makeEnv();
      const at = () => env!.sockets.length;
      await env.engine.start();
      for (let i = 0; i < 2; i++) {
        await until(() => at() === i + 1);
        const ws = env.sockets[i]!;
        ws.open();
        await until(() => ws.sent.length === 1);
        ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
        await flush(1);
        ws.drop(); // dies right after the ack (before catch-up, far below 10 s)
        const wait = 500 * 2 ** i;
        await vi.advanceTimersByTimeAsync(wait - 2);
        expect(at()).toBe(i + 1);
        await vi.advanceTimersByTimeAsync(4);
        expect(at()).toBe(i + 2);
      }
      // the third unstable session counts as the third failure: HTTP fallback
      const ws = env.sockets[2]!;
      ws.open();
      await until(() => ws.sent.length === 1);
      ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
      await flush(1);
      ws.drop();
      await until(() => env!.srv.requests.includes("GET /sync/pull"));
    });

    it("a caught-up link that dies before 10 s is still unstable", async () => {
      env = makeEnv();
      await env.engine.start();
      await until(() => env!.sockets.length === 1);
      const ws = env.sockets[0]!;
      ws.open();
      await until(() => ws.sent.length === 1);
      ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
      caughtUp(ws, 1n);
      await vi.advanceTimersByTimeAsync(STABLE_AFTER_MS - 1000);
      ws.drop();
      await vi.advanceTimersByTimeAsync(499);
      expect(env.sockets).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(2);
      expect(env.sockets).toHaveLength(2); // 500 ms (first failure)
      env.sockets[1]!.fail();
      await vi.advanceTimersByTimeAsync(999);
      expect(env.sockets).toHaveLength(2); // the exponent grew: 1 s
    });

    it("repeated ResetRequired over WS backs off instead of spinning", async () => {
      env = makeEnv();
      env.srv.snapshot = { syncId: 5n };
      await env.engine.start();
      const bootstraps = () => env!.srv.requests.filter((r) => r === "GET /sync/bootstrap").length;
      for (let i = 0; i < 6; i++) {
        await until(() => env!.sockets.length === i + 1 || bootstraps() > i + 1, `socket ${i}`).catch(() => {});
        const ws = env.sockets[i];
        if (!ws) break;
        ws.open();
        await until(() => ws.sent.length === 1);
        ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
        ws.receive({ msg: { case: "resetRequired", value: { workspaceId: "w" } } });
        await flush(3);
      }
      // two immediate re-bootstraps, then the delays 500 ms, 1 s, ... apply
      const before = env.sockets.length;
      await vi.advanceTimersByTimeAsync(10);
      expect(env.sockets.length).toBe(before);
      expect(env.sockets.length).toBeLessThan(6);
    });

    it("a PushResult that misses a verdict counts as a failure with backoff (no tight resend loop)", async () => {
      const { engine, ws, e } = await boot();
      engine.mutate([rename("t1", "mine")]);
      await until(() => ws.pushes().length === 1);
      ws.receive({ msg: { case: "pushResult", value: { workspaceId: "w", results: [] } } });
      await flush(3);
      expect(ws.closeCalls).toBeGreaterThan(0);
      expect(e.sockets).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(600);
      expect(e.sockets).toHaveLength(2);
      const ws2 = await connectSocket(e, 1);
      await until(() => ws2.pushes().length === 1); // still pending, resent once
      expect(ws.pushes()).toHaveLength(1);
    });

    it("frames that arrive after the session finished are ignored", async () => {
      const { engine, ws } = await boot();
      ws.drop();
      await flush(2);
      ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "ghost")]));
      await flush(1);
      expect(engine.tasks.has("ghost")).toBe(false);
    });

    it("navigator offline: waits for the online event, which retries immediately", async () => {
      const handlers: (() => void)[] = [];
      vi.stubGlobal("addEventListener", (n: string, h: () => void) => n === "online" && handlers.push(h));
      vi.stubGlobal("removeEventListener", () => {});
      const nav = { onLine: false };
      vi.stubGlobal("navigator", nav);
      env = makeEnv();
      await env.engine.start();
      await flush(3);
      expect(env.engine.status).toBe("offline");
      expect(env.sockets).toHaveLength(0);
      nav.onLine = true;
      handlers.forEach((h) => h());
      await until(() => env!.sockets.length === 1);
      expect(env.engine.status).toBe("connecting");
    });

    it("the online event cuts a long backoff short", async () => {
      const handlers: (() => void)[] = [];
      vi.stubGlobal("addEventListener", (n: string, h: () => void) => n === "online" && handlers.push(h));
      vi.stubGlobal("removeEventListener", () => {});
      env = makeEnv();
      await env.engine.start();
      await until(() => env!.sockets.length === 1);
      env.sockets[0]!.fail();
      await flush(2);
      handlers.forEach((h) => h());
      await until(() => env!.sockets.length === 2);
    });

    it("heartbeat: Ping every 25 s", async () => {
      const { ws } = await boot();
      await vi.advanceTimersByTimeAsync(PING_MS);
      expect(ws.pings()).toBe(1);
      ws.receive({ msg: { case: "pong", value: {} } });
      await vi.advanceTimersByTimeAsync(PING_MS);
      expect(ws.pings()).toBe(2);
    });

    it("a link without any frame for 60 s is declared dead and reconnected", async () => {
      const { e, ws } = await boot();
      await vi.advanceTimersByTimeAsync(PING_MS * 3 + 1000);
      expect(ws.closeCalls).toBeGreaterThan(0);
      await until(() => e.sockets.length === 2);
    });

    it("a socket that never answers the Hello is abandoned after the connect timeout", async () => {
      env = makeEnv();
      await env.engine.start();
      await until(() => env!.sockets.length === 1);
      env.sockets[0]!.open();
      await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS + 1);
      expect(env.sockets[0]!.closeCalls).toBe(1);
    });

    it("UpgradeRequired: offline, callback, no further attempts", async () => {
      const onUpgradeRequired = vi.fn();
      env = makeEnv({ onUpgradeRequired });
      await env.engine.start();
      await until(() => env!.sockets.length === 1);
      const ws = env.sockets[0]!;
      ws.open();
      ws.receive({ msg: { case: "upgradeRequired", value: { minProtocolVersion: 2 } } });
      await flush(3);
      expect(env.engine.status).toBe("offline");
      expect(onUpgradeRequired).toHaveBeenCalledWith(2);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(env.sockets).toHaveLength(1);
    });

    const upgrade426 = () =>
      new Response(JSON.stringify({ error: "upgrade_required", min: 4 }), {
        status: 426,
        headers: { "Content-Type": "application/json" },
      });

    it("a 426 from the bootstrap takes the UpgradeRequired path (M5d A23)", async () => {
      const onUpgradeRequired = vi.fn();
      const srv = fakeServer();
      const inner = fakeFetch(srv);
      env = makeEnv(
        {
          onUpgradeRequired,
          fetch: (async (input: RequestInfo | URL, init?: RequestInit) =>
            new URL(String(input)).pathname === "/sync/bootstrap" ? upgrade426() : inner(input, init)) as typeof fetch,
        },
        srv,
      );
      await env.engine.start();
      await until(() => onUpgradeRequired.mock.calls.length === 1);
      await flush(3);
      expect(onUpgradeRequired).toHaveBeenCalledWith(4);
      expect(env.engine.status).toBe("offline");
      await vi.advanceTimersByTimeAsync(300_000);
      expect(env.sockets).toHaveLength(0);
    });

    it("a 426 from the fallback's pull takes the UpgradeRequired path", async () => {
      const onUpgradeRequired = vi.fn();
      env = makeEnv({ onUpgradeRequired });
      env.srv.pull = upgrade426;
      await env.engine.start();
      for (let i = 0; i < 3; i++) {
        await until(() => env!.sockets.length > i);
        env.sockets[i]!.fail();
        await vi.advanceTimersByTimeAsync(1500);
      }
      await until(() => onUpgradeRequired.mock.calls.length === 1);
      expect(onUpgradeRequired).toHaveBeenCalledWith(4);
      expect(env.engine.status).toBe("offline");
      const n = env.srv.requests.length;
      await vi.advanceTimersByTimeAsync(300_000);
      expect(env.srv.requests).toHaveLength(n);
    });

    it("every HTTP sync request sends X-TP-Protocol", async () => {
      env = makeEnv();
      env.srv.pull = (since) => ({ toSyncId: since, changes: [], hasMore: false });
      await env.engine.start();
      for (let i = 0; i < 3; i++) {
        await until(() => env!.sockets.length > i);
        env.sockets[i]!.fail();
        await vi.advanceTimersByTimeAsync(1500);
      }
      await until(() => env!.srv.requests.includes("GET /sync/pull"));
      env.engine.mutate([create("viaPost")]);
      await until(() => env!.srv.requests.includes("POST /sync/push"));
      const calls = vi.mocked(env.opts.fetch!).mock.calls;
      const paths = calls.map(([input]) => new URL(String(input)).pathname);
      expect(paths).toEqual(expect.arrayContaining(["/sync/bootstrap", "/sync/pull", "/sync/push"]));
      for (const [, init] of calls) {
        expect(new Headers(init?.headers).get("X-TP-Protocol")).toBe(String(PROTOCOL_VERSION));
      }
    });
  });

  describe("HTTP fallback", () => {
    async function intoFallback(e: Env) {
      await e.engine.start();
      for (let i = 0; i < 3; i++) {
        await until(() => e.sockets.length > i);
        e.sockets[i]!.fail();
        await vi.advanceTimersByTimeAsync(1500);
      }
    }

    it("after 3 consecutive WS failures: pull polling every 5 s and push via POST", async () => {
      env = makeEnv();
      env.srv.pull = (since) => ({
        toSyncId: since + 1n,
        changes: [taskChange(since + 1n, "p1", { title: "polled" })],
        hasMore: false,
      });
      await intoFallback(env);
      await until(() => env!.srv.requests.includes("GET /sync/pull"));
      expect(env.sockets).toHaveLength(3);
      expect(env.engine.tasks.get("p1")?.title).toBe("polled");
      expect(env.engine.status).toBe("synced"); // pull without has_more and nothing pending
      const pulls = () => env!.srv.requests.filter((r) => r === "GET /sync/pull").length;
      const n = pulls();
      await vi.advanceTimersByTimeAsync(POLL_MS + 100);
      expect(pulls()).toBe(n + 1);

      env.engine.mutate([create("viaPost")]);
      await until(() => env!.srv.requests.includes("POST /sync/push"));
      await flush(3);
      // acked at sync 100: the effect stays until a pull reaches it
      expect(env.engine.tasks.has("viaPost")).toBe(true);
    });

    it("has_more pulls continue at once", async () => {
      env = makeEnv();
      let calls = 0;
      env.srv.pull = (since) => {
        calls++;
        return { toSyncId: since + 1n, changes: [], hasMore: calls < 4 };
      };
      await intoFallback(env);
      await until(() => calls >= 4);
      expect(calls).toBe(4);
    });

    it("retries the WebSocket every 60 s; a failed retry goes straight back to polling", async () => {
      env = makeEnv();
      await intoFallback(env);
      await until(() => env!.srv.requests.includes("GET /sync/pull"));
      expect(env.sockets).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(WS_RETRY_IN_FALLBACK_MS + POLL_MS);
      await until(() => env!.sockets.length === 4);
      env.sockets[3]!.fail();
      const before = env.srv.requests.filter((r) => r === "GET /sync/pull").length;
      await flush(3);
      await until(() => env!.srv.requests.filter((r) => r === "GET /sync/pull").length > before);
      // a successful retry leaves the fallback
      await vi.advanceTimersByTimeAsync(WS_RETRY_IN_FALLBACK_MS + POLL_MS);
      await until(() => env!.sockets.length === 5);
      env.sockets[4]!.open();
      await until(() => env!.sockets[4]!.sent.length === 1);
      env.sockets[4]!.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
      await flush(2);
      const n = env.srv.requests.length;
      await vi.advanceTimersByTimeAsync(POLL_MS * 4);
      expect(env.srv.requests).toHaveLength(n); // no more polling
    });

    it("a POST that fails is retried on the next polling cycle", async () => {
      env = makeEnv();
      let fail = true;
      const ok = env.srv.push;
      env.srv.push = (p) => (fail ? new Response("x", { status: 500 }) : ok(p));
      await intoFallback(env);
      await until(() => env!.srv.requests.includes("GET /sync/pull"));
      env.engine.mutate([create("retry")]);
      await until(() => env!.srv.requests.filter((r) => r === "POST /sync/push").length === 1);
      fail = false;
      await vi.advanceTimersByTimeAsync(POLL_MS + 100);
      await until(() => env!.srv.requests.filter((r) => r === "POST /sync/push").length === 2);
    });
  });

  describe("auth", () => {
    it("401 on bootstrap: offline, onAuthError, no retries until start() is called again", async () => {
      const onAuthError = vi.fn();
      env = makeEnv({ onAuthError });
      env.srv.bootstrapStatus = 401;
      await env.engine.start();
      await until(() => onAuthError.mock.calls.length === 1);
      expect(env.engine.status).toBe("offline");
      await vi.advanceTimersByTimeAsync(300_000);
      expect(env.srv.requests).toEqual(["GET /sync/bootstrap"]);
      expect(env.sockets).toHaveLength(0);

      env.srv.bootstrapStatus = 200;
      await env.engine.start();
      await connectSocket(env);
      expect(env.srv.requests).toHaveLength(2);
      expect(onAuthError).toHaveBeenCalledTimes(1);
    });

    it("a push aborted by the poll's 401 does not turn the status back into connecting", async () => {
      const onAuthError = vi.fn();
      let pull401 = false;
      let pushInFlight = false;
      const srv = fakeServer();
      srv.pull = () => (pull401 ? new Response("no", { status: 401 }) : { toSyncId: 0n, changes: [], hasMore: false });
      const base = fakeFetch(srv);
      const hang: typeof fetch = (input, init) => {
        if (!String(input).includes("/sync/push")) return base(input, init);
        pushInFlight = true;
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        });
      };
      env = makeEnv({ onAuthError, fetch: hang }, srv);
      await env.engine.start();
      for (let i = 0; i < 3; i++) {
        await until(() => env!.sockets.length > i);
        env.sockets[i]!.fail();
        await vi.advanceTimersByTimeAsync(1500);
      }
      await until(() => env!.srv.requests.includes("GET /sync/pull"));
      env.engine.mutate([create("hung")]);
      await until(() => pushInFlight);
      pull401 = true;
      await vi.advanceTimersByTimeAsync(POLL_MS + 100);
      await until(() => onAuthError.mock.calls.length === 1);
      await flush(4);
      expect(env.engine.status).toBe("offline");
    });

    it("401 seen by the fallback's pull ends in the same state", async () => {
      const onAuthError = vi.fn();
      env = makeEnv({ onAuthError });
      env.srv.pull = () => new Response("no", { status: 401 });
      await env.engine.start();
      for (let i = 0; i < 3; i++) {
        await until(() => env!.sockets.length > i);
        env.sockets[i]!.fail();
        await vi.advanceTimersByTimeAsync(1500);
      }
      await until(() => onAuthError.mock.calls.length === 1);
      expect(env.engine.status).toBe("offline");
      const n = env.srv.requests.length;
      await vi.advanceTimersByTimeAsync(300_000);
      expect(env.srv.requests).toHaveLength(n);
    });
  });

  describe("restart and persistence", () => {
    it("cold start renders from IndexedDB before it connects", async () => {
      const factory = new IDBFactory();
      const first = makeEnv({ storage: factory });
      first.srv.snapshot = { syncId: 7n, tasks: [task("t1", { title: "cached" })], lists: [list("l1")] };
      await first.engine.start();
      await connectSocket(first);
      await first.engine.stop();

      let seenAtConnect: { tasks: number; lists: number; status: string } | undefined;
      const sockets: unknown[] = [];
      env = makeEnv({
        storage: factory,
        connect: (url) => {
          const e = env!;
          seenAtConnect ??= { tasks: e.engine.tasks.size, lists: e.engine.lists.size, status: e.engine.status };
          const ws = first.opts.connect!(url);
          sockets.push(ws);
          return ws;
        },
      });
      await env.engine.start();
      expect(env.engine.tasks.get("t1")?.title).toBe("cached"); // rendered when start() resolves
      expect(env.srv.requests).toEqual([]); // no bootstrap on a warm start
      await until(() => sockets.length === 1);
      expect(seenAtConnect).toEqual({ tasks: 1, lists: 1, status: "connecting" });
    });

    it("warm start connects with the persisted cursor and client_id", async () => {
      const factory = new IDBFactory();
      const a = makeEnv({ storage: factory });
      a.srv.snapshot = { syncId: 7n, tasks: [task("t1")] };
      await a.engine.start();
      const wsA = await connectSocket(a);
      wsA.receive(deltaMsg(7n, 9n, [taskChange(9n, "t1", { title: "later" })]));
      await flush(1);
      await a.engine.stop();
      const idA = (wsA.sent[0]!.msg.value as { clientId: string }).clientId;

      const b = makeEnv({ storage: factory });
      env = b;
      await b.engine.start();
      const wsB = await connectSocket(b);
      const hello = wsB.sent[0]!.msg.value as { clientId: string; subscriptions: { since: bigint }[] };
      expect(hello.subscriptions[0]!.since).toBe(9n);
      expect(hello.clientId).toBe(idA);
      expect(b.srv.requests).toEqual([]);
      expect(b.engine.tasks.get("t1")?.title).toBe("later");
    });

    it("the outbox survives a restart: rendered at once, resent in order with the same ids", async () => {
      const factory = new IDBFactory();
      const a = makeEnv({ storage: factory });
      a.srv.snapshot = { syncId: 7n, tasks: [task("t1", { title: "old" })] };
      await a.engine.start();
      await until(() => a.sockets.length === 1); // bootstrapped; the socket never opens
      const m1 = rename("t1", "one");
      const m2 = create("t2", "two");
      a.engine.mutate([m1, m2]);
      await a.engine.stop(); // nothing was sent

      env = makeEnv({ storage: factory });
      await env.engine.start();
      expect(env.engine.tasks.get("t1")?.title).toBe("one");
      expect(env.engine.tasks.get("t2")?.title).toBe("two");
      const ws = await connectSocket(env);
      await until(() => ws.pushes().length === 1);
      expect(ws.pushes()[0]!.mutations.map((m) => m.clientMutId)).toEqual([m1.clientMutId, m2.clientMutId]);
    });

    it("raises the uuidv7 floor above restored mutations (clock went backwards across a reload)", async () => {
      const factory = new IDBFactory();
      const future = 4_000_000_000_000;
      const restored = mut(uuidv7(future), Op.CREATE, "t-future", { task: {} });
      const p = await openPersistence(factory);
      p.queue({ type: "putOutbox", mutation: restored, workspaceId: "w" });
      await p.close();
      resetUuidv7ForTest(); // a fresh page load: generator state is gone
      env = makeEnv({ storage: factory });
      await env.engine.start();
      expect(uuidv7(1_000) > restored.clientMutId).toBe(true);
    });

    it("exposes durability: a database that cannot open leaves the engine working in memory", async () => {
      const onDurabilityLost = vi.fn();
      const broken = {
        open() {
          throw new Error("denied");
        },
      } as unknown as IDBFactory;
      env = makeEnv({ storage: broken, onDurabilityLost });
      await env.engine.start();
      expect(env.engine.durable).toBe(false);
      expect(onDurabilityLost).toHaveBeenCalledTimes(1);
      const ws = await connectSocket(env);
      env.engine.mutate([create("mem")]);
      await until(() => ws.pushes().length === 1);
      expect(env.engine.tasks.has("mem")).toBe(true);
    });

    it("durable is true on a healthy database and flips when another tab upgrades it", async () => {
      const onDurabilityLost = vi.fn();
      env = makeEnv({ onDurabilityLost });
      await env.engine.start();
      expect(env.engine.durable).toBe(true);
      expect(onDurabilityLost).not.toHaveBeenCalled();
      await new Promise<void>((resolve, reject) => {
        const req = env!.factory.open("todopia", 3); // our connection gets a versionchange
        req.onsuccess = () => {
          req.result.close();
          resolve();
        };
        req.onerror = () => reject(req.error);
      });
      await until(() => !env!.engine.durable, "durability loss");
      expect(onDurabilityLost).toHaveBeenCalledTimes(1);
      // and the engine keeps working in memory
      const ws = await connectSocket(env);
      env.engine.mutate([create("after")]);
      await until(() => ws.pushes().length === 1);
    });
  });

  describe("fix round 1", () => {
    it("Change.client_mut_id: the author's own change unmasks a server-normalized row before the Ack", async () => {
      const { engine, ws } = await boot();
      const m = create("t7", "mine");
      engine.mutate([m]);
      await until(() => ws.pushes().length === 1);
      ws.receive(
        deltaMsg(5n, 6n, [{ ...taskChange(6n, "t7", { title: "normalized" }, Op.CREATE), clientMutId: m.clientMutId }]),
      );
      await flush(1);
      expect(engine.tasks.get("t7")?.title).toBe("normalized"); // not masked by the pending CREATE
      ackResult(ws, 6n);
      await flush(2);
      expect(engine.tasks.get("t7")?.title).toBe("normalized");
    });

    it("an acked-awaiting mutation is dropped from the overlay when its own change arrives, even at a later sync id", async () => {
      const { engine, ws } = await boot();
      const m = rename("t1", "mine");
      engine.mutate([m]);
      await until(() => ws.pushes().length === 1);
      ackResult(ws, 9n); // cursor 5 < 9: awaiting
      await flush(2);
      ws.receive(
        deltaMsg(5n, 6n, [{ ...taskChange(6n, "t1", { title: "server-view" }), clientMutId: m.clientMutId }]),
      );
      await flush(1);
      expect(engine.tasks.get("t1")?.title).toBe("server-view");
    });

    it("a restored mutation whose change arrives in catch-up does not mask the row", async () => {
      const factory = new IDBFactory();
      const a = makeEnv({ storage: factory });
      a.srv.snapshot = { syncId: 5n, tasks: [task("t1", { title: "old" })] };
      await a.engine.start();
      await until(() => a.sockets.length === 1);
      const m = rename("t1", "mine");
      a.engine.mutate([m]);
      await a.engine.stop();
      env = makeEnv({ storage: factory });
      await env.engine.start();
      const ws = await connectSocket(env);
      ws.receive(deltaMsg(5n, 6n, [{ ...taskChange(6n, "t1", { title: "later" }), clientMutId: m.clientMutId }], true));
      await flush(1);
      expect(env.engine.tasks.get("t1")?.title).toBe("later");
    });

    it("two engines for different workspaces over one IndexedDB keep their outboxes apart", async () => {
      const factory = new IDBFactory();
      const a = makeEnv({ storage: factory, workspaceId: "w" });
      const b = makeEnv({ storage: factory, workspaceId: "w2" });
      a.srv.snapshot = { syncId: 5n };
      b.srv.snapshot = { syncId: 5n };
      await a.engine.start();
      await b.engine.start();
      await until(() => a.sockets.length === 1 && b.sockets.length === 1);
      const ma = create("ta", "A");
      a.engine.mutate([ma]);
      const mb = mut(uuidv7(), Op.CREATE, "tb", { task: { title: "B", workspaceId: "w2" } });
      b.engine.mutate([mb]);
      await a.engine.stop();
      await b.engine.stop();

      const a2 = makeEnv({ storage: factory, workspaceId: "w" });
      env = a2;
      await a2.engine.start();
      expect(a2.engine.tasks.has("ta")).toBe(true);
      expect(a2.engine.tasks.has("tb")).toBe(false);
      const ws = await connectSocket(a2);
      await until(() => ws.pushes().length === 1);
      expect(ws.pushes()[0]!.mutations.map((m) => m.clientMutId)).toEqual([ma.clientMutId]);
      ackResult(ws, 6n);
      await flush(2);
      await a2.engine.stop();
      const loaded = await (await openPersistence(factory)).load();
      expect(loaded.outbox.map((m) => m.clientMutId)).toEqual([mb.clientMutId]); // w2's entry survived
    });

    it("two engines for the same workspace over one IndexedDB both converge and lose nothing", async () => {
      const factory = new IDBFactory();
      const a = makeEnv({ storage: factory });
      const b = makeEnv({ storage: factory });
      a.srv.snapshot = { syncId: 5n, tasks: [task("t1")] };
      b.srv.snapshot = { syncId: 5n, tasks: [task("t1")] };
      await a.engine.start();
      await b.engine.start();
      const wa = await connectSocket(a);
      const wb = await connectSocket(b);
      a.engine.mutate([create("fromA")]);
      b.engine.mutate([create("fromB")]);
      await until(() => wa.pushes().length === 1 && wb.pushes().length === 1);
      ackResult(wa, 6n);
      ackResult(wb, 7n);
      const both = [taskChange(6n, "fromA", {}, Op.CREATE), taskChange(7n, "fromB", {}, Op.CREATE)];
      wa.receive(deltaMsg(5n, 7n, both, true));
      wb.receive(deltaMsg(5n, 7n, both, true));
      await flush(3);
      for (const e of [a, b]) {
        expect([...e.engine.tasks.keys()].sort()).toEqual(["fromA", "fromB", "t1"]);
        expect(e.engine.status).toBe("synced");
      }
      await a.engine.stop();
      await b.engine.stop();
      const c = makeEnv({ storage: factory });
      env = c;
      await c.engine.start();
      expect([...c.engine.tasks.keys()].sort()).toEqual(["fromA", "fromB", "t1"]);
      const loaded = await (await openPersistence(factory)).load();
      expect(loaded.outbox).toEqual([]);
      expect(loaded.meta.get("cursor:w")).toBe(7n);
    });

    it("stop() during an in-flight push resolves, leaves the entry in the outbox and rejects nothing", async () => {
      const { engine, ws, e } = await boot();
      const m = rename("t1", "mine");
      engine.mutate([m]);
      await until(() => ws.pushes().length === 1);
      await engine.stop();
      const loaded = await (await openPersistence(e.factory)).load();
      expect(loaded.outbox.map((x) => x.clientMutId)).toEqual([m.clientMutId]);
      expect(engine.status).toBe("offline");
    });

    describe("HTTP fallback", () => {
      it("WS <-> HTTP switch with a POST in flight: the POST is aborted and never overlaps a WS push", async () => {
        const srv = fakeServer();
        const real = fakeFetch(srv);
        let postActive = false;
        let aborted = false;
        let wsPushWhileActive = false;
        const held: typeof fetch = async (input, init) => {
          if (String(input).includes("/sync/push")) {
            postActive = true;
            await new Promise<void>((_, rej) =>
              init!.signal!.addEventListener("abort", () => {
                aborted = true;
                postActive = false;
                rej(new DOMException("aborted", "AbortError"));
              }),
            );
          }
          return real(input, init);
        };
        env = makeEnv({ fetch: held }, srv);
        await env.engine.start();
        for (let i = 0; i < 3; i++) {
          await until(() => env!.sockets.length > i);
          env.sockets[i]!.fail();
          await vi.advanceTimersByTimeAsync(1500);
        }
        await until(() => env!.srv.requests.includes("GET /sync/pull"));
        env.engine.mutate([create("racing")]);
        await until(() => postActive);
        // 60 s later the loop tries the WebSocket again
        await vi.advanceTimersByTimeAsync(WS_RETRY_IN_FALLBACK_MS + POLL_MS);
        await until(() => env!.sockets.length === 4);
        expect(aborted).toBe(true);
        const ws = env.sockets[3]!;
        ws.open();
        await until(() => ws.sent.length === 1);
        const watch = setInterval(() => {
          if (postActive && ws.pushes().length > 0) wsPushWhileActive = true;
        }, 1);
        ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
        await until(() => ws.pushes().length === 1);
        clearInterval(watch);
        expect(wsPushWhileActive).toBe(false);
        expect(postActive).toBe(false);
        expect(ws.pushes()[0]!.mutations[0]!.id).toBe("racing");
      });

      it("status in the fallback: synced after a complete pull with an empty outbox, syncing while work is pending", async () => {
        env = makeEnv();
        env.srv.push = () => new Response("x", { status: 500 });
        await env.engine.start();
        for (let i = 0; i < 3; i++) {
          await until(() => env!.sockets.length > i);
          env.sockets[i]!.fail();
          await vi.advanceTimersByTimeAsync(1500);
        }
        await until(() => env!.engine.status === "synced");
        env.engine.mutate([create("stuck")]);
        expect(env.engine.status).toBe("syncing");
        await vi.advanceTimersByTimeAsync(POLL_MS * 2);
        expect(env.engine.status).toBe("syncing"); // push keeps failing
      });
    });

    describe("HTTP errors", () => {
      it.each([403, 404])("%i on bootstrap: onAccessError, offline, no retries until start() is called again", async (status) => {
        const onAccessError = vi.fn();
        env = makeEnv({ onAccessError });
        env.srv.bootstrapStatus = status;
        await env.engine.start();
        await until(() => onAccessError.mock.calls.length === 1);
        expect(onAccessError).toHaveBeenCalledWith({ status });
        expect(env.engine.status).toBe("offline");
        await vi.advanceTimersByTimeAsync(300_000);
        expect(env.srv.requests).toEqual(["GET /sync/bootstrap"]);
        env.srv.bootstrapStatus = 200;
        await env.engine.start();
        await connectSocket(env);
        expect(onAccessError).toHaveBeenCalledTimes(1);
      });

      it("bootstrap requires status 200: a 204 is a failure that is retried", async () => {
        env = makeEnv();
        env.srv.bootstrapStatus = 204;
        await env.engine.start();
        await until(() => env!.srv.requests.length === 1);
        await vi.advanceTimersByTimeAsync(600);
        expect(env.srv.requests.length).toBeGreaterThanOrEqual(2);
        expect(env.sockets).toHaveLength(0);
        expect(env.engine.tasks.size).toBe(0);
      });
    });
  });

  describe("fix round 2", () => {
    it("a reset replaces persisted state: server restored to a lower sync id ends with IndexedDB = server state", async () => {
      const factory = new IDBFactory();
      const s1 = makeEnv({ storage: factory });
      s1.srv.snapshot = { syncId: 100n, tasks: [task("gone"), task("keep", { title: "v100" })] };
      await s1.engine.start();
      await connectSocket(s1);
      await s1.engine.stop();

      const s2 = makeEnv({ storage: factory });
      s2.srv.snapshot = { syncId: 50n, tasks: [task("keep", { title: "v50" })] }; // restored backup
      await s2.engine.start();
      const ws = await connectSocket(s2);
      expect(s2.engine.tasks.get("keep")?.title).toBe("v100"); // hydrated, not yet reset
      ws.receive({ msg: { case: "resetRequired", value: { workspaceId: "w" } } });
      await connectSocket(s2, 1);
      expect([...s2.engine.tasks.keys()]).toEqual(["keep"]);
      await s2.engine.stop();

      const disk = await (await openPersistence(factory)).load();
      expect(disk.entities.map((e) => e.row.id)).toEqual(["keep"]);
      expect((disk.entities[0]!.row as { title: string }).title).toBe("v50");
      expect(disk.meta.get("cursor:w")).toBe(50n);

      env = makeEnv({ storage: factory });
      await env.engine.start();
      const ws3 = await connectSocket(env);
      const hello = ws3.sent[0]!.msg;
      expect(hello.case === "hello" && hello.value.subscriptions[0]!.since).toBe(50n);
      expect(env.engine.tasks.get("keep")?.title).toBe("v50");
    });

    it("unmasking follows only the mutation's own entity: a cascade child with the same client_mut_id does not", async () => {
      const { engine, ws } = await boot({ syncId: 5n, tasks: [task("t1", { title: "old" }), task("child")] });
      const m = rename("t1", "mine");
      engine.mutate([m]);
      await until(() => ws.pushes().length === 1);
      ws.receive(deltaMsg(5n, 6n, [{ ...taskChange(6n, "child", { title: "cascaded" }), clientMutId: m.clientMutId }]));
      await flush(1);
      expect(engine.tasks.get("t1")?.title).toBe("mine"); // own row has not arrived yet
      ws.receive(deltaMsg(6n, 7n, [{ ...taskChange(7n, "t1", { title: "server" }), clientMutId: m.clientMutId }]));
      await flush(1);
      expect(engine.tasks.get("t1")?.title).toBe("server");
    });

    describe("HTTP fallback", () => {
      async function intoFallback(e: Env) {
        await e.engine.start();
        for (let i = 0; i < 3; i++) {
          await until(() => e.sockets.length > i);
          e.sockets[i]!.fail();
          await vi.advanceTimersByTimeAsync(1500);
        }
      }

      it.each([
        ["503 pulls", (srv: Env["srv"]) => void (srv.pull = () => new Response("x", { status: 503 }))],
        ["a rejecting fetch", null],
      ])("%s: status leaves 'synced' and returns after a successful pull", async (_name, breakPull) => {
        const srv = fakeServer();
        let down = false;
        const real = fakeFetch(srv);
        const flaky: typeof fetch = async (...a) => {
          if (down && String(a[0]).includes("/sync/pull")) {
            if (breakPull === null) throw new TypeError("network down");
            return new Response("x", { status: 503 });
          }
          return real(...a);
        };
        env = makeEnv({ fetch: flaky }, srv);
        await intoFallback(env);
        await until(() => env!.engine.status === "synced");
        down = true;
        await vi.advanceTimersByTimeAsync(POLL_MS + 100);
        await flush(2);
        expect(env.engine.status).toBe("connecting");
        down = false;
        await vi.advanceTimersByTimeAsync(40_000);
        await until(() => env!.engine.status === "synced");
      });

      it("a failed pull while navigator reports offline shows 'offline'", async () => {
        const srv = fakeServer();
        let down = false;
        const real = fakeFetch(srv);
        const flaky: typeof fetch = async (...a) => {
          if (down && String(a[0]).includes("/sync/pull")) throw new TypeError("network down");
          return real(...a);
        };
        env = makeEnv({ fetch: flaky }, srv);
        await intoFallback(env);
        await until(() => env!.engine.status === "synced");
        down = true;
        vi.stubGlobal("navigator", { onLine: false });
        await vi.advanceTimersByTimeAsync(POLL_MS + 100);
        await flush(2);
        expect(env.engine.status).toBe("offline");
      });

      it("a failed POST leaves 'synced' too (the engine is not synced with work pending)", async () => {
        env = makeEnv();
        env.srv.push = () => new Response("x", { status: 503 });
        await intoFallback(env);
        await until(() => env!.engine.status === "synced");
        env.engine.mutate([create("stuck")]);
        await until(() => env!.srv.requests.includes("POST /sync/push"));
        await flush(3);
        expect(env.engine.status).not.toBe("synced");
      });

      it("retries the WebSocket on schedule even when every poll fails", async () => {
        const srv = fakeServer();
        srv.pull = () => new Response("x", { status: 503 });
        env = makeEnv({}, srv);
        await intoFallback(env);
        expect(env.sockets).toHaveLength(3);
        await vi.advanceTimersByTimeAsync(WS_RETRY_IN_FALLBACK_MS + 35_000);
        expect(env.sockets.length).toBeGreaterThanOrEqual(4);
      });

      it("only a complete pull (has_more = false) resets the backoff, not any 200", async () => {
        const srv = fakeServer();
        const pulls: number[] = [];
        const script = [503, 200, 503, 200];
        srv.pull = () => {
          const kind = script[pulls.length] ?? 200;
          pulls.push(Date.now());
          return kind === 503
            ? new Response("x", { status: 503 })
            : { toSyncId: 0n, changes: [], hasMore: pulls.length === 2 };
        };
        env = makeEnv({}, srv);
        await intoFallback(env);
        await until(() => pulls.length === 1); // 503: waits backoff(2) = 2 s
        await vi.advanceTimersByTimeAsync(2100);
        await until(() => pulls.length === 3); // 200 has_more=true then immediately 503
        await vi.advanceTimersByTimeAsync(6000);
        // backoff(2) = 2 s before pull 2, then (the has_more 200 did not reset it) backoff(3) = 4 s
        expect(pulls[3]! - pulls[2]!).toBe(4000);
      });

      it("a push that is rejected after a new link opened is retried on that link", async () => {
        const srv = fakeServer();
        const real = fakeFetch(srv);
        let release: (() => void) | undefined;
        const stuck: typeof fetch = async (input, init) => {
          if (String(input).includes("/sync/push")) {
            await new Promise<void>((_, rej) => {
              release = () => rej(new TypeError("late network error")); // ignores the abort signal
            });
          }
          return real(input, init);
        };
        env = makeEnv({ fetch: stuck }, srv);
        await intoFallback(env);
        await until(() => srv.requests.includes("GET /sync/pull"));
        env.engine.mutate([create("late")]);
        await until(() => release !== undefined);
        await vi.advanceTimersByTimeAsync(WS_RETRY_IN_FALLBACK_MS + POLL_MS);
        await until(() => env!.sockets.length === 4);
        const ws = env.sockets[3]!;
        ws.open();
        await until(() => ws.sent.length === 1);
        ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
        await flush(3);
        expect(ws.pushes()).toHaveLength(0); // the old POST has not settled yet
        release!();
        await until(() => ws.pushes().length === 1);
        expect(ws.pushes()[0]!.mutations[0]!.id).toBe("late");
      });
    });
  });
});
