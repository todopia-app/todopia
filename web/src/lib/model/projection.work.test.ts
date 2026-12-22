import { jsWork } from "../../../test/js-work";
import { afterEach, describe, expect, it } from "vitest";
import { evenKeys } from "../core/order";
import type { SyncEngine } from "../sync";
import { list, task } from "../../../test/sync-fixtures";
import { localEngine } from "../../../test/sync-harness";
import { project } from "./projection";
import { createTask, endSortKey, moveTask } from "./task";

// A bulk step over 200 tasks asks the projection for `tasksIn` once per item. The list is read from the engine and merged
// with the overlay; what each further item costs must not grow with the list.
let engine: SyncEngine | undefined;
afterEach(async () => {
  await engine?.stop();
  engine = undefined;
});

const STEP = 200;

async function oneList(n: number): Promise<SyncEngine> {
  await engine?.stop();
  const keys = evenKeys(n);
  engine = await localEngine({
    lists: [list("l1"), list("l2", { sortKey: "b" })],
    tasks: Array.from({ length: n }, (_, i) => task(`t${String(i).padStart(5, "0")}`, { listId: "l1", sortKey: keys[i]! })),
  });
  engine.tasksIn("l1"); // the engine's own sorted read of the key, one per step, memoized
  return engine;
}

describe("the projection's work", () => {
  it("200 successive appends to a list do not grow with the list", async () => {
    const append = async (n: number) => {
      const p = project(await oneList(n));
      const work = jsWork(() => {
        for (let i = 0; i < STEP; i++) p.add([createTask({ listId: "l1", title: `copy ${i}`, sortKey: endSortKey(p.tasksIn("l1")) })]);
      });
      expect(p.tasksIn("l1")).toHaveLength(n + STEP);
      return work;
    };
    expect.soft(await append(1000)).toBeLessThanOrEqual(55_000);
    expect.soft(await append(4000)).toBeLessThanOrEqual(55_000);
  });

  it("nor do 200 successive moves to its end", async () => {
    const move = async (n: number) => {
      const e = await oneList(n);
      const p = project(e);
      const ids = e.tasksIn("l1").map((t) => t.id);
      const moved = Array.from({ length: STEP }, (_, i) => ids[i * 4]!);
      const work = jsWork(() => {
        for (const id of moved) p.add([moveTask(p.tasks.get(id)!, { listId: "l1", parentTaskId: null, sortKey: endSortKey(p.tasksIn("l1")) })]);
      });
      const rows = p.tasksIn("l1");
      expect(rows).toHaveLength(n);
      expect(rows.slice(-STEP).map((t) => t.id)).toEqual(moved);
      return work;
    };
    expect.soft(await move(1000)).toBeLessThanOrEqual(62_000);
    expect.soft(await move(4000)).toBeLessThanOrEqual(62_000);
  });
});
