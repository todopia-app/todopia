import { create as createMsg } from "@bufbuild/protobuf";
import { flushSync } from "svelte";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { EntityKind, Op, Plan, RejectCode } from "../core/pb/todopia/sync/v1/entities_pb";
import { ackResult, connectSocket, deltaMsg, flush, makeEnv, until, type Env, type FakeWS } from "../../../test/sync-harness";
import { DEAD_AFTER_MS, POLL_MS, WS_RETRY_IN_FALLBACK_MS } from "./transport";
import { PushResultSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import { entitlement, list, mut, settings, task, ts } from "../../../test/sync-fixtures";

// Held mutations (billing spec §5.4, ADR 0064): a PAYMENT_REQUIRED verdict is not a rollback. The mutation stays in
// the outbox and the overlay, marked held; while anything is held only settings mutations are sent; the marks are
// cleared when the account's entitlement row arrives with access, or when a new link opens (one resend per link).

let env: Env | undefined;

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-04T12:00:00Z");
// Long enough for a back-off reconnect or a resend, short of the silent link's death (the fake server never pings).
const QUIET = DEAD_AFTER_MS - 5_000;
const expired = () => entitlement({ plan: Plan.TRIAL, accessUntil: ts(NOW - DAY) });

beforeEach(() => {
  resetUuidv7ForTest();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
});
afterEach(async () => {
  await env?.engine.stop();
  env = undefined;
  vi.useRealTimers();
});

const create = (id: string) => mut(uuidv7(), Op.CREATE, id, { task: { title: id } });

/** The server's answer to the last push: PAYMENT_REQUIRED for every data mutation, an ack for settings. */
function paymentRequired(ws: FakeWS, syncId = 100n): void {
  const p = ws.pushes().at(-1)!;
  ws.receive({
    msg: {
      case: "pushResult",
      value: {
        workspaceId: "w",
        results: p.mutations.map((m) =>
          m.entity === EntityKind.USER_SETTINGS
            ? { clientMutId: m.clientMutId, result: { case: "ack" as const, value: { syncId } } }
            : { clientMutId: m.clientMutId, result: { case: "reject" as const, value: { code: RejectCode.PAYMENT_REQUIRED, message: "payment required" } } },
        ),
      },
    },
  });
}

async function boot(storage = new IDBFactory()) {
  env = makeEnv({ storage });
  env.srv.snapshot = { syncId: 5n, lists: [list("l1")], tasks: [task("t0")], userSettings: [settings("s1", "u1")], entitlements: [expired()] };
  await env.engine.start();
  return env;
}

/** Start, make a task, connect, and answer its push with PAYMENT_REQUIRED. */
async function heldCreate(storage?: IDBFactory) {
  const e = await boot(storage);
  const m = create("t1");
  e.engine.mutate([m]);
  const ws = await connectSocket(e);
  await until(() => ws.pushes().length === 1);
  paymentRequired(ws);
  await until(() => e.engine.held === 1);
  return { e, ws, m };
}

describe("PAYMENT_REQUIRED holds the mutation", () => {
  it("paymentRequiredIsHeldNotRolledBack", async () => {
    const rejects = vi.fn();
    const e = await boot();
    e.engine.onReject(rejects);
    const m = create("t1");
    e.engine.mutate([m]);
    const ws = await connectSocket(e);
    await until(() => ws.pushes().length === 1);
    paymentRequired(ws);
    await until(() => e.engine.held === 1);

    expect(e.engine.tasks.get("t1")?.title).toBe("t1"); // still in the overlay
    expect(e.engine.pending).toBe(1); // still unsynced: sign-out would lose it
    expect(rejects).not.toHaveBeenCalled();
    // No back-off loop: a held mutation is a verdict, not a missing one; nothing is resent on this link.
    await vi.advanceTimersByTimeAsync(QUIET);
    expect(ws.pushes()).toHaveLength(1);
    expect(e.sockets).toHaveLength(1);
    expect(e.engine.held).toBe(1);
  });

  it("held is reactive", async () => {
    const e = await boot();
    const seen: number[] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push(e.engine.held);
      });
    });
    flushSync();
    e.engine.mutate([create("t1")]);
    const ws = await connectSocket(e);
    await until(() => ws.pushes().length === 1);
    paymentRequired(ws);
    await until(() => e.engine.held === 1);
    flushSync();
    expect(seen).toEqual([0, 1]);
    stop();
  });

  it("heldSkippedThenSettingsSent", async () => {
    const { e, ws, m } = await heldCreate();
    const update = mut(uuidv7(), Op.UPDATE, "t1", { task: { title: "renamed" }, paths: ["title"] });
    const pref = mut(uuidv7(), Op.UPDATE, "s1", { settings: { userId: "u1", defaultDurationMin: 30 }, paths: ["default_duration_min"] });
    e.engine.mutate([update, pref]);
    await until(() => ws.pushes().length === 2);
    // Only the settings mutation goes: the held CREATE and the UPDATE behind it wait, in order.
    expect(ws.pushes()[1]!.mutations.map((x) => x.clientMutId)).toEqual([pref.clientMutId]);
    ackResult(ws, 6n);
    await until(() => e.engine.pending === 2);
    await vi.advanceTimersByTimeAsync(QUIET);
    expect(ws.pushes()).toHaveLength(2);
    expect(e.engine.tasks.get("t1")?.title).toBe("renamed");
    expect(e.engine.held).toBe(1);
    expect(e.engine.pending).toBe(2);
    expect(m.clientMutId).not.toBe(update.clientMutId);
  });

  it("statusCountsOnlySendableWhileHeld", async () => {
    // Android's sendableCount: held entries, and the data waiting behind them, are no pending work on this link — the
    // status reads synced once caught up (the banner explains the held edits), so a reveal or a reconcile waiting for
    // `synced` is not blocked. A settings mutation still to send keeps it syncing until its ack.
    const { e, ws } = await heldCreate();
    ws.receive(deltaMsg(5n, 5n, [], true));
    await until(() => e.engine.status === "synced");
    e.engine.mutate([mut(uuidv7(), Op.UPDATE, "t1", { task: { title: "renamed" }, paths: ["title"] })]);
    await flush(2);
    expect(e.engine.status).toBe("synced");
    expect(e.engine.pending).toBe(2); // still unsynced: sign-out would lose them
    e.engine.mutate([mut(uuidv7(), Op.UPDATE, "s1", { settings: { userId: "u1", defaultDurationMin: 30 }, paths: ["default_duration_min"] })]);
    expect(e.engine.status).toBe("syncing");
    await until(() => ws.pushes().length === 2);
    ackResult(ws, 6n);
    ws.receive(deltaMsg(5n, 6n, [], true));
    await until(() => e.engine.status === "synced");
    expect(e.engine.held).toBe(1);
  });

  it("heldSurvivesReloadAndSyncsAfterAccess", async () => {
    const storage = new IDBFactory();
    const first = await heldCreate(storage);
    await first.e.engine.stop();

    // Reload: the outbox is restored, the hold is not; the first push learns it again.
    const e = makeEnv({ storage });
    env = e;
    await e.engine.start();
    expect(e.engine.pending).toBe(1);
    expect(e.engine.held).toBe(0);
    expect(e.engine.tasks.get("t1")?.title).toBe("t1");
    const ws = await connectSocket(e);
    await until(() => ws.pushes().length === 1);
    expect(ws.pushes()[0]!.mutations.map((x) => x.clientMutId)).toEqual([first.m.clientMutId]);
    paymentRequired(ws);
    await until(() => e.engine.held === 1);

    // A delta without the entitlement, or with one that still has no access, releases nothing.
    ws.receive(deltaMsg(5n, 6n, [{ syncId: 6n, entity: EntityKind.TASK, entityId: "t9", op: Op.CREATE, clientMutId: "", row: { case: "task", value: task("t9") } }]));
    ws.receive(deltaMsg(6n, 7n, [{ syncId: 7n, entity: EntityKind.ENTITLEMENT, entityId: "u1", op: Op.UPDATE, clientMutId: "", row: { case: "entitlement", value: expired() } }]));
    await flush();
    expect(e.engine.tasks.has("t9")).toBe(true);
    expect(ws.pushes()).toHaveLength(1);
    expect(e.engine.held).toBe(1);

    // The subscription's row: access until tomorrow. The held CREATE goes out and is acked.
    const paid = entitlement({ plan: Plan.PRO_YEARLY, accessUntil: ts(NOW + DAY), renews: true });
    ws.receive(deltaMsg(7n, 8n, [{ syncId: 8n, entity: EntityKind.ENTITLEMENT, entityId: "u1", op: Op.UPDATE, clientMutId: "", row: { case: "entitlement", value: paid } }]));
    await until(() => ws.pushes().length === 2);
    expect(e.engine.held).toBe(0);
    expect(ws.pushes()[1]!.mutations.map((x) => x.clientMutId)).toEqual([first.m.clientMutId]);
    ackResult(ws, 9n);
    await until(() => e.engine.pending === 0);
    expect(e.engine.entitlements()).toEqual([paid]);
  });

  it("newLinkResendsHeldOnce", async () => {
    const { e, ws, m } = await heldCreate();
    ws.drop();
    const ws2 = await connectSocket(e, 1, 600);
    await until(() => ws2.pushes().length === 1);
    expect(ws2.pushes()[0]!.mutations.map((x) => x.clientMutId)).toEqual([m.clientMutId]);
    paymentRequired(ws2);
    await until(() => e.engine.held === 1);
    await vi.advanceTimersByTimeAsync(QUIET);
    expect(ws2.pushes()).toHaveLength(1); // once per link
    expect(e.sockets).toHaveLength(2);
    expect(e.engine.pending).toBe(1);
  });

  it("httpFallbackResendsHeldOncePerSession", async () => {
    // The HTTP fallback calls open() before every poll of one session: that is not a new link.
    const storage = new IDBFactory();
    env = makeEnv({ storage }, undefined);
    env.srv.snapshot = { syncId: 5n, lists: [list("l1")], tasks: [task("t0")], userSettings: [settings("s1", "u1")], entitlements: [expired()] };
    const pushes = () => env!.srv.requests.filter((r) => r === "POST /sync/push").length;
    env.srv.push = (p) =>
      createMsg(PushResultSchema, {
        workspaceId: p.workspaceId,
        results: p.mutations.map((m) => ({ clientMutId: m.clientMutId, result: { case: "reject" as const, value: { code: RejectCode.PAYMENT_REQUIRED, message: "payment required" } } })),
      });
    await env.engine.start();
    for (let i = 0; i < 3; i++) {
      await until(() => env!.sockets.length > i);
      env.sockets[i]!.fail();
      await vi.advanceTimersByTimeAsync(1500);
    }
    await until(() => env!.srv.requests.includes("GET /sync/pull"));
    env.engine.mutate([create("t1")]);
    await until(() => env!.engine.held === 1);
    expect(pushes()).toBe(1);
    const pulls = () => env!.srv.requests.filter((r) => r === "GET /sync/pull").length;
    const before = pulls();
    await vi.advanceTimersByTimeAsync(POLL_MS * 4 + 500);
    expect(pulls()).toBeGreaterThanOrEqual(before + 3); // several polls happened
    expect(pushes()).toBe(1); // ...and the held entry was not sent again
    // A genuinely new link (a failed WebSocket retry returns to a new HTTP session) resends once.
    await vi.advanceTimersByTimeAsync(WS_RETRY_IN_FALLBACK_MS + POLL_MS);
    await until(() => env!.sockets.length === 4);
    env.sockets[3]!.fail();
    await until(() => pushes() === 2);
    await vi.advanceTimersByTimeAsync(POLL_MS * 4 + 500);
    expect(pushes()).toBe(2);
  });
});

describe("the entitlement kind", () => {
  it("the snapshot's row is in the store, read by entitlements()", async () => {
    const e = await boot();
    expect(e.engine.entitlements()).toEqual([]);
    await connectSocket(e);
    await until(() => e.engine.entitlements().length === 1);
    expect(e.engine.entitlements()).toEqual([expired()]);
  });
});
