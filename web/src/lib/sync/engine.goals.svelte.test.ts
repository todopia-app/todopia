import { flushSync } from "svelte";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { EntityKind, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { openPersistence } from "./persistence";
import { ackResult, connectSocket, deltaMsg, flush, makeEnv, until, type Env } from "../../../test/sync-harness";
import { goal, goalCheckin, list, mut, ts } from "../../../test/sync-fixtures";

// Goals (goals spec §4, ADR 0069): the goal and goal_checkin kinds, `goals` without the trashed ones, `goalRow`,
// `checkins`, `checkinsOf`, a goal's trash batch with its check-ins.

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
const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id).sort();

/** Goals g1 (check-ins c1, c2) and g2 (c3), live; g9 in the trash with its check-in c9 (batch B). */
async function boot(storage = new IDBFactory()) {
  env = makeEnv({ storage });
  env.srv.snapshot = {
    syncId: 5n,
    lists: [list("inbox")],
    goals: [goal("g1", { title: "Run" }), goal("g2"), goal("g9", gone("B"))],
    goalCheckins: [goalCheckin("c1", "g1"), goalCheckin("c2", "g1", { date: "2026-12-11", value: 20 }), goalCheckin("c3", "g2"), goalCheckin("c9", "g9", gone("B"))],
  };
  await env.engine.start();
  const ws = await connectSocket(env);
  return { engine: env.engine, ws, e: env };
}

const change = (syncId: bigint, entity: EntityKind, entityId: string, op: Op, row?: { case: "goal" | "goalCheckin"; value: unknown }, clientMutId = "") =>
  ({ syncId, entity, entityId, op, clientMutId, ...(row ? { row } : {}) }) as NonNullable<Parameters<typeof deltaMsg>[2]>[number];

describe("goals in the store", () => {
  it("a snapshot hydrates goals and check-ins; `goals` leaves the trashed goal out, `goalRow` and `checkins` keep it", async () => {
    const { engine } = await boot();
    expect([...engine.goals.keys()].sort()).toEqual(["g1", "g2"]);
    expect(engine.goals.size).toBe(2);
    expect(engine.goals.get("g1")?.title).toBe("Run");
    expect(engine.goals.get("g9")).toBeUndefined();
    expect(engine.goals.has("g9")).toBe(false);
    expect(engine.goalRow("g9")?.deletedAt).toBeDefined();
    expect([...engine.checkins.keys()].sort()).toEqual(["c1", "c2", "c3", "c9"]);
    expect(ids(engine.checkinsOf("g1"))).toEqual(["c1", "c2"]);
    expect(ids(engine.checkinsOf("g9"))).toEqual([]); // trashed with its goal
    expect(ids(engine.checkinsOf("nope"))).toEqual([]);
  });

  it(`a bootstrap records "${SHAPE}"; a stored shape without the goal kinds re-bootstraps once`, async () => {
    const storage = new IDBFactory();
    const p = await openPersistence(storage);
    p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
    p.queue({ type: "putMeta", key: "kinds:w", value: "attachment,calendar_account,entitlement,external_calendar,external_event,list,tag,task,task_tag,user_settings+trash" });
    await p.close();

    const { engine, e } = await boot(storage);
    expect(e.srv.requests).toEqual(["GET /sync/bootstrap"]);
    expect(engine.goals.has("g1")).toBe(true);
    await engine.stop();
    expect((await (await openPersistence(storage)).load("w")).meta.get("kinds:w")).toBe(SHAPE);
    env = undefined;
  });

  it("a CREATE change adds a goal and a check-in, reactively", async () => {
    const { engine, ws } = await boot();
    const seen: { goals: string[]; of: string[] }[] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push({ goals: [...engine.goals.keys()].sort(), of: ids(engine.checkinsOf("g3")) });
      });
    });
    flushSync();
    expect(seen.at(-1)).toEqual({ goals: ["g1", "g2"], of: [] });

    ws.receive(
      deltaMsg(5n, 7n, [
        change(6n, EntityKind.GOAL, "g3", Op.CREATE, { case: "goal", value: goal("g3", { title: "Read" }) }),
        change(7n, EntityKind.GOAL_CHECKIN, "c4", Op.CREATE, { case: "goalCheckin", value: goalCheckin("c4", "g3") }),
      ]),
    );
    await flush(1);
    flushSync();
    expect(seen.at(-1)).toEqual({ goals: ["g1", "g2", "g3"], of: ["c4"] });
    expect(engine.goals.get("g3")?.title).toBe("Read");
    stop();
  });

  it("a goal DELETE hides it from `goals` at once; its batch is in the trash with the goal, the server's rows add its check-ins", async () => {
    const { engine, ws } = await boot();
    const m = mut(uuidv7(), Op.DELETE, "g1", { entity: EntityKind.GOAL, trashBatchId: "T" });
    engine.mutate([m]);
    expect(engine.goals.has("g1")).toBe(false);
    expect(engine.goalRow("g1")?.trashBatchId).toBe("T");
    expect(engine.trashBatches()).toEqual(["B", "T"]);
    expect(ids(engine.inBatch("T").goals)).toEqual(["g1"]);
    // The client does not cascade: the check-ins stay live until the server's rows arrive.
    expect(ids(engine.inBatch("T").goalCheckins)).toEqual([]);
    expect(ids(engine.inBatch("B").goals)).toEqual(["g9"]);
    expect(ids(engine.inBatch("B").goalCheckins)).toEqual(["c9"]);
    await until(() => ws.pushes().length === 1);

    const trashed = (id: string, value: unknown, entity: EntityKind, arm: "goal" | "goalCheckin", syncId: bigint) =>
      change(syncId, entity, id, Op.DELETE, { case: arm, value }, m.clientMutId);
    ws.receive(
      deltaMsg(5n, 8n, [
        trashed("g1", goal("g1", { title: "Run", ...gone("T") }), EntityKind.GOAL, "goal", 6n),
        trashed("c1", goalCheckin("c1", "g1", gone("T")), EntityKind.GOAL_CHECKIN, "goalCheckin", 7n),
        trashed("c2", goalCheckin("c2", "g1", { date: "2026-12-11", value: 20, ...gone("T") }), EntityKind.GOAL_CHECKIN, "goalCheckin", 8n),
      ]),
    );
    ackResult(ws, 8n);
    await flush(2);
    expect(engine.pending).toBe(0);
    expect(engine.goals.has("g1")).toBe(false);
    expect(ids(engine.inBatch("T").goalCheckins)).toEqual(["c1", "c2"]);
    expect(ids(engine.checkinsOf("g1"))).toEqual([]);
  });

  it("a batch RESTORE of a goal brings it and its check-ins back at once", async () => {
    const { engine } = await boot();
    engine.mutate([mut(uuidv7(), Op.RESTORE, "g9", { entity: EntityKind.GOAL, trashBatchId: "B" })]);
    expect(engine.goals.get("g9")?.deletedAt).toBeUndefined();
    expect(ids(engine.checkinsOf("g9"))).toEqual(["c9"]);
    expect(engine.trashBatches()).toEqual([]);
  });

  it("a batch PURGE of a goal removes it and its check-ins from every read", async () => {
    const { engine } = await boot();
    engine.mutate([mut(uuidv7(), Op.PURGE, "g9", { entity: EntityKind.GOAL, trashBatchId: "B" })]);
    expect(engine.goalRow("g9")).toBeUndefined();
    expect(engine.checkins.has("c9")).toBe(false);
    expect(engine.trashBatches()).toEqual([]);
  });

  it("checkinsOf drops a purged check-in; `checkins` too", async () => {
    const { engine, ws } = await boot();
    const seen: string[][] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push(ids(engine.checkinsOf("g1")));
      });
    });
    flushSync();
    engine.mutate([mut(uuidv7(), Op.PURGE, "c1", { entity: EntityKind.GOAL_CHECKIN })]);
    flushSync();
    expect(seen.at(-1)).toEqual(["c2"]);
    expect(engine.checkins.has("c1")).toBe(false);

    // A purge from another device arrives as a change row.
    ws.receive(deltaMsg(5n, 6n, [change(6n, EntityKind.GOAL_CHECKIN, "c2", Op.PURGE)]));
    await flush(1);
    flushSync();
    expect(seen.at(-1)).toEqual([]);
    stop();
  });

  it("a DELETE or RESTORE of a check-in itself changes nothing: a check-in goes to the trash only with its goal", async () => {
    const { engine } = await boot();
    engine.mutate([mut(uuidv7(), Op.DELETE, "c1", { entity: EntityKind.GOAL_CHECKIN, trashBatchId: "X" })]);
    expect(engine.checkins.get("c1")?.deletedAt).toBeUndefined();
    expect(ids(engine.checkinsOf("g1"))).toEqual(["c1", "c2"]);
    expect(engine.trashBatches()).toEqual(["B"]);
    engine.mutate([mut(uuidv7(), Op.RESTORE, "c9", { entity: EntityKind.GOAL_CHECKIN, trashBatchId: "B" })]);
    expect(engine.checkins.get("c9")?.deletedAt).toBeDefined();
  });

  it("an UPDATE of a check-in changes its value; of a trashed one nothing (the server refuses it)", async () => {
    const { engine } = await boot();
    engine.mutate([
      mut(uuidv7(), Op.UPDATE, "c1", { goalCheckin: { goalId: "g1", value: 42 }, paths: ["value"] }),
      mut(uuidv7(), Op.UPDATE, "c9", { goalCheckin: { goalId: "g9", value: 42 }, paths: ["value"] }),
    ]);
    expect(engine.checkins.get("c1")?.value).toBe(42);
    expect(engine.checkins.get("c9")?.value).toBe(10);
  });
});
