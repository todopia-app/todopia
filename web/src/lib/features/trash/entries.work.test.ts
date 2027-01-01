import { jsWork } from "../../../../test/js-work";
import { afterEach, describe, expect, it } from "vitest";
import { ListKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import type { SyncEngine } from "../../sync";
import { localEngine } from "../../../../test/sync-harness";
import { list, tag, task, ts } from "../../../../test/sync-fixtures";
import { trashEntries } from "./entries";

// `trashEntries` is derived again whenever a batch appears or disappears. A third of the batches are lists with a sublist
// and 12 tasks, a third tasks with 3 subtasks, the rest tasks nested in a trashed list, and a tag now and then, among live
// rows; the engine's own batch index answers `trashBatches` / `inBatch`.
const DAY = 86_400_000;
const NOW = 1_000 * DAY;

let engine: SyncEngine | undefined;
afterEach(async () => {
  await engine?.stop();
  engine = undefined;
});

function seed(batches: number) {
  const lists = [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" })];
  const tasks = Array.from({ length: 2_000 }, (_, i) => task(`live${String(i).padStart(4, "0")}`, { listId: "inbox", sortKey: `a${i}` }));
  const tags = [];
  for (let i = 0; i < batches; i++) {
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

describe("trashEntries' work", () => {
  it("grows with the batches, not with their square", async () => {
    const work = async (batches: number) => {
      await engine?.stop();
      const e = (engine = await localEngine(seed(batches)));
      expect(trashEntries(e, NOW)).toHaveLength(batches);
      return jsWork(() => trashEntries(e, NOW));
    };
    const [half, full] = [await work(102), await work(204)];
    expect.soft(full).toBeLessThanOrEqual(26_000); // the words through `core/i18n` are about 2,500 of them
    expect.soft(full / half).toBeLessThan(2.3);
  });
});
