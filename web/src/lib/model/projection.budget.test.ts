import { afterEach, describe, expect, it } from "vitest";
import { evenKeys } from "../core/order";
import { list, task } from "../../../test/sync-fixtures";
import { makeEnv, type Env } from "../../../test/sync-harness";
import { project, type TaskRepo } from "./projection";
import { createTask, endSortKey, moveTask } from "./task";

// Budget of the multi-selection spec: a bulk step over 200 tasks, command + apply <= 50 ms p95 with
// 10 000 tasks in the store. The projection's reads (every item asks `tasksIn` for its place) get at
// most 20 ms of it, so the set forms of Task 3 have the rest. The real engine holds the 10 000 tasks, real
// timers; numbers are printed so they can be reported. The engine's own sorted read of a key (one per key
// and step, which `project` memoises; a single-item command pays it too) is read before the clock starts:
// what is timed is the projection's work, its overlay and its merges.
let env: Env | undefined;
afterEach(async () => {
  await env?.engine.stop();
  env = undefined;
});

const N = 10_000;
const STEP = 200;
const READS_BUDGET_MS = 20;

async function engineWith10kInOneList() {
  env = makeEnv();
  const keys = evenKeys(N);
  env.srv.snapshot = {
    syncId: 5n,
    lists: [list("l1"), list("l2", { sortKey: "b" })],
    tasks: Array.from({ length: N }, (_, i) => task(`t${String(i).padStart(5, "0")}`, { listId: "l1", sortKey: keys[i]! })),
  };
  await env.engine.start();
  for (let i = 0; i < 2000 && env.engine.tasks.size < N; i++) await new Promise<void>((r) => setTimeout(r, 1));
  expect(env.engine.tasks.size).toBe(N);
  return env.engine;
}

/** The engine as a `TaskRepo` whose reads of the one big list were taken up front. */
function repoOf(engine: Awaited<ReturnType<typeof engineWith10kInOneList>>): TaskRepo {
  const l1 = engine.tasksIn("l1");
  return {
    tasks: engine.tasks,
    lists: engine.lists,
    goals: engine.goals,
    tags: engine.tags,
    tagsOf: (id) => engine.tagsOf(id),
    tasksIn: (id) => (id === "l1" ? l1 : engine.tasksIn(id)),
    childrenOf: (id) => engine.childrenOf(id),
  };
}

const report = (what: string, times: number[]) => {
  const sorted = [...times].sort((a, b) => a - b);
  const total = times.reduce((s, t) => s + t, 0);
  console.log(
    `[budget] projection ${what} on ${N} tasks, ${STEP} items: total=${total.toFixed(2)} ms p95=${sorted[Math.floor(STEP * 0.95)]!.toFixed(3)} ms max=${sorted.at(-1)!.toFixed(3)} ms`,
  );
  return total;
};

describe("budgets", () => {
  it(`200 successive appends to a 10k-task list: the projection's reads <= ${READS_BUDGET_MS} ms in all`, async () => {
    const engine = await engineWith10kInOneList();
    const p = project(repoOf(engine));
    const times: number[] = [];
    for (let i = 0; i < STEP; i++) {
      const t0 = performance.now();
      const key = endSortKey(p.tasksIn("l1"));
      p.add([createTask({ listId: "l1", title: `copy ${i}`, sortKey: key })]);
      times.push(performance.now() - t0);
    }
    expect(p.tasksIn("l1")).toHaveLength(N + STEP);
    expect(report("appends", times)).toBeLessThanOrEqual(READS_BUDGET_MS);
  });

  it(`200 successive moves to the end of the same list: the projection's reads <= ${READS_BUDGET_MS} ms in all`, async () => {
    const engine = await engineWith10kInOneList();
    const p = project(repoOf(engine));
    const ids = engine.tasksIn("l1").map((t) => t.id);
    const moved = Array.from({ length: STEP }, (_, i) => ids[i * 47]!);
    const times: number[] = [];
    for (const id of moved) {
      const t0 = performance.now();
      const key = endSortKey(p.tasksIn("l1"));
      p.add([moveTask(p.tasks.get(id)!, { listId: "l1", parentTaskId: null, sortKey: key })]);
      times.push(performance.now() - t0);
    }
    const rows = p.tasksIn("l1");
    expect(rows).toHaveLength(N);
    expect(rows.slice(-STEP).map((t) => t.id)).toEqual(moved);
    expect(report("moves", times)).toBeLessThanOrEqual(READS_BUDGET_MS);
  });
});
