import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it } from "vitest";
import { uuidv7 } from "../core/id";
import { EntityKind, Op, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { openPersistence } from "./persistence";
import { caughtUp, fakeFetch, fakeServer, makeEnv, type Env } from "../../../test/sync-harness";
import { calendarAccount, externalCalendar, externalEvent, list, mut, task, taskTag, ts } from "../../../test/sync-fixtures";
import type { ChangeBatch } from "./engine";

// Budgets of spec §6.2 (client side). Real timers; numbers are printed so they can be reported.
let env: Env | undefined;
afterEach(async () => {
  await env?.engine.stop();
  env = undefined;
});

const tasks = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    task(`t${String(i).padStart(5, "0")}`, { title: `task ${i}`, sortKey: `a${i}`, priority: i % 4 }),
  );

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(cond: () => boolean) {
  for (let i = 0; i < 2000 && !cond(); i++) await sleep(1);
  if (!cond()) throw new Error("timed out");
}

describe("budgets", () => {
  it("mutate on 10k tasks <= 1 ms p95 (200 runs)", async () => {
    env = makeEnv();
    env.srv.snapshot = { syncId: 5n, tasks: tasks(10_000) };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 10_000);
    const engine = env.engine;
    const ids = [...engine.tasks.keys()];
    const times: number[] = [];
    for (let i = 0; i < 200; i++) {
      const id = ids[(i * 47) % ids.length]!;
      const m =
        i % 4 === 0
          ? mut(uuidv7(), Op.CREATE, `new${i}`, { task: { title: "n" } })
          : mut(uuidv7(), Op.UPDATE, id, { task: { title: `edit ${i}`, priority: 2 }, paths: ["title", "priority"] });
      const t0 = performance.now();
      engine.mutate([m]);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)]!;
    console.log(`[budget] mutate on 10k tasks: p50=${times[100]!.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${times.at(-1)!.toFixed(3)} ms`);
    expect(p95).toBeLessThanOrEqual(1);
  });

  // M5a (ADR 0016): a batch RESTORE / PURGE overlays every confirmed row of its batch.
  it("batch op over a 1 000-row batch (10k live tasks), mutate -> recompute done <= 10 ms p95", async () => {
    const BATCHES = 30;
    const lists = [];
    const trashed = [];
    for (let b = 0; b < BATCHES; b++) {
      const gone = { deletedAt: ts(1_000), trashBatchId: `b${b}` };
      lists.push(list(`l${b}`, { sortKey: `l${b}`, ...gone }));
      for (let i = 0; i < 999; i++) {
        trashed.push(task(`b${b}-${String(i).padStart(3, "0")}`, { listId: `l${b}`, title: `trashed ${i}`, sortKey: `a${i}`, ...gone }));
      }
    }
    env = makeEnv();
    env.srv.snapshot = { syncId: 5n, lists, tasks: [...tasks(10_000), ...trashed] };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 10_000 + trashed.length);
    const engine = env.engine;
    const times: number[] = [];
    for (let b = 0; b < BATCHES; b++) {
      const m = mut(uuidv7(), b % 2 === 0 ? Op.RESTORE : Op.PURGE, `l${b}`, { entity: EntityKind.LIST, trashBatchId: `b${b}` });
      const t0 = performance.now();
      engine.mutate([m]);
      times.push(performance.now() - t0);
      expect(engine.inBatch(`b${b}`).tasks).toHaveLength(0);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)]!;
    console.log(
      `[budget] batch op over 1 000 rows: p50=${times[BATCHES / 2]!.toFixed(2)} ms p95=${p95.toFixed(2)} ms max=${times.at(-1)!.toFixed(2)} ms`,
    );
    expect(p95).toBeLessThanOrEqual(10);
  }, 60_000);

  it("bootstrap apply 5k tasks <= 200 ms", async () => {
    const srv = fakeServer();
    srv.snapshot = { syncId: 9n, tasks: tasks(5000) };
    const real = fakeFetch(srv);
    let delivered = 0;
    // Time from the moment the response is handed to the engine: decode + apply + persist queue.
    const timed: typeof fetch = async (...a) => {
      const res = await real(...a);
      delivered = performance.now();
      return res;
    };
    env = makeEnv({ fetch: timed }, srv);
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 5000);
    const ms = performance.now() - delivered;
    console.log(`[budget] bootstrap apply 5k tasks: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThanOrEqual(200);
  });

  it("warm start 10k tasks <= 300 ms", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    for (const row of tasks(10_000)) p.queue({ type: "putEntity", kind: "task", row });
    p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
    await p.close();

    env = makeEnv({ storage: factory });
    const t0 = performance.now();
    await env.engine.start();
    const ms = performance.now() - t0;
    console.log(`[budget] warm start 10k tasks to store ready: ${ms.toFixed(1)} ms`);
    expect(env.engine.tasks.size).toBe(10_000);
    expect(ms).toBeLessThanOrEqual(300);
  });

  // M4b (spec §5.8, ADR 0014): the archive is never read at start, so its size must not show.
  // External calendars (spec 2026-11-27 §10): a person with a busy work calendar — 6 000 events of two calendars over
  // a year — beside the 5 000-task fixture still reaches a ready store within the warm start budget.
  it("warm start 5k tasks + 6k external events <= 500 ms", async () => {
    const factory = new IDBFactory();
    const p = await openPersistence(factory);
    for (const row of tasks(5000)) p.queue({ type: "putEntity", kind: "task", row });
    p.queue({ type: "putEntity", kind: "calendar_account", row: calendarAccount("a1") });
    for (const c of ["c1", "c2"]) p.queue({ type: "putEntity", kind: "external_calendar", row: externalCalendar(c, { accountId: "a1" }) });
    const day0 = Date.parse("2026-11-27T00:00:00Z");
    for (let i = 0; i < 6000; i++) {
      const start = day0 + (i % 366) * 86_400_000 + (8 + (i % 10)) * 3_600_000;
      p.queue({
        type: "putEntity",
        kind: "external_event",
        row: externalEvent(`e${String(i).padStart(5, "0")}`, { calendarId: i % 2 ? "c1" : "c2", title: `meeting ${i}`, scheduleKind: ScheduleKind.TIMED, startAt: ts(start), endAt: ts(start + 1_800_000), tz: "UTC" }),
      });
    }
    p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
    await p.close();

    env = makeEnv({ storage: factory });
    const t0 = performance.now();
    await env.engine.start();
    const ms = performance.now() - t0;
    console.log(`[budget] warm start 5k tasks + 6k external events to store ready: ${ms.toFixed(1)} ms`);
    expect(env.engine.tasks.size).toBe(5000);
    expect(env.engine.externalEvent("e05999")).toBeDefined();
    expect(ms).toBeLessThanOrEqual(500);
  });

  // The timeout covers the fixture, not the budget: seeding fake-indexeddb with 10 000 tasks and then 30 000 rows takes
  // ~4.5 s on an M2 Pro (more than vitest's default 5 s with the 16 timed starts), while each start is ~85 ms.
  it("warm start 10k tasks with 20k archived records within max(10 %, 5 ms) of none (median)", async () => {
    const seed = async (archived: boolean) => {
      const factory = new IDBFactory();
      const p = await openPersistence(factory);
      for (const row of tasks(10_000)) p.queue({ type: "putEntity", kind: "task", row });
      if (archived) {
        for (let i = 0; i < 10_000; i++) {
          const id = `old${String(i).padStart(5, "0")}`;
          p.queue({ type: "putArchive", kind: "task", row: task(id, { title: `old task ${i}`, sortKey: `b${i}` }), rev: 5n });
          p.queue({ type: "putArchive", kind: "task_tag", row: taskTag(id, `g${i % 20}`), rev: 5n });
        }
        p.queue({ type: "putMeta", key: "archive:w", value: "complete" });
      }
      p.queue({ type: "putMeta", key: "cursor:w", value: 9n });
      await p.close();
      return factory;
    };
    const none = await seed(false);
    const full = await seed(true);
    const time = async (storage: IDBFactory) => {
      env = makeEnv({ storage });
      const t0 = performance.now();
      await env.engine.start();
      const ms = performance.now() - t0;
      expect(env.engine.tasks.size).toBe(10_000);
      await env.engine.stop();
      env = undefined;
      return ms;
    };
    await time(none); // warm-up (JIT, module state)
    await time(full);
    const a: number[] = [];
    const b: number[] = [];
    for (let i = 0; i < 7; i++) {
      a.push(await time(none));
      b.push(await time(full));
    }
    const median = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)]!;
    const [m0, m1] = [median(a), median(b)];
    const margin = Math.max(m0 * 0.1, 5);
    console.log(
      `[budget] warm start 10k tasks: none ${m0.toFixed(1)} ms, with 20k archived ${m1.toFixed(1)} ms (median; margin ${margin.toFixed(1)} ms)`,
    );
    expect(m1).toBeLessThanOrEqual(m0 + margin);
  }, 60_000);

  it("archive page apply (500 tasks + 500 links) <= 20 ms p95", async () => {
    const PAGES = 40;
    const srv = fakeServer();
    const live = tasks(1_000);
    srv.snapshot = { syncId: 9n, tasks: live };
    const gates: (() => void)[] = [];
    for (let p = 0; p < PAGES; p++) {
      const ids = Array.from({ length: 500 }, (_, i) => `p${p}-${String(i).padStart(3, "0")}`);
      srv.archive.push({
        gate: new Promise<void>((r) => gates.push(r)),
        page: {
          syncId: 9n,
          nextCursor: p === PAGES - 1 ? "" : `c${p + 1}`,
          tasks: ids.map((id, i) =>
            task(id, { title: `old task ${p} ${i}`, descriptionMd: "some *notes* here", status: 2, sortKey: `b${i}` }),
          ),
          // 400 links of the page's tasks (to the archive), 100 of live tasks (into the store)
          taskTags: [
            ...ids.slice(0, 400).map((id, i) => taskTag(id, `g${i % 20}`)),
            ...live.slice(p * 25, p * 25 + 100).map((t) => taskTag(t.id, `gp${p}`)),
          ],
        },
      });
    }
    const real = fakeFetch(srv);
    let delivered = 0;
    const timed: typeof fetch = async (...a) => {
      const res = await real(...a);
      delivered = performance.now();
      return res;
    };
    env = makeEnv({ fetch: timed }, srv);
    const times: number[] = [];
    let applied = 0;
    env.engine.onChange((b: ChangeBatch) => {
      if (b.task_tag.length === 0) return; // a page's links of live tasks: the end of its apply
      times.push(performance.now() - delivered);
      applied++;
    });
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 1_000);
    // Connect and catch up: the pull starts after the first catch-up.
    await until(() => env!.sockets.length === 1);
    const ws = env.sockets[0]!;
    ws.open();
    await until(() => ws.sent.some((m) => m.msg.case === "hello"));
    ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 7 } } });
    caughtUp(ws, 9n);
    await until(() => srv.archiveCursors.length === 1);
    expect(applied).toBe(0);
    times.length = 0;
    for (let p = 0; p < PAGES; p++) {
      gates[p]!();
      await until(() => applied === p + 1);
      await sleep(30); // let the page's IndexedDB writes finish outside the next measurement
    }
    times.sort((x, y) => x - y);
    const p95 = times[Math.floor(times.length * 0.95)]!;
    console.log(
      `[budget] archive page apply 500+500: p50=${times[Math.floor(times.length / 2)]!.toFixed(2)} ms p95=${p95.toFixed(2)} ms max=${times.at(-1)!.toFixed(2)} ms`,
    );
    expect(p95).toBeLessThanOrEqual(20);
  });
});
