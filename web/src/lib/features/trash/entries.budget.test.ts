import { afterEach, describe, expect, it } from "vitest";
import { ListKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { makeEnv, type Env } from "../../../../test/sync-harness";
import { list, tag, task, ts } from "../../../../test/sync-fixtures";
import { trashEntries } from "./entries";

// Budget of M5a spec §11.2: `trashEntries` over 200 batches <= 1 ms p95 (it is derived again
// whenever a batch appears or disappears). The real store: a snapshot through the sync harness
// holds 200 trashed batches (a third are lists with a sublist and 12 tasks, a third tasks with 3
// subtasks, the rest tasks nested in a trashed list, and a tag now and then) among live rows, and
// the engine's own batch index answers `trashBatches` / `inBatch`.

const DAY = 86_400_000;
const NOW = 1_000 * DAY;

let env: Env | undefined;
afterEach(async () => {
  await env?.engine.stop();
  env = undefined;
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(cond: () => boolean) {
  for (let i = 0; i < 2000 && !cond(); i++) await sleep(1);
  if (!cond()) throw new Error("timed out");
}

function seed() {
  const lists = [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" })];
  const tasks = Array.from({ length: 2_000 }, (_, i) => task(`live${String(i).padStart(4, "0")}`, { listId: "inbox", sortKey: `a${i}` }));
  const tags = [];
  for (let i = 0; i < 200; i++) {
    const b = `b${String(i).padStart(3, "0")}`;
    const gone = { deletedAt: ts(NOW - i * DAY), trashBatchId: b };
    if (i % 3 === 0) {
      lists.push(list(`l${i}`, { name: `List ${i}`, sortKey: `l${i}`, ...gone }));
      lists.push(list(`l${i}s`, { name: `Sub ${i}`, parentId: `l${i}`, sortKey: "a", ...gone }));
      for (let k = 0; k < 12; k++) tasks.push(task(`t${i}-${k}`, { listId: k % 2 ? `l${i}s` : `l${i}`, sortKey: `a${k}`, ...gone }));
    } else if (i % 3 === 1) {
      tasks.push(task(`t${i}`, { listId: "inbox", title: `Task ${i}`, sortKey: "a", ...gone }));
      for (let k = 0; k < 3; k++) tasks.push(task(`t${i}-${k}`, { listId: "inbox", parentTaskId: `t${i}`, sortKey: `a${k}`, ...gone }));
    } else if (i % 12 === 2) {
      tags.push(tag(`g${i}`, { name: `tag ${i}`, sortKey: `g${i}`, ...gone }));
    } else {
      // Nested in the previous list's batch (a task deleted before its list).
      tasks.push(task(`t${i}`, { listId: `l${i - 2}`, title: `Task ${i}`, sortKey: "a", ...gone }));
    }
  }
  return { lists, tasks, tags };
}

const p = (times: number[]) => {
  times.sort((a, b) => a - b);
  return { p50: times[Math.floor(times.length / 2)]!, p95: times[Math.floor(times.length * 0.95)]!, max: times.at(-1)! };
};

describe("trash entries budget", () => {
  it("trashEntries over 200 batches in the real store <= 1 ms p95 (500 runs)", async () => {
    const rows = seed();
    env = makeEnv();
    env.srv.snapshot = { syncId: 5n, ...rows };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === rows.tasks.length);
    const e = env.engine;
    expect(e.trashBatches()).toHaveLength(200);
    let n = 0;
    for (let i = 0; i < 50; i++) n = trashEntries(e, NOW).length; // warm-up
    expect(n).toBe(200);
    const times: number[] = [];
    for (let i = 0; i < 500; i++) {
      const t0 = performance.now();
      trashEntries(e, NOW);
      times.push(performance.now() - t0);
    }
    const { p50, p95, max } = p(times);
    console.log(`[budget] trashEntries (${n} batches, real store): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(p95).toBeLessThanOrEqual(1);
  });
});
