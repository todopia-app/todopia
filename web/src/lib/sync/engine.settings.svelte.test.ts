import { flushSync } from "svelte";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { EntityKind, Op, ScheduleKind, TimeFormat } from "../core/pb/todopia/sync/v1/entities_pb";
import { openPersistence } from "./persistence";
import { ackResult, connectSocket, deltaMsg, flush, makeEnv, type Env } from "../../../test/sync-harness";
import { list, mut, settings, task, ts } from "../../../test/sync-fixtures";

// M3a: the user_settings kind (spec §4) and the task `day` index behind `tasksInDays`.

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

const day = (iso: string) => Date.parse(iso) / 86_400_000;
const allDay = (id: string, from: string, to: string) =>
  task(id, { scheduleKind: ScheduleKind.ALL_DAY, startDate: from, endDate: to });
const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id).sort();

const settingsChange = (syncId: bigint, id: string, userId: string, weekStart: number, clientMutId = "") => ({
  syncId,
  entity: EntityKind.USER_SETTINGS,
  entityId: id,
  op: Op.UPDATE,
  clientMutId,
  row: { case: "userSettings" as const, value: settings(id, userId, { weekStart }) },
});

async function boot(storage = new IDBFactory()) {
  env = makeEnv({ storage });
  env.srv.snapshot = {
    syncId: 5n,
    lists: [list("l1")],
    tasks: [
      allDay("t1", "2026-11-16", "2026-11-18"),
      allDay("t2", "2026-11-20", "2026-11-20"),
      allDay("long", "2026-01-01", "2026-12-31"),
      task("none"),
    ],
    userSettings: [settings("s1", "u1", { weekStart: 1, timeFormat: TimeFormat.H24 })],
  };
  await env.engine.start();
  const ws = await connectSocket(env);
  return { engine: env.engine, ws, e: env };
}

describe("user settings", () => {
  it("bootstrap fills the settings map, readable by user", async () => {
    const { engine } = await boot();
    expect([...engine.settings.keys()]).toEqual(["s1"]);
    expect(engine.settingsOf("u1")?.weekStart).toBe(1);
    expect(engine.settingsOf("u1")?.timeFormat).toBe(TimeFormat.H24);
    expect(engine.settingsOf("nobody")).toBeUndefined();
  });

  it("an UPDATE shows at once, goes to the server as USER_SETTINGS and is confirmed by the delta", async () => {
    const { engine, ws } = await boot();
    const seen: (number | undefined)[] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push(engine.settingsOf("u1")?.weekStart);
      });
    });
    flushSync();
    const clientMutId = uuidv7();
    engine.mutate([mut(clientMutId, Op.UPDATE, "s1", { settings: { weekStart: 7 }, paths: ["week_start"] })]);
    flushSync();
    expect(engine.settingsOf("u1")?.weekStart).toBe(7);
    expect(engine.settingsOf("u1")?.timeFormat).toBe(TimeFormat.H24);
    await vi.advanceTimersByTimeAsync(20);
    const sent = ws.pushes().at(-1)!.mutations[0]!;
    expect(sent.entity).toBe(EntityKind.USER_SETTINGS);
    expect(sent.patch.case).toBe("userSettings");
    ackResult(ws, 6n);
    ws.receive(deltaMsg(5n, 6n, [settingsChange(6n, "s1", "u1", 7, clientMutId)]));
    await flush(3);
    flushSync();
    expect(engine.settingsOf("u1")?.weekStart).toBe(7);
    expect(seen).toEqual([1, 7]);
    stop();
  });

  it("title_case is a masked boolean: shown at once, the other fields stay, and a delta confirms it", async () => {
    const { engine, ws } = await boot();
    expect(engine.settingsOf("u1")?.titleCase).toBe(false);
    const clientMutId = uuidv7();
    engine.mutate([mut(clientMutId, Op.UPDATE, "s1", { settings: { titleCase: true }, paths: ["title_case"] })]);
    flushSync();
    expect(engine.settingsOf("u1")?.titleCase).toBe(true);
    expect(engine.settingsOf("u1")?.weekStart).toBe(1);
    await vi.advanceTimersByTimeAsync(20);
    const sent = ws.pushes().at(-1)!.mutations[0]!;
    expect(sent.mask?.paths).toEqual(["title_case"]);
    ackResult(ws, 6n);
    ws.receive(
      deltaMsg(5n, 6n, [
        {
          syncId: 6n,
          entity: EntityKind.USER_SETTINGS,
          entityId: "s1",
          op: Op.UPDATE,
          clientMutId,
          row: { case: "userSettings" as const, value: settings("s1", "u1", { weekStart: 1, timeFormat: TimeFormat.H24, titleCase: true }) },
        },
      ]),
    );
    await flush(3);
    expect(engine.settingsOf("u1")?.titleCase).toBe(true);
  });

  it("a field this build does not know survives its own edits and the cache, for the build that knows it", async () => {
    // An older build met `lifetime_offer_seen` (47) as an unknown field: here a field of the future, 1000 = true.
    const storage = new IDBFactory();
    const { engine, ws, e } = await boot(storage);
    const future = (weekStart: number) => {
      const s = settings("s1", "u1", { weekStart });
      s.$unknown = [{ no: 1000, wireType: 0, data: new Uint8Array([1]) }];
      return s;
    };
    const change = (syncId: bigint, weekStart: number, clientMutId = "") => ({ ...settingsChange(syncId, "s1", "u1", weekStart, clientMutId), row: { case: "userSettings" as const, value: future(weekStart) } });
    ws.receive(deltaMsg(5n, 6n, [change(6n, 1)]));
    await flush(3);
    const clientMutId = uuidv7();
    engine.mutate([mut(clientMutId, Op.UPDATE, "s1", { settings: { weekStart: 7 }, paths: ["week_start"] })]);
    await vi.advanceTimersByTimeAsync(20);
    // Only the masked field goes up: the server keeps the rest.
    expect(ws.pushes().at(-1)!.mutations[0]!.mask?.paths).toEqual(["week_start"]);
    ackResult(ws, 7n);
    ws.receive(deltaMsg(6n, 7n, [change(7n, 7, clientMutId)]));
    await flush(3);
    await vi.advanceTimersByTimeAsync(1000);
    await e.engine.stop();
    const cached = (await (await openPersistence(storage)).load("w")).entities.find((x) => x.kind === "user_settings")!;
    expect(cached.row.$unknown).toEqual([{ no: 1000, wireType: 0, data: new Uint8Array([1]) }]);
    env = undefined;
  });

  it("a rejected UPDATE rolls back", async () => {
    const { engine, ws } = await boot();
    const onReject = vi.fn();
    engine.onReject(onReject);
    const clientMutId = uuidv7();
    engine.mutate([mut(clientMutId, Op.UPDATE, "s1", { settings: { weekStart: 7 }, paths: ["week_start"] })]);
    await vi.advanceTimersByTimeAsync(20);
    ws.receive({
      msg: {
        case: "pushResult",
        value: {
          workspaceId: "w",
          results: [{ clientMutId, result: { case: "reject", value: { code: 1, message: "no" } } }],
        },
      },
    });
    await flush(3);
    expect(onReject).toHaveBeenCalledOnce();
    expect(engine.settingsOf("u1")?.weekStart).toBe(1);
  });

  it("a remote settings change arrives through a delta", async () => {
    const { engine, ws } = await boot();
    ws.receive(deltaMsg(5n, 6n, [settingsChange(6n, "s1", "u1", 3)]));
    await flush(3);
    expect(engine.settingsOf("u1")?.weekStart).toBe(3);
  });

  it("a settings row round-trips through IndexedDB under the kind name user_settings", async () => {
    const storage = new IDBFactory();
    const { engine } = await boot(storage);
    expect(engine.settings.size).toBe(1);
    await engine.stop();
    const loaded = await (await openPersistence(storage)).load("w");
    const rows = loaded.entities.filter((x) => x.kind === "user_settings");
    expect(rows.map((x) => x.row.id)).toEqual(["s1"]);
    expect(rows[0]!.row).toEqual(settings("s1", "u1", { weekStart: 1, timeFormat: TimeFormat.H24 }));
    expect(loaded.meta.get("kinds:w")).toBe("attachment,calendar_account,entitlement,external_calendar,external_event,goal,goal_checkin,life_record,list,tag,task,task_tag,user_settings+trash");

    // Offline restart: the row is hydrated from IndexedDB without any request.
    env = makeEnv({ storage });
    await env.engine.start();
    expect(env.engine.settingsOf("u1")?.weekStart).toBe(1);
    expect(env.srv.requests).toEqual([]);
  });

  it('a stored kind set "list,tag,task,task_tag" (a pre-M3a client) re-bootstraps once', async () => {
    const storage = new IDBFactory();
    const p = await openPersistence(storage);
    p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
    p.queue({ type: "putMeta", key: "kinds:w", value: "list,tag,task,task_tag" });
    p.queue({ type: "putEntity", kind: "task", row: task("stale"), rev: 9n });
    await p.close();

    const { engine, e } = await boot(storage);
    expect(e.srv.requests).toEqual(["GET /sync/bootstrap"]);
    expect(engine.tasks.has("stale")).toBe(false);
    expect(engine.settingsOf("u1")?.weekStart).toBe(1);
    await engine.stop();
    const loaded = await (await openPersistence(storage)).load("w");
    expect(loaded.meta.get("kinds:w")).toBe("attachment,calendar_account,entitlement,external_calendar,external_event,goal,goal_checkin,life_record,list,tag,task,task_tag,user_settings+trash");
    env = undefined;
  });
});

describe("tasksInDays", () => {
  it("returns each task once, across its days, plus the long ones; unscheduled tasks never", async () => {
    const { engine } = await boot();
    expect(ids(engine.tasksInDays(day("2026-11-16"), day("2026-11-21")))).toEqual(["long", "t1", "t2"]);
    expect(ids(engine.tasksInDays(day("2026-11-17"), day("2026-11-17")))).toEqual(["long", "t1"]);
    expect(ids(engine.tasksInDays(day("2026-11-19"), day("2026-11-19")))).toEqual(["long"]);
    expect(ids(engine.tasksInDays(day("2026-11-21"), day("2026-11-22")))).toEqual(["long"]);
  });

  it("a task trashed locally stays in the result with deletedAt set", async () => {
    const { engine } = await boot();
    engine.mutate([mut(uuidv7(), Op.DELETE, "t2", { trashBatchId: uuidv7() })]);
    const t2 = engine.tasksInDays(day("2026-11-20"), day("2026-11-20")).find((t) => t.id === "t2");
    expect(t2?.deletedAt).toBeDefined();
  });

  it("is reactive: moving a task to another day updates readers of both days", async () => {
    const { engine } = await boot();
    const d16 = day("2026-11-16");
    const d25 = day("2026-11-25");
    const seen: { a: string[]; b: string[] }[] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push({
          a: engine.tasksInDays(d16, d16).filter((t) => t.id !== "long").map((t) => t.id),
          b: engine.tasksInDays(d25, d25).filter((t) => t.id !== "long").map((t) => t.id),
        });
      });
    });
    flushSync();
    expect(seen.at(-1)).toEqual({ a: ["t1"], b: [] });
    engine.mutate([
      mut(uuidv7(), Op.UPDATE, "t1", {
        task: { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-25", endDate: "2026-11-25" },
        paths: ["schedule_kind", "start_date", "end_date"],
      }),
    ]);
    flushSync();
    expect(seen.at(-1)).toEqual({ a: [], b: ["t1"] });
    stop();
  });

  it("a timed task is found on the UTC days it covers", async () => {
    env = makeEnv();
    env.srv.snapshot = {
      syncId: 5n,
      tasks: [
        task("n", {
          scheduleKind: ScheduleKind.TIMED,
          startAt: ts(Date.parse("2026-11-16T23:00:00Z")),
          endAt: ts(Date.parse("2026-11-17T01:00:00Z")),
          tz: "Europe/Berlin",
        }),
      ],
    };
    await env.engine.start();
    await connectSocket(env);
    expect(ids(env.engine.tasksInDays(day("2026-11-16"), day("2026-11-16")))).toEqual(["n"]);
    expect(ids(env.engine.tasksInDays(day("2026-11-17"), day("2026-11-17")))).toEqual(["n"]);
    expect(env.engine.tasksInDays(day("2026-11-18"), day("2026-11-18"))).toEqual([]);
  });
});
