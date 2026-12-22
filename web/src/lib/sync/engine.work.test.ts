import { jsWork, jsWorkAsync } from "../../../test/js-work";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it } from "vitest";
import { uuidv7 } from "../core/id";
import { EntityKind, Op, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { openPersistence } from "./persistence";
import { caughtUp, fakeServer, makeEnv, type Env } from "../../../test/sync-harness";
import { calendarAccount, externalCalendar, externalEvent, list, mut, task, taskTag, ts } from "../../../test/sync-fixtures";

// The client's side of spec §6.2, counted: what a change, a start and a page of the archive cost the engine.
let env: Env | undefined;
async function stop() {
  await env?.engine.stop();
  env = undefined;
}
afterEach(stop);

const tasks = (n: number) =>
  Array.from({ length: n }, (_, i) => task(`t${String(i).padStart(5, "0")}`, { title: `task ${i}`, sortKey: `a${i}`, priority: i % 4 }));

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(cond: () => boolean) {
  for (let i = 0; i < 2000 && !cond(); i++) await sleep(1);
  if (!cond()) throw new Error("timed out");
}

/** A new engine that holds `snapshot`, from the server. */
async function online(snapshot: Env["srv"]["snapshot"], rows: number): Promise<Env> {
  await stop();
  env = makeEnv();
  env.srv.snapshot = snapshot;
  await env.engine.start();
  await until(() => env!.engine.tasks.size === rows);
  return env;
}

describe("a change's work", () => {
  it("does not grow with the tasks", async () => {
    const change = async (n: number) => {
      const { engine } = await online({ syncId: 5n, tasks: tasks(n) }, n);
      const title = { task: { title: "edited", priority: 2 }, paths: ["title", "priority"] };
      engine.mutate([mut(uuidv7(), Op.UPDATE, "t00001", title)]);
      return {
        update: jsWork(() => engine.mutate([mut(uuidv7(), Op.UPDATE, "t00500", title)])),
        create: jsWork(() => engine.mutate([mut(uuidv7(), Op.CREATE, "new", { task: { title: "n" } })])),
      };
    };
    for (const n of [1000, 5000]) {
      const { update, create } = await change(n);
      expect.soft(update, `an update among ${n}`).toBeLessThanOrEqual(550);
      expect.soft(create, `a create among ${n}`).toBeLessThanOrEqual(330);
    }
  });

  // ADR 0016: a batch RESTORE / PURGE overlays every confirmed row of its batch.
  it("of a batch op grows with the batch's rows", async () => {
    const rows = [];
    const lists = [];
    const sizes = { restore: 300, purge: 900 };
    for (const [b, n] of Object.entries(sizes)) {
      const gone = { deletedAt: ts(1_000), trashBatchId: b };
      lists.push(list(b, { sortKey: b, ...gone }));
      for (let i = 0; i < n; i++) rows.push(task(`${b}-${i}`, { listId: b, title: `trashed ${i}`, sortKey: `a${i}`, ...gone }));
    }
    const { engine } = await online({ syncId: 5n, lists, tasks: [...tasks(2000), ...rows] }, 2000 + rows.length);
    for (const [b, op] of [["restore", Op.RESTORE], ["purge", Op.PURGE]] as const) {
      const work = jsWork(() => engine.mutate([mut(uuidv7(), op, b, { entity: EntityKind.LIST, trashBatchId: b })]));
      expect(engine.inBatch(b).tasks).toHaveLength(0);
      expect.soft(work / sizes[b], `${b}, a row`).toBeLessThanOrEqual(b === "restore" ? 400 : 60);
    }
  });
});

describe("a start's work", () => {
  it("the first load applies and stores each task once", async () => {
    env = makeEnv();
    env.srv.snapshot = { syncId: 9n, tasks: tasks(2000) };
    const work = await jsWorkAsync(async () => {
      await env!.engine.start();
      await until(() => env!.engine.tasks.size === 2000);
    });
    expect(work / 2000, "a task").toBeLessThanOrEqual(48);
  });

  /** A device that holds 2 000 tasks and what `more` adds. */
  async function stored(more: (p: Awaited<ReturnType<typeof openPersistence>>) => void = () => {}): Promise<IDBFactory> {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    for (const row of tasks(2000)) p.queue({ type: "putEntity", kind: "task", row });
    more(p);
    p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
    await p.close();
    return factory;
  }
  async function warm(storage: IDBFactory): Promise<number> {
    await stop();
    env = makeEnv({ storage });
    const work = await jsWorkAsync(() => env!.engine.start());
    expect(env.engine.tasks.size).toBe(2000);
    return work;
  }

  it("a warm start reads each stored row once", async () => {
    expect.soft((await warm(await stored())) / 2000, "a task").toBeLessThanOrEqual(48);
    // External calendars (spec 2026-11-27 §10): a busy work calendar beside the tasks.
    const day0 = Date.parse("2026-11-27T00:00:00Z");
    const busy = await stored((p) => {
      p.queue({ type: "putEntity", kind: "calendar_account", row: calendarAccount("a1") });
      p.queue({ type: "putEntity", kind: "external_calendar", row: externalCalendar("c1", { accountId: "a1" }) });
      for (let i = 0; i < 2000; i++) {
        const start = day0 + (i % 366) * 86_400_000 + (8 + (i % 10)) * 3_600_000;
        const at = { scheduleKind: ScheduleKind.TIMED, startAt: ts(start), endAt: ts(start + 1_800_000), tz: "UTC" };
        p.queue({ type: "putEntity", kind: "external_event", row: externalEvent(`e${i}`, { calendarId: "c1", title: `meeting ${i}`, ...at }) });
      }
    });
    expect.soft((await warm(busy)) / 4000, "a task or an event").toBeLessThanOrEqual(48);
    expect(env!.engine.externalEvent("e1999")).toBeDefined();
  });

  // M4b (spec §5.8, ADR 0014): the archive is never read at start, so its size must not show.
  it("a warm start does not read the archive", async () => {
    const none = await warm(await stored());
    const archived = await stored((p) => {
      for (let i = 0; i < 2000; i++) {
        p.queue({ type: "putArchive", kind: "task", row: task(`old${i}`, { title: `old task ${i}`, sortKey: `b${i}` }), rev: 5n });
        p.queue({ type: "putArchive", kind: "task_tag", row: taskTag(`old${i}`, `g${i % 20}`), rev: 5n });
      }
      p.queue({ type: "putMeta", key: "archive:w", value: "complete" });
    });
    expect((await warm(archived)) / none).toBeLessThan(1.05);
  });
});

it("a page of the archive costs its rows, not the pages before it", async () => {
  const PAGES = 4;
  const srv = fakeServer();
  const live = tasks(500);
  srv.snapshot = { syncId: 9n, tasks: live };
  const gates: (() => void)[] = [];
  for (let p = 0; p < PAGES; p++) {
    const ids = Array.from({ length: 500 }, (_, i) => `p${p}-${i}`);
    srv.archive.push({
      gate: new Promise<void>((r) => gates.push(r)),
      page: {
        syncId: 9n,
        nextCursor: p === PAGES - 1 ? "" : `c${p + 1}`,
        tasks: ids.map((id, i) => task(id, { title: `old task ${p} ${i}`, descriptionMd: "some *notes* here", status: 2, sortKey: `b${i}` })),
        // 400 links of the page's tasks (to the archive), 100 of live tasks (into the store)
        taskTags: [...ids.slice(0, 400).map((id, i) => taskTag(id, `g${i % 20}`)), ...live.slice(p * 25, p * 25 + 100).map((t) => taskTag(t.id, `gp${p}`))],
      },
    });
  }
  env = makeEnv({}, srv);
  let applied = 0;
  env.engine.onChange((b) => {
    if (b.task_tag.length > 0) applied++; // a page's links of live tasks: the end of its apply
  });
  await env.engine.start();
  await until(() => env!.engine.tasks.size === 500 && env!.sockets.length === 1);
  const ws = env.sockets[0]!;
  ws.open();
  await until(() => ws.sent.some((m) => m.msg.case === "hello"));
  ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
  caughtUp(ws, 9n);
  await until(() => srv.archiveCursors.length === 1);
  expect(applied).toBe(0);
  for (let p = 0; p < PAGES; p++) {
    const work = await jsWorkAsync(async () => {
      gates[p]!();
      await until(() => applied === p + 1);
      await sleep(30); // the page's IndexedDB writes
    });
    expect.soft(work / 1000, `page ${p + 1}, a row`).toBeLessThanOrEqual(28);
  }
});
