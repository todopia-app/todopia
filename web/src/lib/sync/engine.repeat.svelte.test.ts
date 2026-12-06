import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { Op, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { connectSocket, makeEnv, type Env } from "../../../test/sync-harness";
import { list, mut, repeating, task } from "../../../test/sync-fixtures";

// M5b (spec §4.3, §8; plan R9): `repeatingTasks()` over the store's `repeat` index.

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

async function boot() {
  env = makeEnv();
  env.srv.snapshot = {
    syncId: 5n,
    lists: [list("inbox")],
    tasks: [
      repeating("r1", "FREQ=DAILY", "2026-11-16", { listId: "inbox", sortKey: "b" }),
      repeating("r2", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { listId: "inbox", sortKey: "a", status: TaskStatus.DONE }),
      task("p", { listId: "inbox", sortKey: "c" }),
    ],
    tags: [],
    taskTags: [],
  };
  await env.engine.start();
  await connectSocket(env);
  return env.engine;
}

const update = (id: string, fields: Parameters<typeof task>[1], paths: string[]) => mut(uuidv7(), Op.UPDATE, id, { task: { listId: "inbox", ...fields }, paths });

describe("repeatingTasks", () => {
  it("every task with a rule, done ones included, in sort-key order", async () => {
    const engine = await boot();
    expect(ids(engine.repeatingTasks())).toEqual(["r2", "r1"]);
  });

  it("re-runs a reader when a rule is set or cleared, not on a title change", async () => {
    const engine = await boot();
    const runs: string[][] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        runs.push(ids(engine.repeatingTasks()));
      });
    });
    flushSync();
    engine.mutate([update("p", { title: "renamed" }, ["title"])]);
    flushSync();
    expect(runs).toHaveLength(1);
    engine.mutate([update("p", { rrule: "FREQ=DAILY" }, ["rrule"])]);
    flushSync();
    expect(runs.at(-1)).toEqual(["r2", "r1", "p"]);
    engine.mutate([update("r1", { rrule: "" }, ["rrule"])]);
    flushSync();
    expect(runs.at(-1)).toEqual(["r2", "p"]);
    expect(runs).toHaveLength(3);
    stop();
  });
});
