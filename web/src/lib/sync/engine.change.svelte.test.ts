import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { EntityKind, Op, RejectCode } from "../core/pb/todopia/sync/v1/entities_pb";
import type { ChangeBatch } from "./engine";
import { ackResult, connectSocket, deltaMsg, flush, makeEnv, until, type Env } from "../../../test/sync-harness";
import { list, mut, tag, task, taskTag } from "../../../test/sync-fixtures";

// M4a: `onChange`, the engine's change feed (spec §8). One batch per apply, only ids whose visible
// state really changed.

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

const batch = (over: Partial<Record<keyof ChangeBatch, string[]>> = {}): ChangeBatch => ({
  task: [],
  list: [],
  tag: [],
  goal: [],
  goal_checkin: [],
  life_record: [],
  task_tag: [],
  attachment: [],
  user_settings: [],
  calendar_account: [],
  external_calendar: [],
  external_event: [],
  entitlement: [],
  ...over,
});

const taskChange = (syncId: bigint, id: string, over: Parameters<typeof task>[1] = {}, clientMutId = "") => ({
  syncId,
  entity: EntityKind.TASK,
  entityId: id,
  op: Op.UPDATE,
  clientMutId,
  row: { case: "task" as const, value: task(id, over) },
});

const rename = (id: string, title: string, clientMutId = uuidv7()) =>
  mut(clientMutId, Op.UPDATE, id, { task: { title }, paths: ["title"] });

const SNAPSHOT = {
  syncId: 5n,
  lists: [list("l1")],
  tasks: [task("t1", { title: "old", listId: "l1" }), task("t2", { title: "two", listId: "l1" })],
};

async function boot(snapshot: Env["srv"]["snapshot"] = SNAPSHOT) {
  env = makeEnv();
  env.srv.snapshot = snapshot;
  const engine = env.engine;
  const got = vi.fn<(b: ChangeBatch) => void>();
  engine.onChange(got);
  await engine.start();
  const ws = await connectSocket(env);
  got.mockClear(); // the hydrate and the bootstrap are asserted on their own
  return { engine, ws, e: env, got };
}

describe("onChange", () => {
  it("reports a local mutate once, with every kind present", async () => {
    const { engine, got } = await boot();
    engine.mutate([rename("t1", "mine"), mut(uuidv7(), Op.CREATE, "t3", { task: { title: "three" } })]);
    expect(got).toHaveBeenCalledTimes(1);
    expect(got.mock.calls[0]![0]).toEqual(batch({ task: ["t1", "t3"] }));
  });

  it("reports ids of every kind a mutate touched", async () => {
    const { engine, got } = await boot();
    engine.mutate([
      mut(uuidv7(), Op.CREATE, "g1", { tag: { name: "home" } }),
      mut(uuidv7(), Op.CREATE, "l2", { list: { name: "L2" } }),
      mut(uuidv7(), Op.CREATE, "tt1", { taskTag: { taskId: "t1", tagId: "g1" } }),
    ]);
    expect(got).toHaveBeenCalledTimes(1);
    expect(got.mock.calls[0]![0]).toEqual(batch({ tag: ["g1"], list: ["l2"], task_tag: ["tt1"] }));
  });

  it("does not report a no-op recompute (an update that sets the value it already has)", async () => {
    const { engine, got } = await boot();
    engine.mutate([rename("t1", "old")]);
    expect(got).not.toHaveBeenCalled();
  });

  it("reports a remote delta once, after the store and the indexes are updated", async () => {
    const { engine, ws, got } = await boot();
    const seen: { title?: string; inList: string[] }[] = [];
    got.mockImplementation(() =>
      seen.push({ title: engine.tasks.get("t1")?.title, inList: engine.tasksIn("l1").map((t) => t.title) }),
    );
    ws.receive(
      deltaMsg(5n, 6n, [
        taskChange(6n, "t1", { title: "remote", listId: "l1" }),
        taskChange(7n, "t2", { title: "two", listId: "l1" }), // the same row: no change
      ]),
    );
    await flush(1);
    expect(got).toHaveBeenCalledTimes(1);
    expect(got.mock.calls[0]![0]).toEqual(batch({ task: ["t1"] }));
    expect(seen).toEqual([{ title: "remote", inList: ["remote", "two"] }]);
  });

  it("reports a delta that creates and one that removes a row", async () => {
    const { engine, ws, got } = await boot();
    ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "t9", { title: "new" })]));
    await flush(1);
    expect(got.mock.calls.at(-1)![0]).toEqual(batch({ task: ["t9"] }));
    ws.receive(
      deltaMsg(6n, 7n, [
        { syncId: 7n, entity: EntityKind.TASK, entityId: "t9", op: Op.PURGE, clientMutId: "", row: { case: undefined } },
      ]),
    );
    await flush(1);
    expect(got.mock.calls.at(-1)![0]).toEqual(batch({ task: ["t9"] }));
    expect(engine.tasks.has("t9")).toBe(false);
  });

  it("an ack that drops an overlay without changing the value reports nothing", async () => {
    const { engine, ws, got } = await boot();
    const m = rename("t1", "mine");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    expect(got).toHaveBeenCalledTimes(1);
    ackResult(ws, 6n);
    await flush(2);
    // The ack keeps the effect in the overlay until the delta arrives; then the overlay drops and
    // the value stays "mine".
    ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "t1", { title: "mine", listId: "l1" }, m.clientMutId)]));
    await flush(2);
    expect(engine.tasks.get("t1")?.title).toBe("mine");
    expect(got).toHaveBeenCalledTimes(1);
  });

  it("an ack whose sync id the cursor already passed recomputes: reported only when the value moved", async () => {
    const { engine, ws, got } = await boot();
    const m = rename("t1", "mine");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    got.mockClear();
    // A remote change wins at sync 6, then the ack says our mutation was sync 6 too.
    ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "t1", { title: "remote", listId: "l1" })]));
    await flush(1);
    expect(got).toHaveBeenCalledTimes(0); // "mine" still masks the row: visible value unchanged
    ackResult(ws, 6n);
    await flush(2);
    expect(engine.tasks.get("t1")?.title).toBe("remote");
    expect(got).toHaveBeenCalledTimes(1);
    expect(got.mock.calls[0]![0]).toEqual(batch({ task: ["t1"] }));
  });

  it("a reject that rolls back is reported once, after the onReject callbacks, on the rolled-back store", async () => {
    const { engine, ws, got } = await boot();
    const m = rename("t1", "mine");
    engine.mutate([m]);
    await until(() => ws.pushes().length === 1);
    got.mockClear();
    const order: string[] = [];
    got.mockImplementation(() => order.push(`change:${engine.tasks.get("t1")?.title}`));
    engine.onReject(() => order.push("reject"));
    ws.receive({
      msg: {
        case: "pushResult",
        value: {
          workspaceId: "w",
          results: [
            { clientMutId: m.clientMutId, result: { case: "reject", value: { code: RejectCode.DELETED, message: "x" } } },
          ],
        },
      },
    });
    await flush(2);
    expect(got).toHaveBeenCalledTimes(1);
    expect(got.mock.calls[0]![0]).toEqual(batch({ task: ["t1"] }));
    expect(order).toEqual(["reject", "change:old"]);
  });

  it("a bootstrap replace reports created, removed and changed rows, not identical ones", async () => {
    const { e, ws, got } = await boot({
      syncId: 5n,
      lists: [list("l1")],
      tasks: [task("t1", { title: "old" }), task("t2", { title: "gone" }), task("t4", { title: "same" })],
    });
    e.srv.snapshot = {
      syncId: 20n,
      lists: [list("l1")],
      tasks: [task("t1", { title: "server" }), task("t3"), task("t4", { title: "same" })],
    };
    ws.receive({ msg: { case: "resetRequired", value: { workspaceId: "w" } } });
    await flush(3);
    await connectSocket(e, 1);
    expect(got).toHaveBeenCalledTimes(1);
    expect(got.mock.calls[0]![0]).toEqual(batch({ task: ["t1", "t2", "t3"] }));
  });

  it("the first bootstrap reports every row it creates", async () => {
    env = makeEnv();
    env.srv.snapshot = { ...SNAPSHOT, tags: [tag("g1")], taskTags: [taskTag("t1", "g1")] };
    const got = vi.fn<(b: ChangeBatch) => void>();
    env.engine.onChange(got);
    await env.engine.start();
    await connectSocket(env);
    const all = got.mock.calls.map(([b]) => b);
    expect(all.flatMap((b) => b.task).sort()).toEqual(["t1", "t2"]);
    expect(all.flatMap((b) => b.list)).toEqual(["l1"]);
    expect(all.flatMap((b) => b.tag)).toEqual(["g1"]);
    expect(all.flatMap((b) => b.task_tag)).toHaveLength(1);
  });

  it("the hydrate of start() reports every stored row, once", async () => {
    const storage = new IDBFactory();
    env = makeEnv({ storage });
    env.srv.snapshot = SNAPSHOT;
    await env.engine.start();
    await connectSocket(env);
    await env.engine.stop();

    env = makeEnv({ storage });
    const got = vi.fn<(b: ChangeBatch) => void>();
    let rows = -1;
    env.engine.onChange((b) => {
      got(b);
      rows = env!.engine.tasks.size;
    });
    await env.engine.start();
    expect(got).toHaveBeenCalledTimes(1);
    expect(got.mock.calls[0]![0]).toEqual(batch({ task: ["t1", "t2"], list: ["l1"] }));
    expect(rows).toBe(2);
  });

  it("a throwing callback does not stop the others", async () => {
    const { engine, got } = await boot();
    engine.onChange(() => {
      throw new Error("boom");
    });
    const later = vi.fn();
    engine.onChange(later);
    engine.mutate([rename("t1", "mine")]);
    expect(got).toHaveBeenCalledTimes(1);
    expect(later).toHaveBeenCalledTimes(1);
    expect(engine.tasks.get("t1")?.title).toBe("mine");
  });

  it("an unsubscribed callback is not called", async () => {
    const { engine } = await boot();
    const gone = vi.fn();
    engine.onChange(gone)();
    const other = vi.fn();
    const off2 = engine.onChange(other);
    engine.mutate([rename("t1", "mine")]);
    expect(gone).not.toHaveBeenCalled();
    expect(other).toHaveBeenCalledTimes(1);
    off2();
    engine.mutate([rename("t1", "mine2")]);
    expect(other).toHaveBeenCalledTimes(1);
  });
});
