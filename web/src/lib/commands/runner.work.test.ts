import { jsWork, jsWorkAsync } from "../../../test/js-work";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScheduleKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { evenKeys } from "../core/order";
import type { Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { renameTask } from "../model/task";
import { commandDefs } from "./defs";
import { loadDuplicate } from "./duplicate-chunk";
import { createRegistry } from "./registry";
import { createCommands } from "./runner.svelte";
import { makeEnv, type Env } from "../../../test/sync-harness";
import { task } from "../../../test/sync-fixtures";
import { fakeContext } from "../../../test/commands-fixtures";

// What a command costs on the real engine, its mutations and its undo step included: spec M1c §2.3, and the
// multi-selection spec §10 for a step over a set.
let env: Env | undefined;
async function stop() {
  await env?.engine.stop();
  env = undefined;
}
afterEach(stop);

async function engineOf(tasks: Task[]) {
  await stop();
  env = makeEnv();
  env.srv.snapshot = { syncId: 5n, tasks };
  await env.engine.start();
  for (let i = 0; i < 2000 && env.engine.tasks.size < tasks.length; i++) await new Promise<void>((r) => setTimeout(r, 1));
  expect(env.engine.tasks.size).toBe(tasks.length);
  return env.engine;
}

const SET = 200;

describe("a command's work", () => {
  it("of a rename does not grow with the tasks", async () => {
    for (const n of [1000, 5000]) {
      const engine = await engineOf(Array.from({ length: n }, (_, i) => task(`t${i}`, { title: `task ${i}`, sortKey: `a${i}` })));
      const cmds = createCommands(
        fakeContext(engine),
        createRegistry([
          { id: "task.rename", title: "Rename task", run: (ctx, a) => ({ kind: "data", mutations: [renameTask(ctx.engine.tasks.get(a.id)!, a.title)] }) },
        ]),
        { apple: true },
      );
      cmds.run("task.rename", { id: "t1", title: "first" });
      expect.soft(jsWork(() => cmds.run("task.rename", { id: "t2", title: "edited" })), `among ${n}`).toBeLessThanOrEqual(800);
      cmds.dispose();
    }
  });

  it("of a step over 200 tasks (shift, complete, delete) is the tasks', in one outbox batch", async () => {
    for (const n of [1000, 5000]) {
      const day = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
      const engine = await engineOf(Array.from({ length: n }, (_, i) => task(`t${String(i).padStart(5, "0")}`, { title: `task ${i}`, sortKey: `a${i}`, ...day })));
      const mutate = vi.spyOn(engine, "mutate");
      const cmds = createCommands(fakeContext(engine), createRegistry(commandDefs), { apple: true });
      const ids = [...engine.tasks.keys()];
      const items = (k: number) => ids.slice(k * SET, (k + 1) * SET).map((id) => ({ id }));
      const steps = {
        shift: () => cmds.run("task.shift", { items: items(0), days: 1 }),
        complete: () => cmds.run("task.toggleDone", { items: items(1) }),
        delete: () => cmds.run("task.delete", { items: items(2) }),
      };
      for (const [name, step] of Object.entries(steps)) {
        mutate.mockClear();
        const work = jsWork(() => expect(step()).toBe("ran"));
        expect(mutate.mock.calls.length, `${name}: one outbox batch`).toBe(1);
        expect(mutate.mock.calls[0]![0].length, `${name}: a mutation per task`).toBeGreaterThanOrEqual(SET);
        expect.soft(work / SET, `${name}, a task among ${n}`).toBeLessThanOrEqual(name === "complete" ? 1_500 : 1_000);
      }
      cmds.dispose();
    }
  });

  // Duplicate tasks spec §11: every copy goes right after its original in one long list. The step is a lazy chunk (O1 = B).
  it("of a duplicate of 200 tasks, a set or one tree, is the copies', in one outbox batch", async () => {
    await loadDuplicate();
    const tree = (keys: string[]) => {
      const [childKeys, grandKeys] = [evenKeys(19), evenKeys(180)];
      return [
        task("z-root", { title: "root", sortKey: keys[0]! }),
        ...Array.from({ length: 19 }, (_, k) => task(`z-c${k}`, { title: `child ${k}`, sortKey: childKeys[k]!, parentTaskId: "z-root" })),
        ...Array.from({ length: 180 }, (_, k) => task(`z-g${k}`, { title: `grandchild ${k}`, sortKey: grandKeys[k]!, parentTaskId: `z-c${k % 19}` })),
      ];
    };
    for (const n of [1000, 5000]) {
      const keys = evenKeys(n);
      const engine = await engineOf([...Array.from({ length: n - SET }, (_, i) => task(`t${String(i).padStart(5, "0")}`, { title: `task ${i}`, sortKey: keys[i + 1]! })), ...tree(keys)]);
      const mutate = vi.spyOn(engine, "mutate");
      const cmds = createCommands(fakeContext(engine), createRegistry(commandDefs), { apple: true });
      const ids = [...engine.tasks.keys()].filter((id) => id.startsWith("t"));
      const cases = { "a set": { items: ids.slice(0, SET).map((id) => ({ id })) }, "a tree": { id: "z-root" } };
      for (const [name, args] of Object.entries(cases)) {
        mutate.mockClear();
        const work = await jsWorkAsync(async () => expect(await cmds.run("task.duplicate", args)).toEqual({ ok: true }));
        expect(mutate.mock.calls.length, `${name}: one outbox batch`).toBe(1);
        expect(mutate.mock.calls[0]![0].length, `${name}: a mutation per copy`).toBe(SET);
        expect.soft(work / SET, `${name}, a copy among ${n}`).toBeLessThanOrEqual(1_400);
      }
      cmds.dispose();
    }
  });
});
