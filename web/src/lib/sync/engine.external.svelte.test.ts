import { flushSync } from "svelte";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { CalendarLoadState, EntityKind, Op, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { epochDayOfIso } from "../core/time";
import { openPersistence } from "./persistence";
import { ackResult, connectSocket, deltaMsg, flush, makeEnv, type Env } from "../../../test/sync-harness";
import { calendarAccount, externalCalendar, externalEvent, list, mut, task, ts } from "../../../test/sync-fixtures";

// External calendars (spec 2026-11-27 §6.7, ADR 0045): the three server-written kinds in the store
// (accounts, calendars by account, events by day and by calendar), the snapshot, deltas,
// IndexedDB, the stored kind set, and a client UPDATE of a calendar's `hidden`.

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

const SHAPE = "attachment,calendar_account,entitlement,external_calendar,external_event,goal,goal_checkin,life_record,list,tag,task,task_tag,user_settings+trash";
const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);
const day = (iso: string) => epochDayOfIso(iso)!;
const at = (iso: string) => ts(Date.parse(iso));

/** A timed event on calendar `c1` from `start` to `end` (ISO instants). */
const meeting = (id: string, start: string, end: string, over: Parameters<typeof externalEvent>[1] = {}) =>
  externalEvent(id, { scheduleKind: ScheduleKind.TIMED, startAt: at(start), endAt: at(end), tz: "UTC", ...over });

const eventChange = (syncId: bigint, row: ReturnType<typeof externalEvent> | string, op = Op.CREATE) => ({
  syncId,
  entity: EntityKind.EXTERNAL_EVENT,
  entityId: typeof row === "string" ? row : row.id,
  op,
  clientMutId: "",
  row: typeof row === "string" ? { case: undefined } : { case: "externalEvent" as const, value: row },
});

async function boot(storage = new IDBFactory()) {
  env = makeEnv({ storage });
  env.srv.snapshot = {
    syncId: 5n,
    lists: [list("l1")],
    tasks: [task("t1")],
    calendarAccounts: [
      calendarAccount("a2", { createdAt: ts(2000), email: "home@example.com" }),
      calendarAccount("a1", { createdAt: ts(1000), email: "work@example.com" }),
    ],
    externalCalendars: [
      externalCalendar("c2", { accountId: "a1", sortKey: "b", name: "Team" }),
      externalCalendar("c1", { accountId: "a1", sortKey: "a", name: "Meetings" }),
      externalCalendar("c3", { accountId: "a2", sortKey: "a", name: "Family", hidden: true, loadState: CalendarLoadState.OFF }),
    ],
    externalEvents: [
      meeting("e1", "2026-11-27T09:00:00Z", "2026-11-27T10:00:00Z"),
      meeting("e2", "2026-11-28T23:00:00Z", "2026-11-29T01:00:00Z", { calendarId: "c2" }),
      externalEvent("e3", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-30", endDate: "2026-12-01", calendarId: "c2" }),
      externalEvent("e4", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-01-01", endDate: "2026-12-31" }),
    ],
  };
  await env.engine.start();
  const ws = await connectSocket(env);
  return { engine: env.engine, ws, e: env };
}

describe("external calendars in the store", () => {
  it("bootstrap stores external rows: accounts by creation, calendars by account and order, events by day", async () => {
    const { engine } = await boot();
    expect(ids(engine.calendarAccounts())).toEqual(["a1", "a2"]);
    expect(ids(engine.externalCalendars("a1"))).toEqual(["c1", "c2"]);
    expect(ids(engine.externalCalendars("a2"))).toEqual(["c3"]);
    expect(ids(engine.externalCalendars())).toEqual(["c1", "c3", "c2"]);
    expect(engine.externalCalendar("c3")).toMatchObject({ hidden: true, loadState: CalendarLoadState.OFF });
    expect(engine.externalCalendar("nope")).toBeUndefined();
    expect(engine.externalEvent("e1")?.title).toBe("e1");
    // The long all-day e4 (a whole year) sits in the long bucket that every range reads.
    expect(ids(engine.eventsInDays(day("2026-11-27"), day("2026-11-27"))).sort()).toEqual(["e1", "e4"]);
    expect(ids(engine.eventsInDays(day("2026-11-29"), day("2026-11-29"))).sort()).toEqual(["e2", "e4"]);
    expect(ids(engine.eventsInDays(day("2026-12-01"), day("2026-12-02"))).sort()).toEqual(["e3", "e4"]);
    expect(ids(engine.eventsInDays(day("2027-03-01"), day("2027-03-01")))).toEqual(["e4"]);
    // Events are never tasks.
    expect(engine.tasksInDays(day("2026-11-27"), day("2026-11-27"))).toEqual([]);
  });

  it("a delta moves an event between day buckets; readers of each day re-run", async () => {
    const { engine, ws } = await boot();
    const seen: string[][] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push(ids(engine.eventsInDays(day("2026-12-03"), day("2026-12-03"))).sort());
      });
    });
    flushSync();
    ws.receive(deltaMsg(5n, 6n, [eventChange(6n, meeting("e1", "2026-12-03T09:00:00Z", "2026-12-03T10:00:00Z"), Op.UPDATE)]));
    await flush(3);
    flushSync();
    expect(seen).toEqual([["e4"], ["e1", "e4"]]);
    expect(ids(engine.eventsInDays(day("2026-11-27"), day("2026-11-27")))).toEqual(["e4"]);
    stop();
  });

  it("a PURGE removes an event (and a calendar, and an account)", async () => {
    const { engine, ws } = await boot();
    ws.receive(
      deltaMsg(5n, 8n, [
        eventChange(6n, "e1", Op.PURGE),
        { syncId: 7n, entity: EntityKind.EXTERNAL_CALENDAR, entityId: "c3", op: Op.PURGE, clientMutId: "", row: { case: undefined } },
        { syncId: 8n, entity: EntityKind.CALENDAR_ACCOUNT, entityId: "a2", op: Op.PURGE, clientMutId: "", row: { case: undefined } },
      ]),
    );
    await flush(3);
    expect(engine.externalEvent("e1")).toBeUndefined();
    expect(ids(engine.eventsInDays(day("2026-11-27"), day("2026-11-27")))).toEqual(["e4"]);
    expect(ids(engine.externalCalendars("a2"))).toEqual([]);
    expect(ids(engine.calendarAccounts())).toEqual(["a1"]);
  });

  it("onChange names the ids of each kind", async () => {
    const { engine, ws } = await boot();
    const batches: string[][] = [];
    engine.onChange((b) => batches.push([...b.external_event, ...b.external_calendar, ...b.calendar_account]));
    ws.receive(deltaMsg(5n, 6n, [eventChange(6n, meeting("e9", "2026-11-27T12:00:00Z", "2026-11-27T13:00:00Z"))]));
    await flush(3);
    expect(batches).toEqual([["e9"]]);
  });
});

describe("a client UPDATE of a calendar's hidden", () => {
  it("is visible at once, goes to the server as EXTERNAL_CALENDAR, and is rebased over a server change", async () => {
    const { engine, ws } = await boot();
    const clientMutId = uuidv7();
    engine.mutate([mut(clientMutId, Op.UPDATE, "c1", { externalCalendar: { hidden: true }, paths: ["hidden"] })]);
    flushSync();
    expect(engine.externalCalendar("c1")?.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(20);
    const sent = ws.pushes().at(-1)!.mutations[0]!;
    expect(sent.entity).toBe(EntityKind.EXTERNAL_CALENDAR);
    expect(sent.patch.case).toBe("externalCalendar");
    // The server renames it meanwhile: the rename shows, the pending hidden stays on top.
    ws.receive(
      deltaMsg(5n, 6n, [
        { syncId: 6n, entity: EntityKind.EXTERNAL_CALENDAR, entityId: "c1", op: Op.UPDATE, clientMutId: "",
          row: { case: "externalCalendar", value: externalCalendar("c1", { accountId: "a1", name: "Meetings (work)" }) } },
      ]),
    );
    await flush(3);
    expect(engine.externalCalendar("c1")).toMatchObject({ name: "Meetings (work)", hidden: true });
    ackResult(ws, 7n);
    ws.receive(
      deltaMsg(6n, 7n, [
        { syncId: 7n, entity: EntityKind.EXTERNAL_CALENDAR, entityId: "c1", op: Op.UPDATE, clientMutId,
          row: { case: "externalCalendar", value: externalCalendar("c1", { accountId: "a1", name: "Meetings (work)", hidden: true }) } },
      ]),
    );
    await flush(3);
    expect(engine.externalCalendar("c1")).toMatchObject({ name: "Meetings (work)", hidden: true });
    expect(engine.pending).toBe(0);
  });

  it("an UPDATE of an event or an account changes nothing (the server rejects it; rebase mirrors that)", async () => {
    const { engine } = await boot();
    engine.mutate([
      Object.assign(mut(uuidv7(), Op.UPDATE, "e1", { paths: ["title"] }), {
        entity: EntityKind.EXTERNAL_EVENT,
        patch: { case: "externalEvent" as const, value: externalEvent("e1", { title: "renamed" }) },
      }),
    ]);
    flushSync();
    expect(engine.externalEvent("e1")?.title).toBe("e1");
  });
});

describe("persistence and versions", () => {
  it("rows round-trip through IndexedDB under their kind names", async () => {
    const storage = new IDBFactory();
    const { engine } = await boot(storage);
    await engine.stop();
    const loaded = await (await openPersistence(storage)).load("w");
    const kinds = new Set(loaded.entities.map((x) => x.kind));
    expect(kinds).toEqual(new Set(["list", "task", "calendar_account", "external_calendar", "external_event"]));
    expect(loaded.meta.get("kinds:w")).toBe(SHAPE);

    env = makeEnv({ storage });
    await env.engine.start();
    expect(ids(env.engine.calendarAccounts())).toEqual(["a1", "a2"]);
    expect(ids(env.engine.eventsInDays(day("2026-11-27"), day("2026-11-27"))).sort()).toEqual(["e1", "e4"]);
    expect(env.srv.requests).toEqual([]); // hydrated offline
  });

  it("an old snapshot shape (a client without the external kinds) re-bootstraps once", async () => {
    const storage = new IDBFactory();
    const p = await openPersistence(storage);
    p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
    p.queue({ type: "putMeta", key: "kinds:w", value: "attachment,list,tag,task,task_tag,user_settings+trash" });
    p.queue({ type: "putEntity", kind: "task", row: task("stale"), rev: 9n });
    await p.close();

    const { engine, e } = await boot(storage);
    expect(e.srv.requests).toEqual(["GET /sync/bootstrap"]);
    expect(engine.tasks.has("stale")).toBe(false);
    expect(ids(engine.calendarAccounts())).toEqual(["a1", "a2"]);
    await engine.stop();
    const loaded = await (await openPersistence(storage)).load("w");
    expect(loaded.meta.get("kinds:w")).toBe(SHAPE);
    env = undefined;
  });

  it("an unknown kind from a newer server is skipped", async () => {
    const { engine, ws } = await boot();
    ws.receive(
      deltaMsg(5n, 7n, [
        { syncId: 6n, entity: 99 as EntityKind, entityId: "x1", op: Op.CREATE, clientMutId: "", row: { case: undefined } },
        eventChange(7n, meeting("e9", "2026-11-27T12:00:00Z", "2026-11-27T13:00:00Z")),
      ]),
    );
    await flush(3);
    expect(engine.externalEvent("e9")).toBeDefined();
  });
});
