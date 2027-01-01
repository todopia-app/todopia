import { jsWork } from "../../../test/js-work";
import { flushSync } from "svelte";
import { afterEach, describe, expect, it } from "vitest";
import { uuidv7 } from "../core/id";
import { ListKind, Op, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import type { SyncEngine } from "../sync";
import { observe } from "../../../test/reactive.svelte";
import { localEngine } from "../../../test/sync-harness";
import { list, mut, task, ts } from "../../../test/sync-fixtures";
import { notesInOrder } from "./notes";

// What the notes of every list cost (ADR 0102): one task in ten is a note, half of the lists are three deep. Every task is
// looked at once; only the notes ask for their lists.
let engine: SyncEngine | undefined;
afterEach(async () => {
  await engine?.stop();
  engine = undefined;
});

function seed(total: number) {
  const lists = [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" }), ...Array.from({ length: 60 }, (_, i) => list(`l${i}`, { parentId: i < 20 ? "" : `l${i - 20}`, sortKey: `b${i}` }))];
  const tasks = Array.from({ length: total }, (_, i) => task(`t${String(i).padStart(5, "0")}`, { listId: `l${i % 60}`, sortKey: `a${i}`, title: `row ${i}`, status: i % 10 ? TaskStatus.TODO : TaskStatus.NOTE, updatedAt: ts((i * 7919) % 100_000) }));
  return { lists, tasks };
}

describe("notesInOrder's work", () => {
  it("grows with the tasks, not with their square", async () => {
    const work = async (total: number) => {
      await engine?.stop();
      const e = (engine = await localEngine(seed(total)));
      expect(notesInOrder(e)).toHaveLength(total / 10);
      return jsWork(() => notesInOrder(e));
    };
    const [half, full] = [await work(5_000), await work(10_000)];
    expect.soft(full).toBeLessThanOrEqual(50_000);
    expect.soft(full / half).toBeLessThan(2.3);
  });

  it("one renamed task costs at most one more look at all of them", async () => {
    const e = (engine = await localEngine(seed(10_000)));
    let read = 0;
    const stop = observe(() => (read = notesInOrder(e).length));
    flushSync();
    expect(read).toBe(1_000);
    const once = jsWork(() => notesInOrder(e));
    const change = jsWork(() => {
      e.mutate([mut(uuidv7(), Op.UPDATE, "t00001", { task: { title: "renamed" }, paths: ["title"] })]);
      flushSync();
    });
    stop();
    expect(change / once).toBeLessThan(1.3);
  });
});
