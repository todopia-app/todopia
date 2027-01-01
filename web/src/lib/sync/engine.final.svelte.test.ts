import { flushSync } from "svelte";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { openPersistence } from "./persistence";
import { POLL_MS } from "./transport";
import {
  connectSocket,
  flush,
  makeEnv,
  until,
  type Env,
} from "../../../test/sync-harness";
import { list, mut, task } from "../../../test/sync-fixtures";

// Final-review fix wave: 503 handling, known-kind re-bootstrap, WS "forbidden" and 4401, pagehide flush,
// public indexes.

let env: Env | undefined;

beforeEach(() => {
  resetUuidv7ForTest();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});
afterEach(async () => {
  await env?.engine.stop();
  env = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const create = (id: string, title = id) => mut(uuidv7(), Op.CREATE, id, { task: { title } });

async function intoFallback(e: Env) {
  await e.engine.start();
  for (let i = 0; i < 3; i++) {
    await until(() => e.sockets.length > i);
    e.sockets[i]!.fail();
    await vi.advanceTimersByTimeAsync(1500);
  }
}

describe("503 is a retryable outage, never a sign-out", () => {
  const unavailable = () => new Response('{"error":"unavailable"}', { status: 503 });

  it("bootstrap", async () => {
    const onAuthError = vi.fn();
    env = makeEnv({ onAuthError });
    env.srv.bootstrapStatus = 503;
    await env.engine.start();
    await vi.advanceTimersByTimeAsync(60_000);
    const boots = () => env!.srv.requests.filter((r) => r === "GET /sync/bootstrap").length;
    expect(boots()).toBeGreaterThan(2);
    expect(onAuthError).not.toHaveBeenCalled();
    expect(env.engine.status).not.toBe("synced");
    env.srv.bootstrapStatus = 200;
    await vi.advanceTimersByTimeAsync(40_000);
    await connectSocket(env, env.sockets.length - 1);
    expect(onAuthError).not.toHaveBeenCalled();
  });

  it("pull in the HTTP fallback", async () => {
    const onAuthError = vi.fn();
    env = makeEnv({ onAuthError });
    env.srv.pull = unavailable;
    await intoFallback(env);
    const pulls = () => env!.srv.requests.filter((r) => r === "GET /sync/pull").length;
    await until(() => pulls() >= 1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(pulls()).toBeGreaterThan(2);
    expect(onAuthError).not.toHaveBeenCalled();
  });

  it("POST in the HTTP fallback", async () => {
    const onAuthError = vi.fn();
    let ok = false;
    env = makeEnv({ onAuthError });
    const real = env.srv.push;
    env.srv.push = (p) => (ok ? real(p) : unavailable());
    await intoFallback(env);
    await until(() => env!.srv.requests.includes("GET /sync/pull"));
    env.engine.mutate([create("t-503")]);
    const posts = () => env!.srv.requests.filter((r) => r === "POST /sync/push").length;
    await until(() => posts() >= 1);
    await vi.advanceTimersByTimeAsync(POLL_MS * 4);
    expect(posts()).toBeGreaterThan(1);
    expect(onAuthError).not.toHaveBeenCalled();
    ok = true;
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    await flush(4);
    expect(onAuthError).not.toHaveBeenCalled();
  });
});

describe("known entity kinds", () => {
  async function seed(factory: IDBFactory, kinds: string | undefined) {
    const p = await openPersistence(factory);
    p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
    if (kinds !== undefined) p.queue({ type: "putMeta", key: "kinds:w", value: kinds });
    p.queue({ type: "putEntity", kind: "task", row: task("stale"), rev: 9n });
    await p.close();
  }

  it("a stored set that differs from the engine's forces a full bootstrap and is updated", async () => {
    const storage = new IDBFactory();
    await seed(storage, "list");
    env = makeEnv({ storage });
    env.srv.snapshot = { syncId: 20n, tasks: [task("fresh")] };
    await env.engine.start();
    const ws = await connectSocket(env);
    expect(env.srv.requests).toEqual(["GET /sync/bootstrap"]);
    expect(env.engine.tasks.has("stale")).toBe(false);
    expect(env.engine.tasks.has("fresh")).toBe(true);
    const hello = ws.sent[0]!.msg;
    if (hello.case !== "hello") throw new Error("no hello");
    expect(hello.value.subscriptions[0]!.since).toBe(20n);
    await env.engine.stop();
    const loaded = await (await openPersistence(storage)).load();
    expect(loaded.meta.get("kinds:w")).toBe("attachment,calendar_account,entitlement,external_calendar,external_event,goal,goal_checkin,life_record,list,tag,task,task_tag,user_settings+trash");
    env = undefined;
  });

  it("a failed bootstrap does not record the set, so the next start bootstraps again", async () => {
    const storage = new IDBFactory();
    await seed(storage, "list");
    env = makeEnv({ storage });
    env.srv.bootstrapStatus = 503;
    await env.engine.start();
    await until(() => env!.srv.requests.includes("GET /sync/bootstrap"));
    await flush(4);
    await env.engine.stop();
    const loaded = await (await openPersistence(storage)).load();
    expect(loaded.meta.get("kinds:w")).toBe("list");

    env = makeEnv({ storage });
    env.srv.snapshot = { syncId: 20n, tasks: [task("fresh")] };
    await env.engine.start();
    await connectSocket(env);
    expect(env.srv.requests).toEqual(["GET /sync/bootstrap"]);
    expect(env.engine.tasks.has("stale")).toBe(false);
  });

  it("a cursor without a stored set also bootstraps", async () => {
    const storage = new IDBFactory();
    await seed(storage, undefined);
    env = makeEnv({ storage });
    await env.engine.start();
    await connectSocket(env);
    expect(env.srv.requests).toEqual(["GET /sync/bootstrap"]);
  });

  it("the same set does not bootstrap again", async () => {
    const storage = new IDBFactory();
    await seed(storage, "attachment,calendar_account,entitlement,external_calendar,external_event,goal,goal_checkin,life_record,list,tag,task,task_tag,user_settings+trash");
    env = makeEnv({ storage });
    await env.engine.start();
    const ws = await connectSocket(env);
    expect(env.srv.requests).toEqual([]);
    expect(env.engine.tasks.has("stale")).toBe(true);
    const hello = ws.sent[0]!.msg;
    if (hello.case !== "hello") throw new Error("no hello");
    expect(hello.value.subscriptions[0]!.since).toBe(9n);
  });
});

describe("WebSocket close reasons", () => {
  it('a policy-violation close "forbidden" halts at once like an HTTP 403', async () => {
    const onAccessError = vi.fn();
    env = makeEnv({ onAccessError });
    await env.engine.start();
    await until(() => env!.sockets.length === 1);
    const ws = env.sockets[0]!;
    ws.open();
    await until(() => ws.sent.length === 1);
    ws.drop(1008, "forbidden");
    await until(() => onAccessError.mock.calls.length === 1);
    expect(onAccessError).toHaveBeenCalledWith({ status: 403 });
    expect(env.engine.status).toBe("offline");
    await vi.advanceTimersByTimeAsync(300_000);
    expect(env.sockets).toHaveLength(1);
    // start() resumes
    await env.engine.start();
    await until(() => env!.sockets.length === 2);
  });

  it("a close with 4401 (session revoked) is an HTTP 401: onAuthError once, no reconnect", async () => {
    const onAuthError = vi.fn();
    const onAccessError = vi.fn();
    env = makeEnv({ onAuthError, onAccessError });
    await env.engine.start();
    await until(() => env!.sockets.length === 1);
    const ws = env.sockets[0]!;
    ws.open();
    await until(() => ws.sent.length === 1);
    ws.drop(4401, "unauthenticated");
    await until(() => onAuthError.mock.calls.length === 1);
    expect(env.engine.status).toBe("offline");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(env.sockets).toHaveLength(1);
    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(onAccessError).not.toHaveBeenCalled();
  });

  it("other closes (including other 1008 reasons) still back off and retry", async () => {
    const onAccessError = vi.fn();
    env = makeEnv({ onAccessError });
    await env.engine.start();
    await until(() => env!.sockets.length === 1);
    env.sockets[0]!.open();
    await until(() => env!.sockets[0]!.sent.length === 1);
    env.sockets[0]!.drop(1008, "slow consumer");
    await vi.advanceTimersByTimeAsync(2000);
    await until(() => env!.sockets.length === 2);
    expect(onAccessError).not.toHaveBeenCalled();
  });
});

describe("flush on page hide", () => {
  function fakePage() {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    // Resolved at call time so tests can spy on the target's methods.
    vi.stubGlobal("addEventListener", (...a: Parameters<EventTarget["addEventListener"]>) => win.addEventListener(...a));
    vi.stubGlobal("removeEventListener", (...a: Parameters<EventTarget["removeEventListener"]>) => win.removeEventListener(...a));
    vi.stubGlobal("document", doc);
    return { win, doc };
  }
  const stored = async (e: Env) => (await (await openPersistence(e.factory)).load()).outbox.length;

  it("pagehide and visibilitychange->hidden write the buffered state without waiting for a frame", async () => {
    const { win, doc } = fakePage();
    env = makeEnv();
    await env.engine.start();
    await connectSocket(env);
    env.engine.mutate([create("a")]);
    expect(await stored(env)).toBe(0); // still buffered (frame timers are faked)
    win.dispatchEvent(new Event("pagehide"));
    await until(() => env!.sockets.length > 0); // let IDB work run
    await flush(8);
    // (the push is in flight, so the entry is still in the outbox)
    expect(await stored(env)).toBe(1);

    env.engine.mutate([create("b")]);
    // visible: does nothing
    doc.dispatchEvent(new Event("visibilitychange"));
    await flush(4);
    expect(await stored(env)).toBe(1);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    await flush(8);
    expect(await stored(env)).toBe(2);
  });

  it("hide hooks run before the flush: a hook's mutation is in the first flush's batch (ADR 0010)", async () => {
    const { win, doc } = fakePage();
    env = makeEnv();
    await env.engine.start();
    await connectSocket(env); // the bootstrap is done (its replace would flush the queue too)
    const ran: string[] = [];
    env.engine.onHide(() => {
      ran.push("throws");
      throw new Error("faulty hook");
    });
    env.engine.onHide(() => {
      ran.push("mutates");
      env!.engine.mutate([create("h")]);
    });
    // Nothing else flushes: the frame timers are faked, so a write queued after the flush would
    // stay buffered.
    win.dispatchEvent(new Event("pagehide"));
    expect(ran).toEqual(["throws", "mutates"]);
    await flush(8);
    const loaded = await (await openPersistence(env.factory)).load();
    // (the push is in flight, so the entry is still in the outbox)
    expect(loaded.outbox.map((m) => m.id)).toEqual(["h"]);

    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(ran).toEqual(["throws", "mutates", "throws", "mutates"]);
    await flush(8);
    expect(await stored(env)).toBe(2);
  });

  it("the handler itself issues the outbox puts, a hook's mutation included: nothing waits for a read or a later task (ADR 0010 amendment)", async () => {
    const { win } = fakePage();
    env = makeEnv();
    await env.engine.start();
    await connectSocket(env);
    const a = create("a");
    env.engine.mutate([a]);
    const h = create("h");
    env.engine.onHide(() => env!.engine.mutate([h]));
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    try {
      win.dispatchEvent(new Event("pagehide"));
      // Synchronously after the event: both entries were handed to IndexedDB.
      expect(put.mock.calls.map((c) => (c[0] as { id: string }).id)).toEqual([a.clientMutId, h.clientMutId]);
    } finally {
      put.mockRestore();
    }
    await flush(8);
    expect(await stored(env)).toBe(2);
  });

  it("an unsubscribed hide hook is not called", async () => {
    const { win } = fakePage();
    env = makeEnv();
    await env.engine.start();
    const hook = vi.fn();
    const off = env.engine.onHide(hook);
    off();
    win.dispatchEvent(new Event("pagehide"));
    expect(hook).not.toHaveBeenCalled();
  });

  it("the listeners are removed on stop", async () => {
    const { win, doc } = fakePage();
    const add = vi.spyOn(win, "addEventListener");
    const addDoc = vi.spyOn(doc, "addEventListener");
    env = makeEnv();
    await env.engine.start();
    expect(add.mock.calls.some((c) => c[0] === "pagehide")).toBe(true);
    expect(addDoc.mock.calls.some((c) => c[0] === "visibilitychange")).toBe(true);
    const rm = vi.spyOn(win, "removeEventListener");
    const rmDoc = vi.spyOn(doc, "removeEventListener");
    await env.engine.stop();
    expect(rm.mock.calls.some((c) => c[0] === "pagehide")).toBe(true);
    expect(rmDoc.mock.calls.some((c) => c[0] === "visibilitychange")).toBe(true);
  });
});

describe("public indexes", () => {
  async function boot() {
    env = makeEnv();
    env.srv.snapshot = {
      syncId: 5n,
      lists: [
        list("l1", { sortKey: "b" }),
        list("l2", { sortKey: "a" }),
        list("l3", { sortKey: "a", parentId: "l1" }),
      ],
      tasks: [
        task("t1", { listId: "l1", sortKey: "b" }),
        task("t2", { listId: "l1", sortKey: "Z" }),
        task("t3", { listId: "l1", sortKey: "a", parentTaskId: "t1" }),
        task("t4", { listId: "l2", sortKey: "a" }),
      ],
    };
    await env.engine.start();
    const ws = await connectSocket(env);
    return { engine: env.engine, ws };
  }

  it("tasksIn, childrenOf and listsIn are ordered by sort key then id", async () => {
    const { engine } = await boot();
    // byte order: "Z" < "a" < "b"; task t3 is a child of t1 but still belongs to list l1
    expect(engine.tasksIn("l1").map((t) => t.id)).toEqual(["t2", "t3", "t1"]);
    expect(engine.tasksIn("l2").map((t) => t.id)).toEqual(["t4"]);
    expect(engine.tasksIn("nope")).toEqual([]);
    expect(engine.childrenOf("t1").map((t) => t.id)).toEqual(["t3"]);
    expect(engine.childrenOf("t2")).toEqual([]);
    expect(engine.listsIn(null).map((l) => l.id)).toEqual(["l2", "l1"]);
    expect(engine.listsIn("l1").map((l) => l.id)).toEqual(["l3"]);
  });

  it("includes trashed rows (the caller filters)", async () => {
    const { engine } = await boot();
    engine.mutate([mut(uuidv7(), Op.DELETE, "t2", { trashBatchId: "b1" })]);
    expect(engine.tasksIn("l1").map((t) => t.id)).toContain("t2");
    expect(engine.tasksIn("l1").find((t) => t.id === "t2")?.deletedAt).toBeDefined();
  });

  it("is reactive: new rows, moves and sort-key changes re-run readers", async () => {
    const { engine } = await boot();
    const seen: string[][] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push(engine.tasksIn("l1").map((t) => t.id));
      });
    });
    flushSync();
    expect(seen.at(-1)).toEqual(["t2", "t3", "t1"]);

    engine.mutate([create("t9")]); // listId from the fixture is "l1"; sortKey "a"
    flushSync();
    expect(seen.at(-1)).toContain("t9");

    engine.mutate([
      mut(uuidv7(), Op.UPDATE, "t1", { task: { sortKey: "0" }, paths: ["sort_key"] }),
    ]);
    flushSync();
    expect(seen.at(-1)![0]).toBe("t1");

    engine.mutate([
      mut(uuidv7(), Op.UPDATE, "t1", { task: { listId: "l2" }, paths: ["list_id"] }),
    ]);
    flushSync();
    expect(seen.at(-1)).not.toContain("t1");
    stop();
  });
});
