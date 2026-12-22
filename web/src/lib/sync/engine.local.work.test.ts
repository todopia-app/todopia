import { jsWork } from "../../../test/js-work";
import { afterEach, describe, expect, it } from "vitest";
import { uuidv7 } from "../core/id";
import { Op } from "../core/pb/todopia/sync/v1/entities_pb";
import type { SyncEngine } from "./index";
import { list, mut, task } from "../../../test/sync-fixtures";
import { localEngine } from "../../../test/sync-harness";

// The local engine never acks (ADR 0042): a demo visitor's mutations pile up as pending overlays, a few hundred of them.
let engine: SyncEngine | undefined;
afterEach(async () => {
  await engine?.stop();
  engine = undefined;
});

describe("the local engine's work", () => {
  it("a change is a few steps per change already pending on the same task", async () => {
    engine = await localEngine({ lists: [list("l1")], tasks: Array.from({ length: 30 }, (_, i) => task(`t${i}`, { listId: "l1", title: `task ${i}`, sortKey: `a${i}` })) });
    const edit = () => {
      const m = mut(uuidv7(), Op.UPDATE, "t0", { task: { title: uuidv7() }, paths: ["title"] });
      return () => engine!.mutate([m]);
    };
    for (let i = 0; i < 100; i++) edit()();
    const at100 = jsWork(edit());
    for (let i = 101; i < 300; i++) edit()();
    const at300 = jsWork(edit());
    expect.soft(at300).toBeLessThanOrEqual(4_500);
    expect.soft((at300 - at100) / 200, "steps per pending change").toBeLessThanOrEqual(13);
  });
});
