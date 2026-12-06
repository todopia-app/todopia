import { afterEach, describe, expect, it, vi } from "vitest";
import { ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { evenKeys } from "../core/order";
import { renameTask } from "../model/task";
import type { CommandArgs } from "./types";
import { commandDefs } from "./defs";
import { loadDuplicate } from "./duplicate-chunk";
import { createRegistry } from "./registry";
import { createCommands } from "./runner.svelte";
import { makeEnv, type Env } from "../../../test/sync-harness";
import { task } from "../../../test/sync-fixtures";
import { fakeContext } from "../../../test/commands-fixtures";

// Budget of spec M1c §2.3 and, for a set step, of the multi-selection spec §10 on the real engine. Real timers;
// numbers are printed so they can be reported.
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

describe("budgets", () => {
  it("run of a one-mutation rename on 10k tasks <= 1 ms p95 (200 runs)", async () => {
    env = makeEnv();
    env.srv.snapshot = {
      syncId: 5n,
      tasks: Array.from({ length: 10_000 }, (_, i) =>
        task(`t${String(i).padStart(5, "0")}`, { title: `task ${i}`, sortKey: `a${i}`, priority: i % 4 }),
      ),
    };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 10_000);
    const engine = env.engine;
    const cmds = createCommands(
      fakeContext(engine),
      createRegistry([
        {
          id: "task.rename",
          title: "Rename task",
          run: (ctx, a) => ({ kind: "data", mutations: [renameTask(ctx.engine.tasks.get(a.id)!, a.title)] }),
        },
      ]),
      { apple: true },
    );
    const ids = [...engine.tasks.keys()];
    const times: number[] = [];
    for (let i = 0; i < 200; i++) {
      const id = ids[(i * 47) % ids.length]!;
      const t0 = performance.now();
      cmds.run("task.rename", { id, title: `edit ${i}` });
      times.push(performance.now() - t0);
    }
    cmds.dispose();
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)]!;
    console.log(
      `[budget] command run on 10k tasks: p50=${times[100]!.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${times.at(-1)!.toFixed(3)} ms`,
    );
    expect(p95).toBeLessThanOrEqual(1);
  });

  // Multi-selection spec §10: a bulk step over 200 tasks, command + apply (the registry's real defs, the
  // real engine's synchronous `mutate`) ≤ 50 ms p95, and every step one `mutate` call (one outbox batch).
  it("a set step over 200 tasks (shift, complete, delete): command + apply <= 50 ms p95, one outbox batch", async () => {
    env = makeEnv();
    env.srv.snapshot = {
      syncId: 5n,
      tasks: Array.from({ length: 10_000 }, (_, i) =>
        task(`t${String(i).padStart(5, "0")}`, {
          title: `task ${i}`,
          sortKey: `a${i}`,
          status: TaskStatus.TODO,
          scheduleKind: ScheduleKind.ALL_DAY,
          startDate: "2026-11-16",
          endDate: "2026-11-16",
        }),
      ),
    };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 10_000);
    const engine = env.engine;
    const mutate = vi.spyOn(engine, "mutate");
    const cmds = createCommands(fakeContext(engine), createRegistry(commandDefs), { apple: true });
    const ids = [...engine.tasks.keys()];
    const RUNS = 30;
    const SET = 200;
    // A different set of 200 each run (the delete needs live tasks; the others use the same slices).
    const items = (run: number) => ids.slice(run * SET, (run + 1) * SET).map((id) => ({ id }));
    const step = (name: string, make: (run: number) => () => unknown) => {
      const times: number[] = [];
      for (let run = 0; run < RUNS; run++) {
        const go = make(run);
        const before = mutate.mock.calls.length;
        const t0 = performance.now();
        go();
        times.push(performance.now() - t0);
        expect(mutate.mock.calls.length - before, `${name} run ${run}: one outbox batch`).toBe(1);
        expect(mutate.mock.calls.at(-1)![0].length, `${name} run ${run}: a mutation per task`).toBeGreaterThanOrEqual(SET);
      }
      times.sort((a, b) => a - b);
      const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
      console.log(`[budget] set step ${name} over ${SET} tasks: p50=${times[RUNS >> 1]!.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${times.at(-1)!.toFixed(3)} ms`);
      return p95;
    };
    // Every task of a set moves a day (alternating direction, so the dates stay in range).
    const shift = step("shift", (run) => () => expect(cmds.run("task.shift", { items: items(0), days: run % 2 === 0 ? 1 : -1 })).toBe("ran"));
    // Complete the 200, then reopen them, alternately.
    const complete = step("complete", () => () => expect(cmds.run("task.toggleDone", { items: items(1) })).toBe("ran"));
    // Each run deletes 200 tasks no earlier run did.
    const remove = step("delete", (run) => () => expect(cmds.run("task.delete", { items: items(run + 2) })).toBe("ran"));
    cmds.dispose();
    expect(shift).toBeLessThanOrEqual(50);
    expect(complete).toBeLessThanOrEqual(50);
    expect(remove).toBeLessThanOrEqual(50);
  });

  // Duplicate tasks spec §11: a duplicate step over 200 tasks, a set of 200 and one task with a 200-node subtree, on 10k
  // tasks in one list (the long-list case: every copy goes right after its original among them), command + apply
  // <= 50 ms p95, one outbox write. The run is an effect (O1 = B: the copy step is a lazy chunk, loaded here as the idle
  // preload loads it), so each run is timed to the `await` of its outcome, the write included. Each case has its own
  // engine: the outbox of the first (6000 creates, never acked here) would otherwise slow the second's overlay.
  describe("a duplicate step over 200 tasks", () => {
    const SET = 200;
    const RUNS = 30;
    // 10k top-level keys spread evenly (a copy between two neighbours needs no rebalance: that is ADR 0006's rare case),
    // then one tree: a root, 19 children, 180 grandchildren (200 nodes).
    const TREE = "z-root";
    const rootKeys = evenKeys(10_000);
    const childKeys = evenKeys(19);
    const grandKeys = evenKeys(180);
    const tree = [
      task(TREE, { title: "root", sortKey: rootKeys[0]! }),
      ...Array.from({ length: 19 }, (_, k) => task(`z-c${k}`, { title: `child ${k}`, sortKey: childKeys[k]!, parentTaskId: TREE })),
      ...Array.from({ length: 180 }, (_, k) => task(`z-g${k}`, { title: `grandchild ${k}`, sortKey: grandKeys[k]!, parentTaskId: `z-c${k % 19}` })),
    ];

    async function measure(name: string, args: (run: number, ids: string[]) => CommandArgs["task.duplicate"]): Promise<number> {
      await loadDuplicate();
      env = makeEnv();
      env.srv.snapshot = {
        syncId: 5n,
        tasks: [
          ...Array.from({ length: 10_000 - tree.length }, (_, i) =>
            task(`t${String(i).padStart(5, "0")}`, { title: `task ${i}`, sortKey: rootKeys[i + 1]!, status: TaskStatus.TODO }),
          ),
          ...tree,
        ],
      };
      await env.engine.start();
      await until(() => env!.engine.tasks.size === 10_000);
      const engine = env.engine;
      const mutate = vi.spyOn(engine, "mutate");
      const cmds = createCommands(fakeContext(engine), createRegistry(commandDefs), { apple: true });
      const ids = [...engine.tasks.keys()].filter((id) => id.startsWith("t"));
      const times: number[] = [];
      for (let run = 0; run < RUNS; run++) {
        const before = mutate.mock.calls.length;
        const t0 = performance.now();
        const r = cmds.run("task.duplicate", args(run, ids));
        expect(typeof r, `${name} run ${run}: an effect`).toBe("object");
        expect(await r).toEqual({ ok: true });
        times.push(performance.now() - t0);
        expect(mutate.mock.calls.length - before, `${name} run ${run}: one outbox write`).toBe(1);
        expect(mutate.mock.calls.at(-1)![0].length, `${name} run ${run}: a mutation per copy`).toBe(SET);
      }
      cmds.dispose();
      times.sort((a, b) => a - b);
      const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
      console.log(`[budget] duplicate ${name}: p50=${times[RUNS >> 1]!.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${times.at(-1)!.toFixed(3)} ms`);
      return p95;
    }

    it("a set of 200 tasks: command + apply <= 50 ms p95, one outbox write", async () => {
      // A different set of 200 each run.
      expect(await measure("a set of 200 tasks", (run, ids) => ({ items: ids.slice(run * SET, (run + 1) * SET).map((id) => ({ id })) }))).toBeLessThanOrEqual(50);
    });

    it("one task with a 200-node subtree: command + apply <= 50 ms p95, one outbox write", async () => {
      expect(await measure("one task with a 200-node subtree", () => ({ id: TREE }))).toBeLessThanOrEqual(50);
    });
  });
});
