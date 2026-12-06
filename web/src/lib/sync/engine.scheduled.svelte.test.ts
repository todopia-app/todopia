import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { Op, ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { connectSocket, makeEnv, type Env } from "../../../test/sync-harness";
import { list, mut, task } from "../../../test/sync-fixtures";

// The store's `scheduled` index (the sidebar's "hide scheduled"): `scheduledIn(listId)`.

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

const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);
const allDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };

async function boot() {
  env = makeEnv();
  env.srv.snapshot = {
    syncId: 5n,
    lists: [list("inbox"), list("w")],
    tasks: [
      task("a", { listId: "inbox", sortKey: "b", ...allDay }),
      task("t", { listId: "inbox", sortKey: "a", scheduleKind: ScheduleKind.TIMED }),
      task("p", { listId: "inbox", sortKey: "c" }),
      task("x", { listId: "w", sortKey: "a", ...allDay }),
    ],
    tags: [],
    taskTags: [],
  };
  await env.engine.start();
  await connectSocket(env);
  return env.engine;
}

const update = (id: string, listId: string, fields: Parameters<typeof task>[1], paths: string[]) =>
  mut(uuidv7(), Op.UPDATE, id, { task: { listId, ...fields }, paths });

describe("scheduledIn", () => {
  it("the tasks of one list with an all-day or a timed schedule, in sort-key order", async () => {
    const engine = await boot();
    expect(ids(engine.scheduledIn("inbox"))).toEqual(["t", "a"]);
    expect(ids(engine.scheduledIn("w"))).toEqual(["x"]);
    expect(ids(engine.scheduledIn("nowhere"))).toEqual([]);
  });

  it("re-runs a reader of a list when a task gains or loses a schedule, not on a title change or in another list", async () => {
    const engine = await boot();
    const runs: string[][] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        runs.push(ids(engine.scheduledIn("inbox")));
      });
    });
    flushSync();
    engine.mutate([update("p", "inbox", { title: "renamed" }, ["title"])]);
    engine.mutate([update("x", "w", { scheduleKind: ScheduleKind.NONE }, ["schedule_kind"])]);
    flushSync();
    expect(runs).toHaveLength(1);
    engine.mutate([update("p", "inbox", allDay, ["schedule_kind", "start_date", "end_date"])]);
    flushSync();
    expect(runs.at(-1)).toEqual(["t", "a", "p"]);
    engine.mutate([update("a", "inbox", { scheduleKind: ScheduleKind.NONE }, ["schedule_kind"])]);
    flushSync();
    expect(runs.at(-1)).toEqual(["t", "p"]);
    expect(runs).toHaveLength(3);
    stop();
  });

  it("a move to another list moves the task between the two lists' sets", async () => {
    const engine = await boot();
    engine.mutate([update("a", "w", { sortKey: "z" }, ["list_id", "sort_key"])]);
    expect(ids(engine.scheduledIn("inbox"))).toEqual(["t"]);
    expect(ids(engine.scheduledIn("w"))).toEqual(["x", "a"]);
  });
});
