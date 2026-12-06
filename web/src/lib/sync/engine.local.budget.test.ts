import { create } from "@bufbuild/protobuf";
import { afterEach, describe, expect, it } from "vitest";
import { uuidv7 } from "../core/id";
import { Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { SnapshotSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import { createSyncEngine, type SyncEngine } from "./index";
import { list, mut, task } from "../../../test/sync-fixtures";

// The local engine never acks (ADR 0042): a demo visitor's mutations pile up as pending overlays. A visitor
// makes a few hundred; mutate stays within spec §6.2's 1 ms p95 with 300 already pending on one task.
let engine: SyncEngine | undefined;
afterEach(async () => {
  await engine?.stop();
  engine = undefined;
});

describe("local engine budgets", () => {
  it("mutate with 300 pending on the same task <= 1 ms p95", async () => {
    const tasks = Array.from({ length: 30 }, (_, i) => task(`t${i}`, { listId: "l1", title: `task ${i}`, sortKey: `a${i}` }));
    engine = createSyncEngine({ workspaceId: "w1", baseUrl: "", local: { snapshot: create(SnapshotSchema, { syncId: 1n, lists: [list("l1")], tasks }) } });
    await engine.start();
    for (let i = 0; i < 300; i++) engine.mutate([mut(uuidv7(), Op.UPDATE, "t0", { task: { title: `w${i}` }, paths: ["title"] })]);
    const times: number[] = [];
    for (let i = 0; i < 200; i++) {
      const t0 = performance.now();
      engine.mutate([mut(uuidv7(), Op.UPDATE, "t0", { task: { title: `r${i}` }, paths: ["title"] })]);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)]!;
    console.log(`local mutate with 300+ pending: p95 ${p95.toFixed(3)} ms`);
    expect(p95).toBeLessThanOrEqual(1);
  });
});
