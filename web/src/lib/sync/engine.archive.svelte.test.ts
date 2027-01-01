import { IDBFactory } from "fake-indexeddb";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { EntityKind, Op, type Task, type TaskTag } from "../core/pb/todopia/sync/v1/entities_pb";
import type { ArchivePageSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import type { ArchiveEvent, ChangeBatch } from "./engine";
import { openPersistence } from "./persistence";
import { caughtUp, connectSocket, deltaMsg, flush, makeEnv, until, type Env } from "../../../test/sync-harness";
import { list, mut, tag, task, taskTag } from "../../../test/sync-fixtures";

// M4b: the device archive in the engine (spec §5.3–§5.7, ADR 0014): the pull after the first
// catch-up, admission (memory only) and promotion (into `entities`).

// Every archive read the engine's persistence makes (a CREATE delta must make none); `afterRead`
// runs when a read has its answer, before the engine sees it (a delta racing a promotion); a promise
// it returns holds the answer until it settles (a page that goes away while the promotion reads).
// `queued`: every entity row queued for `entities` (`kind:id`), so a test can wait for a promotion's writes.
const reads = vi.hoisted(() => [] as string[]);
const queued = vi.hoisted(() => [] as string[]);
const hooks = vi.hoisted(() => ({ afterRead: undefined as ((name: string) => void | Promise<void>) | undefined }));
vi.mock("./persistence", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./persistence")>();
  return {
    ...mod,
    openPersistence: async (...a: Parameters<typeof mod.openPersistence>) => {
      const p = await mod.openPersistence(...a);
      const queue = p.queue.bind(p);
      p.queue = (w) => {
        if (w.type === "putEntity") queued.push(`${w.kind}:${w.row.id}`);
        queue(w);
      };
      for (const name of ["readArchive", "archiveGet", "archiveByOwner"] as const) {
        const orig = p[name].bind(p) as (...x: unknown[]) => unknown;
        Object.assign(p, {
          [name]: async (...x: unknown[]) => {
            reads.push(name);
            const r = await orig(...x);
            const held = hooks.afterRead?.(name);
            if (held) await held;
            return r;
          },
        });
      }
      return p;
    },
  };
});

let env: Env | undefined;

beforeEach(() => {
  resetUuidv7ForTest();
  reads.length = 0;
  queued.length = 0;
  hooks.afterRead = undefined;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});
afterEach(async () => {
  await env?.engine.stop();
  env = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Page = MessageInitShape<typeof ArchivePageSchema>;
const page = (tasks: Task[], links: TaskTag[], syncId = 5n, nextCursor = ""): Page => ({
  tasks,
  taskTags: links,
  syncId,
  nextCursor,
});

const SNAPSHOT = {
  syncId: 5n,
  lists: [list("l1")],
  tasks: [task("live", { title: "live" })],
  tags: [tag("g1"), tag("g2")],
  taskTags: [taskTag("live", "g1")],
};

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

const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);

const taskChange = (syncId: bigint, id: string, over: Parameters<typeof task>[1] = {}, op = Op.UPDATE) => ({
  syncId,
  entity: EntityKind.TASK,
  entityId: id,
  op,
  clientMutId: "",
  row: { case: "task" as const, value: task(id, over) },
});
const linkChange = (syncId: bigint, taskId: string, tagId: string) => ({
  syncId,
  entity: EntityKind.TASK_TAG,
  entityId: `${taskId}:${tagId}`,
  op: Op.CREATE,
  clientMutId: "",
  row: { case: "taskTag" as const, value: taskTag(taskId, tagId) },
});
const purgeChange = (syncId: bigint, entity: EntityKind, entityId: string) => ({
  syncId,
  entity,
  entityId,
  op: Op.PURGE,
  clientMutId: "",
});

/** Start, connect and (unless `synced: false`) catch up; the archive answers are set before. */
async function boot(o: { storage?: IDBFactory; archive?: Env["srv"]["archive"]; synced?: boolean; at?: bigint } = {}) {
  env = makeEnv({ storage: o.storage ?? new IDBFactory() });
  env.srv.snapshot = SNAPSHOT;
  env.srv.archive = o.archive ?? [];
  const events: ArchiveEvent[] = [];
  env.engine.onArchive((e) => events.push(e));
  // The first bootstrap (a replace like any other) reports a reset; the tests watch what follows.
  const rows = () => events.filter((x) => x.kind === "rows");
  const changes: ChangeBatch[] = [];
  env.engine.onChange((b) => changes.push(b));
  await env.engine.start();
  const ws = await connectSocket(env);
  if (o.synced !== false) {
    caughtUp(ws, o.at ?? 5n);
    await flush(4);
  }
  return { engine: env.engine, ws, e: env, events, rows, changes };
}

/** Stop the engine and read what it stored. */
async function stored(e: Env) {
  await e.engine.stop();
  const p = await openPersistence(e.factory);
  const loaded = await p.load("w");
  const archive: string[] = [];
  let after: Parameters<typeof p.readArchive>[1];
  for (;;) {
    const r = await p.readArchive("w", after, 100);
    archive.push(...r.rows.map((x) => `${x.kind}:${x.row.id}@${x.rev}`));
    if (!r.next) break;
    after = r.next;
  }
  const entities = loaded.entities.map((x) => `${x.kind}:${x.row.id}`).sort();
  await p.close();
  return { archive, entities, meta: loaded.meta };
}

const archiveCalls = (e: Env) => e.srv.requests.filter((r) => r === "GET /sync/archive").length;

/** Gate an archive answer until `release()`. */
function gate() {
  let release!: () => void;
  const g = new Promise<void>((r) => (release = r));
  return { g, release };
}

describe("the archive pull", () => {
  it("sends no request before the first catch-up, then pulls from the start", async () => {
    const { ws, e } = await boot({ synced: false });
    await flush(4);
    expect(archiveCalls(e)).toBe(0);
    caughtUp(ws, 5n);
    await until(() => archiveCalls(e) === 1, "archive request");
    expect(e.srv.archiveCursors).toEqual([""]);
  });

  it("applies pages in order, writing archive:<ws> per page, and completes", async () => {
    const one = gate();
    const { engine, e, rows } = await boot({
      archive: [
        { page: page([task("a1", { title: "old a" })], [taskTag("a1", "g1")], 5n, "c1") },
        { page: page([task("a2")], [], 6n, ""), gate: one.g },
      ],
    });
    await until(() => e.srv.archiveCursors.length === 2, "second page requested");
    expect(e.srv.archiveCursors).toEqual(["", "c1"]);
    expect(engine.archiveComplete).toBe(false);
    expect(rows()).toEqual([{ kind: "rows", tasks: [expect.objectContaining({ id: "a1" })], links: [expect.objectContaining({ id: "a1:g1" })] }]);
    // nothing of the archive enters the store
    expect(engine.tasks.has("a1")).toBe(false);
    expect(engine.taskTags.has("a1:g1")).toBe(false);
    const got = await engine.archived(undefined, 10);
    expect(ids(got.tasks)).toEqual(["a1"]);
    expect(ids(got.links)).toEqual(["a1:g1"]);
    expect(got.next).toBeUndefined();

    one.release();
    await until(() => engine.archiveComplete, "complete");
    expect(rows().at(-1)).toEqual({ kind: "rows", tasks: [expect.objectContaining({ id: "a2" })], links: [] });
    await flush(4);
    expect(archiveCalls(e)).toBe(2);
    const s = await stored(e);
    expect(s.archive).toEqual(["task:a1@5", "task:a2@6", "task_tag:a1:g1@5"]);
    expect(s.meta.get("archive:w")).toBe("complete");
    expect(s.entities).not.toContain("task:a1");
    env = undefined;
  });

  it("stores the cursor with each page and resumes from it after a restart", async () => {
    const storage = new IDBFactory();
    const hold = gate();
    const first = await boot({
      storage,
      archive: [{ page: page([task("a1")], [], 5n, "c1") }, { page: page([task("a2")], []), gate: hold.g }],
    });
    await until(() => first.e.srv.archiveCursors.length === 2, "second page requested");
    await first.engine.stop(); // the second page never arrives
    const p = await openPersistence(storage);
    expect((await p.load("w")).meta.get("archive:w")).toBe("c1");
    await p.close();

    const second = await boot({ storage, archive: [{ page: page([task("a2")], [], 6n, "") }] });
    await until(() => second.engine.archiveComplete, "complete");
    expect(second.e.srv.archiveCursors).toEqual(["c1"]);
    const s = await stored(second.e);
    expect(s.archive).toEqual(["task:a1@5", "task:a2@6"]);
    env = undefined;
  });

  it("a stored \"complete\" sets archiveComplete at start and pulls nothing", async () => {
    const storage = new IDBFactory();
    const first = await boot({ storage, archive: [{ page: page([task("a1")], []) }] });
    await until(() => first.engine.archiveComplete, "complete");
    await first.engine.stop();

    env = makeEnv({ storage });
    await env.engine.start();
    expect(env.engine.archiveComplete).toBe(true);
    const ws = await connectSocket(env);
    caughtUp(ws, 5n);
    await flush(6);
    expect(archiveCalls(env)).toBe(0);
  });

  it("skips a page task the store holds and keeps the store's copy", async () => {
    const { engine, e, rows } = await boot({
      archive: [{ page: page([task("live", { title: "page copy" }), task("a1")], [], 4n) }],
    });
    await until(() => engine.archiveComplete, "complete");
    expect(engine.tasks.get("live")?.title).toBe("live");
    expect(rows()).toEqual([{ kind: "rows", tasks: [expect.objectContaining({ id: "a1" })], links: [] }]);
    const s = await stored(e);
    expect(s.archive).toEqual(["task:a1@4"]);
    expect(s.entities).toContain("task:live");
    env = undefined;
  });

  it("puts a page link of a held task into the store and entities, reported in a change batch", async () => {
    const { engine, e, rows, changes } = await boot({
      archive: [{ page: page([task("a1")], [taskTag("live", "g2"), taskTag("live", "g1"), taskTag("a1", "g2")], 6n) }],
    });
    await until(() => engine.archiveComplete, "complete");
    expect(ids(engine.tagsOf("live"))).toEqual(["live:g1", "live:g2"]);
    expect(changes.at(-1)).toEqual(batch({ task_tag: ["live:g2"] }));
    expect(rows()).toEqual([
      { kind: "rows", tasks: [expect.objectContaining({ id: "a1" })], links: [expect.objectContaining({ id: "a1:g2" })] },
    ]);
    const s = await stored(e);
    expect(s.archive).toEqual(["task:a1@6", "task_tag:a1:g2@6"]);
    expect(s.entities).toContain("task_tag:live:g2");
    env = undefined;
  });

  it("drops a page answered after a bootstrap replace, reports the reset and starts over", async () => {
    const hold = gate();
    const { engine, ws, e, events, rows } = await boot({
      archive: [{ page: page([task("stale")], [], 5n, "c1"), gate: hold.g }],
    });
    events.length = 0;
    await until(() => archiveCalls(e) === 1, "archive request");
    e.srv.snapshot = { ...SNAPSHOT, syncId: 9n };
    e.srv.archive = [{ page: page([task("fresh")], [], 9n) }];
    ws.receive({ msg: { case: "resetRequired", value: { workspaceId: "w" } } });
    await until(() => events.some((x) => x.kind === "reset"), "reset event");
    hold.release();
    const ws2 = await connectSocket(e, 1);
    await flush(4);
    expect(archiveCalls(e)).toBe(1); // not before the next catch-up
    caughtUp(ws2, 9n);
    await until(() => engine.archiveComplete, "complete");
    expect(e.srv.archiveCursors).toEqual(["", ""]);
    expect(rows().flatMap((x) => (x.kind === "rows" ? ids(x.tasks) : []))).toEqual(["fresh"]);
    const s = await stored(e);
    expect(s.archive).toEqual(["task:fresh@9"]);
    env = undefined;
  });

  it("a 429 waits Retry-After before the next request", async () => {
    const { engine, e } = await boot({
      archive: [{ status: 429, headers: { "Retry-After": "7" } }, { page: page([task("a1")], []) }],
    });
    await until(() => archiveCalls(e) === 1, "first request");
    await flush(4);
    await vi.advanceTimersByTimeAsync(6_900);
    expect(archiveCalls(e)).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    await until(() => engine.archiveComplete, "complete");
    expect(e.srv.archiveCursors).toEqual(["", ""]);
  });

  it("a 429 with Retry-After 0 still waits 1 s", async () => {
    const { engine, e } = await boot({
      archive: [{ status: 429, headers: { "Retry-After": "0" } }, { page: page([task("a1")], []) }],
    });
    await until(() => archiveCalls(e) === 1, "first request");
    await flush(4);
    await vi.advanceTimersByTimeAsync(900);
    expect(archiveCalls(e)).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    await until(() => engine.archiveComplete, "complete");
  });

  it("a 429 without a usable Retry-After waits 60 s", async () => {
    const { engine, e } = await boot({ archive: [{ status: 429 }, { page: page([task("a1")], []) }] });
    await until(() => archiveCalls(e) === 1, "first request");
    await vi.advanceTimersByTimeAsync(59_000);
    expect(archiveCalls(e)).toBe(1);
    await vi.advanceTimersByTimeAsync(1_100);
    await until(() => engine.archiveComplete, "complete");
  });

  it("a failed page waits 30 s even when a link opens sooner, then retries on the open link", async () => {
    const { engine, ws, e } = await boot({ archive: [{ status: 500 }, { page: page([task("a1")], []) }] });
    await until(() => archiveCalls(e) === 1, "first request");
    await flush(4);
    ws.drop();
    await connectSocket(e, 1, 1_000); // a new link opens 1 s later (the HTTP fallback: every 5 s)
    await flush(4);
    expect(archiveCalls(e)).toBe(1);
    await vi.advanceTimersByTimeAsync(28_500);
    expect(archiveCalls(e)).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await until(() => engine.archiveComplete, "complete");
    expect(archiveCalls(e)).toBe(2);
  });

  it("a failed page is not retried after 30 s while no link is open, but at the next open", async () => {
    const { engine, ws, e } = await boot({ archive: [{ status: 500 }, { page: page([task("a1")], []) }] });
    await until(() => archiveCalls(e) === 1, "first request");
    const nav = { onLine: false }; // offline: the transport opens no link (not even the HTTP fallback)
    vi.stubGlobal("navigator", nav);
    ws.drop();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(archiveCalls(e)).toBe(1);
    nav.onLine = true;
    const n = e.sockets.length;
    while (e.sockets.length === n) await vi.advanceTimersByTimeAsync(500);
    await connectSocket(e, n);
    await until(() => engine.archiveComplete, "complete");
    expect(archiveCalls(e)).toBe(2);
  });

  it("a pass that started before another tab's bootstrap replace stores nothing after it", async () => {
    const storage = new IDBFactory();
    const hold = gate();
    const first = await boot({ storage, archive: [{ page: page([task("a1")], [], 5n, ""), gate: hold.g }] });
    await until(() => first.e.srv.archiveCursors.length === 1, "page requested");
    const other = await openPersistence(storage); // another tab bootstraps meanwhile
    await other.replaceWorkspace("w", [], 9n, "other-tab");
    await other.close();
    hold.release();
    await until(() => first.engine.archiveComplete, "this tab's pass finished in memory");
    const s = await stored(first.e);
    expect(s.archive).toEqual([]);
    expect(s.meta.has("archive:w")).toBe(false);
    expect(s.meta.get("archiveGen:w")).toBe("other-tab");
    env = undefined;
  });

  it("a restart resumes with the stored generation and still stores its pages", async () => {
    const storage = new IDBFactory();
    const first = await boot({ storage, archive: [{ page: page([task("a1")], [], 5n, "c1") }, { page: page([task("a2")], [], 6n, "c2"), gate: gate().g }] });
    await until(() => first.e.srv.archiveCursors.length === 2, "second page requested");
    await first.engine.stop();
    const p = await openPersistence(storage);
    const gen = (await p.load("w")).meta.get("archiveGen:w");
    expect(typeof gen).toBe("string");
    expect(gen).not.toBe("");
    await p.close();

    const second = await boot({ storage, archive: [{ page: page([task("a2")], [], 6n, "") }] });
    await until(() => second.engine.archiveComplete, "complete");
    expect(second.e.srv.archiveCursors).toEqual(["c1"]);
    const s = await stored(second.e);
    expect(s.meta.get("archive:w")).toBe("complete");
    expect(s.meta.get("archiveGen:w")).toBe(gen);
    expect(s.archive).toEqual(["task:a1@5", "task:a2@6"]);
    env = undefined;
  });

  it("a 400 on a saved cursor drops it, from its meta too, and restarts the pass at once", async () => {
    const storage = new IDBFactory();
    const hold = gate();
    const first = await boot({
      storage,
      archive: [{ page: page([task("a1")], [], 5n, "c1") }, { page: page([task("a2")], []), gate: hold.g }],
    });
    await until(() => first.e.srv.archiveCursors.length === 2, "second page requested");
    await first.engine.stop();

    // The server no longer accepts "c1": the pass restarts from the start, with no 30 s wait.
    const second = await boot({
      storage,
      archive: [{ status: 400 }, { page: page([task("a1"), task("a2")], [], 6n, "") }],
    });
    await until(() => second.engine.archiveComplete, "complete");
    expect(second.e.srv.archiveCursors).toEqual(["c1", ""]);
    const s = await stored(second.e);
    expect(s.meta.get("archive:w")).toBe("complete");
    expect(s.archive).toEqual(["task:a1@6", "task:a2@6"]);
    env = undefined;
  });

  it("a 400 on the saved cursor clears its meta even when the restarted pass then fails", async () => {
    const storage = new IDBFactory();
    const hold = gate();
    const first = await boot({
      storage,
      archive: [{ page: page([task("a1")], [], 5n, "c1") }, { page: page([task("a2")], []), gate: hold.g }],
    });
    await until(() => first.e.srv.archiveCursors.length === 2, "second page requested");
    await first.engine.stop();

    const second = await boot({ storage, archive: [{ status: 400 }, { status: 500 }] });
    await until(() => archiveCalls(second.e) === 2, "restarted request");
    const s = await stored(second.e);
    expect(s.meta.get("archive:w")).toBe("");
    env = undefined;
  });

  it("a second 400 in one pass takes the 30 s floor: a server that rejects the cursors it issues cannot loop hot", async () => {
    const { engine, e } = await boot({
      archive: [
        { page: page([task("a1")], [], 5n, "c1") },
        { status: 400 }, // c1 refused: the pass restarts once
        { page: page([task("a1")], [], 5n, "c1") },
        { status: 400 }, // refused again: the floor
        { page: page([task("a2")], [], 6n, "") },
      ],
    });
    await until(() => archiveCalls(e) === 4, "four requests");
    await flush(6);
    expect(e.srv.archiveCursors).toEqual(["", "c1", "", "c1"]);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(archiveCalls(e)).toBe(4);
    await vi.advanceTimersByTimeAsync(1_100);
    await until(() => engine.archiveComplete, "complete");
    expect(archiveCalls(e)).toBe(5);
  });

  it("a 400 on an empty cursor is an ordinary failure: the 30 s floor, no hot loop", async () => {
    const { engine, e } = await boot({ archive: [{ status: 400 }, { status: 400 }, { page: page([task("a1")], []) }] });
    await until(() => archiveCalls(e) === 1, "first request");
    await flush(6);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(archiveCalls(e)).toBe(1);
    await vi.advanceTimersByTimeAsync(1_100);
    await until(() => archiveCalls(e) === 2, "retry after the floor");
    await vi.advanceTimersByTimeAsync(31_000);
    await until(() => engine.archiveComplete, "complete");
    expect(e.srv.archiveCursors).toEqual(["", "", ""]);
  });

  it("a failed page retries after 30 s while the link stays up", async () => {
    const { engine, e } = await boot({ archive: [{ status: 503 }, { page: page([task("a1")], []) }] });
    await until(() => archiveCalls(e) === 1, "first request");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(archiveCalls(e)).toBe(1);
    await vi.advanceTimersByTimeAsync(1_100);
    await until(() => engine.archiveComplete, "complete");
  });

  it("a 401 halts the engine through the transport", async () => {
    const onAuthError = vi.fn();
    env = makeEnv({ onAuthError });
    env.srv.snapshot = SNAPSHOT;
    env.srv.archive = [{ status: 401 }];
    await env.engine.start();
    const ws = await connectSocket(env);
    caughtUp(ws, 5n);
    await until(() => onAuthError.mock.calls.length === 1, "auth error");
    expect(env.engine.status).toBe("offline");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(archiveCalls(env)).toBe(1);
  });

  it("stop() ends a running pull", async () => {
    const hold = gate();
    const { engine, e } = await boot({ archive: [{ page: page([task("a1")], [], 5n, "c1"), gate: hold.g }] });
    await until(() => archiveCalls(e) === 1, "archive request");
    await engine.stop();
    hold.release();
    await flush(4);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(archiveCalls(e)).toBe(1);
    const p = await openPersistence(e.factory);
    expect((await p.load("w")).meta.get("archive:w")).toBeUndefined();
    await p.close();
    env = undefined;
  });

  it("stop() during a 429 wait sends nothing more", async () => {
    const { engine, e } = await boot({ archive: [{ status: 429, headers: { "Retry-After": "5" } }] });
    await until(() => archiveCalls(e) === 1, "archive request");
    await engine.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(archiveCalls(e)).toBe(1);
    env = undefined;
  });
});

// An old done task `x` with a subtask `c` (and its subtask `cc`), links `x:g1` and `c:g2`, under an
// old done parent `p` (link `p:g1`); and an unrelated archived task `o`.
const OLD = page(
  [
    task("p", { title: "parent" }),
    task("x", { title: "old x", parentTaskId: "p" }),
    task("c", { title: "child", parentTaskId: "x" }),
    task("cc", { title: "grandchild", parentTaskId: "c" }),
    task("sib", { title: "sibling", parentTaskId: "p" }),
    task("o", { title: "other" }),
  ],
  [taskTag("x", "g1"), taskTag("c", "g2"), taskTag("p", "g1"), taskTag("o", "g2")],
  5n,
);

describe("admission", () => {
  it("brings a task, its archived ancestors, subtree and links into the store, in memory only, in one batch", async () => {
    const storage = new IDBFactory();
    const { engine, e, changes } = await boot({ storage, archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    changes.length = 0;
    await engine.admit(["x"]);
    expect(engine.tasks.get("x")?.title).toBe("old x");
    expect(ids(engine.childrenOf("x"))).toEqual(["c"]);
    expect(ids(engine.childrenOf("c"))).toEqual(["cc"]);
    expect(engine.tasks.has("p")).toBe(true);
    expect(engine.tasks.has("sib")).toBe(false);
    expect(engine.tasks.has("o")).toBe(false);
    expect(ids(engine.tagsOf("x"))).toEqual(["x:g1"]);
    expect(ids(engine.tagsOf("c"))).toEqual(["c:g2"]);
    expect(ids(engine.tagsOf("p"))).toEqual(["p:g1"]);
    expect(changes).toHaveLength(1);
    expect([...changes[0]!.task].sort()).toEqual(["c", "cc", "p", "x"]);
    expect([...changes[0]!.task_tag].sort()).toEqual(["c:g2", "p:g1", "x:g1"]);

    const s = await stored(e);
    expect(s.entities).toEqual(["list:l1", "tag:g1", "tag:g2", "task:live", "task_tag:live:g1"]);
    expect(s.archive).toHaveLength(10); // still all archived

    env = makeEnv({ storage });
    await env.engine.start();
    expect(env.engine.tasks.has("x")).toBe(false);
    expect(env.engine.taskTags.has("x:g1")).toBe(false);
  });

  it("does nothing (and reads nothing) for tasks the store holds", async () => {
    const { engine, changes } = await boot();
    changes.length = 0;
    reads.length = 0;
    await engine.admit(["live"]);
    await engine.admit([]);
    expect(reads).toEqual([]);
    expect(changes).toEqual([]);
  });

  it("is dropped when a bootstrap replace happens while it reads", async () => {
    const { engine, ws, e, events } = await boot({ archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    events.length = 0;
    const admitting = engine.admit(["x"]);
    e.srv.snapshot = { ...SNAPSHOT, syncId: 9n };
    ws.receive({ msg: { case: "resetRequired", value: { workspaceId: "w" } } });
    await admitting;
    await until(() => events.some((x) => x.kind === "reset"), "reset");
    expect(engine.tasks.has("x")).toBe(false);
  });

  it("a bootstrap replace drops the admitted rows", async () => {
    const { engine, ws, e } = await boot({ archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    await engine.admit(["x"]);
    expect(engine.tasks.has("x")).toBe(true);
    e.srv.snapshot = { ...SNAPSHOT, syncId: 9n };
    ws.receive({ msg: { case: "resetRequired", value: { workspaceId: "w" } } });
    await until(() => !engine.tasks.has("x"), "admitted rows dropped");
    expect(engine.archiveComplete).toBe(false);
    expect(engine.taskTags.has("x:g1")).toBe(false);
  });
});

describe("promotion", () => {
  async function promoted(e: Env) {
    const engine = e.engine;
    await until(() => engine.tasks.has("cc") && engine.taskTags.has("p:g1"), "promotion");
    expect(engine.tasks.get("x")?.title).toBe("reopened");
    expect(ids(engine.childrenOf("x"))).toEqual(["c"]);
    expect(ids(engine.childrenOf("c"))).toEqual(["cc"]);
    expect(engine.tasks.has("p")).toBe(true);
    expect(engine.tasks.has("sib")).toBe(false);
    expect(ids(engine.tagsOf("x"))).toEqual(["x:g1"]);
    expect(ids(engine.tagsOf("c"))).toEqual(["c:g2"]);
  }
  const PROMOTED = ["task:c", "task:cc", "task:p", "task:x", "task_tag:c:g2", "task_tag:p:g1", "task_tag:x:g1"];

  it("a delta UPDATE of an archived task promotes it with its ancestors, subtree and links, across a restart", async () => {
    const storage = new IDBFactory();
    const { engine, ws, e } = await boot({ storage, archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "x", { title: "reopened", parentTaskId: "p" })]));
    await promoted(e);
    const s = await stored(e);
    for (const k of PROMOTED) expect(s.entities).toContain(k);
    expect(s.archive).toEqual(["task:o@5", "task:sib@5", "task_tag:o:g2@5"]);

    env = makeEnv({ storage });
    await env.engine.start();
    expect(env.engine.tasks.get("x")?.title).toBe("reopened");
    expect(ids(env.engine.childrenOf("x"))).toEqual(["c"]);
    expect(ids(env.engine.tagsOf("x"))).toEqual(["x:g1"]);
    expect(env.engine.tasks.has("p")).toBe(true);
  });

  it("a reload while the promotion reads promotes again at the next start, then never again", async () => {
    const storage = new IDBFactory();
    const { engine, ws, e } = await boot({ storage, archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    await engine.admit(["x"]); // a search shows it; the delta is its reopen
    // The page goes away (a reload) after the delta's writes landed and while the promotion reads the archive.
    const { g } = gate();
    let reading = false;
    hooks.afterRead = () => {
      reading = true;
      return g;
    };
    ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "x", { title: "reopened", parentTaskId: "p" })]));
    await until(() => reading, "promotion reading");
    hooks.afterRead = undefined; // the dead page's read stays unanswered
    const s = await stored(e);
    expect(s.entities).toContain("task:x");
    expect(s.entities).not.toContain("task_tag:x:g1");

    env = makeEnv({ storage });
    await env.engine.start();
    await promoted(env);
    const after = await stored(env);
    for (const k of PROMOTED) expect(after.entities).toContain(k);
    expect(after.archive).toEqual(["task:o@5", "task:sib@5", "task_tag:o:g2@5"]);

    // Done: the next start reads nothing from the archive.
    reads.length = 0;
    env = makeEnv({ storage });
    await env.engine.start();
    await flush(6);
    expect(reads).toEqual([]);
    expect(ids(env.engine.tagsOf("x"))).toEqual(["x:g1"]);
  });

  it("a bootstrap replace or a purge of its task, then a reload while it reads: the next start resumes no promotion", async () => {
    for (const end of ["replace", "purge"] as const) {
      const storage = new IDBFactory();
      const { engine, ws, e, events } = await boot({ storage, archive: [{ page: OLD }] });
      await until(() => engine.archiveComplete, "complete");
      const { g } = gate(); // never answered: the page goes away while the promotion reads
      let reading = false;
      hooks.afterRead = () => {
        reading = true;
        return g;
      };
      ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "x", { title: "reopened", parentTaskId: "p" })]));
      await until(() => reading, "promotion reading");
      hooks.afterRead = undefined;
      if (end === "replace") {
        e.srv.snapshot = { ...SNAPSHOT, syncId: 9n };
        ws.receive({ msg: { case: "resetRequired", value: { workspaceId: "w" } } });
        await until(() => events.some((x) => x.kind === "reset" && engine.tasks.has("live") && !engine.tasks.has("x")), "reset");
      } else {
        ws.receive(deltaMsg(6n, 7n, [purgeChange(7n, EntityKind.TASK, "x")]));
        await until(() => !engine.tasks.has("x"), "purged");
      }
      const s = await stored(e);
      expect(s.meta.get("promote:w"), end).toBe("");

      reads.length = 0;
      env = makeEnv({ storage });
      await env.engine.start();
      await flush(6);
      expect(reads, end).toEqual([]);
      await env.engine.stop();
      env = undefined;
    }
  });

  it("a delta on an admitted task promotes it", async () => {
    const storage = new IDBFactory();
    const { engine, ws, e } = await boot({ storage, archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    await engine.admit(["x"]);
    ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "x", { title: "reopened", parentTaskId: "p" })]));
    await promoted(e); // in memory since the admission: wait for the writes
    await until(() => queued.includes("task:cc"), "promotion written");
    const s = await stored(e);
    for (const k of PROMOTED) expect(s.entities).toContain(k);
    expect(s.archive).toEqual(["task:o@5", "task:sib@5", "task_tag:o:g2@5"]);

    env = makeEnv({ storage });
    await env.engine.start();
    expect(ids(env.engine.childrenOf("c"))).toEqual(["cc"]);
    expect(ids(env.engine.tagsOf("c"))).toEqual(["c:g2"]);
  });

  it("a delta link change of an admitted task promotes the task", async () => {
    const storage = new IDBFactory();
    const { engine, ws, e } = await boot({ storage, archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    await engine.admit(["x"]);
    ws.receive(deltaMsg(5n, 6n, [linkChange(6n, "x", "g2")]));
    await until(() => engine.taskTags.has("x:g2"), "link");
    await until(() => queued.includes("task:cc"), "promotion written");
    const s = await stored(e);
    expect(s.entities).toEqual(expect.arrayContaining(["task:x", "task:c", "task:cc", "task:p", "task_tag:x:g1", "task_tag:x:g2"]));
    expect(s.archive).toEqual(["task:o@5", "task:sib@5", "task_tag:o:g2@5"]);
  });

  it("a delta that purges an archived task, or an admitted task with its links, promotes nothing", async () => {
    const { engine, ws } = await boot({ archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    await engine.admit(["o"]);
    reads.length = 0;
    ws.receive(
      deltaMsg(5n, 8n, [
        purgeChange(6n, EntityKind.TASK, "x"),
        purgeChange(7n, EntityKind.TASK_TAG, "o:g2"),
        purgeChange(8n, EntityKind.TASK, "o"),
      ]),
    );
    await until(() => !engine.tasks.has("o"), "purged");
    await flush(6);
    expect(reads).toEqual([]);
  });

  it("a delta link CREATE on an archived task the store does not hold promotes the task", async () => {
    const storage = new IDBFactory();
    const { engine, ws, e } = await boot({ storage, archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    ws.receive(deltaMsg(5n, 6n, [linkChange(6n, "o", "g1")]));
    await until(() => engine.tasks.has("o"), "promotion");
    expect(ids(engine.tagsOf("o"))).toEqual(["o:g1", "o:g2"]);
    const s = await stored(e);
    expect(s.entities).toEqual(expect.arrayContaining(["task:o", "task_tag:o:g1", "task_tag:o:g2"]));
    expect(s.archive).not.toContain("task:o@5");
  });

  it("a CREATE delta reads nothing from the archive", async () => {
    const { engine, ws } = await boot();
    reads.length = 0;
    ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "new", { title: "new" }, Op.CREATE)]));
    await until(() => engine.tasks.has("new"), "created");
    await flush(4);
    expect(reads).toEqual([]);
  });

  it("an UPDATE of a held task reads nothing from the archive", async () => {
    const { engine, ws } = await boot();
    reads.length = 0;
    ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "live", { title: "edited" })]));
    await until(() => engine.tasks.get("live")?.title === "edited", "edited");
    await flush(4);
    expect(reads).toEqual([]);
  });

  it("a delta that purges a gathered row while the promotion reads wins over the archive copy", async () => {
    const { engine, ws } = await boot({ archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    // The promotion's subtree read has answered (with x:g1 and c) when this delta arrives.
    hooks.afterRead = (name) => {
      if (name !== "archiveByOwner") return;
      hooks.afterRead = undefined;
      ws.receive(
        deltaMsg(6n, 8n, [
          taskChange(7n, "c", { title: "child edited", parentTaskId: "x" }),
          purgeChange(8n, EntityKind.TASK_TAG, "x:g1"),
        ]),
      );
    };
    ws.receive(deltaMsg(5n, 6n, [taskChange(6n, "x", { title: "reopened", parentTaskId: "p" })]));
    await until(() => engine.tasks.has("cc"), "promotion");
    await flush(4);
    expect(hooks.afterRead).toBeUndefined(); // the race happened
    expect(engine.tasks.get("c")?.title).toBe("child edited");
    expect(engine.taskTags.has("x:g1")).toBe(false);
    expect(engine.taskTags.has("c:g2")).toBe(true);
  });

});

describe("archive pages and the store", () => {
  it("a page link of a task held by admission only joins it in memory and stays archived", async () => {
    const hold = gate();
    const { engine, e } = await boot({
      archive: [{ page: { ...OLD, nextCursor: "c1" } }, { page: page([], [taskTag("x", "g2")], 6n), gate: hold.g }],
    });
    await until(() => e.srv.archiveCursors.length === 2, "second page requested");
    await engine.admit(["x"]);
    hold.release();
    await until(() => engine.archiveComplete, "complete");
    expect(ids(engine.tagsOf("x"))).toEqual(["x:g1", "x:g2"]);
    const s = await stored(e);
    expect(s.entities).not.toContain("task_tag:x:g2");
    expect(s.archive).toContain("task_tag:x:g2@6");
    env = undefined;
  });

  it("a page's events come after its change batch, so a subscriber's own mutate reports alone", async () => {
    const { engine, e } = await boot({
      archive: [{ page: page([task("a1")], [taskTag("live", "g2")], 6n), gate: Promise.resolve() }],
      synced: false,
    });
    const batches: ChangeBatch[] = [];
    engine.onChange((b) => batches.push(b));
    engine.onArchive((x) => {
      if (x.kind === "rows") engine.mutate([mut(uuidv7(), Op.UPDATE, "live", { task: { title: "seen" }, paths: ["title"] })]);
    });
    caughtUp(e.sockets[0]!, 5n);
    await until(() => engine.archiveComplete, "complete");
    expect(batches).toEqual([batch({ task_tag: ["live:g2"] }), batch({ task: ["live"] })]);
  });

  it("a page answered after a delta purged one of its links keeps the purge", async () => {
    const hold = gate();
    const { engine, ws } = await boot({ archive: [{ page: page([], [taskTag("live", "g2")], 5n), gate: hold.g }] });
    await until(() => env!.srv.archiveCursors.length === 1, "archive request");
    // live:g2 was created and purged elsewhere after the page was read
    ws.receive(deltaMsg(5n, 6n, [purgeChange(6n, EntityKind.TASK_TAG, "live:g2")]));
    await flush(2);
    hold.release();
    await until(() => engine.archiveComplete, "complete");
    expect(engine.taskTags.has("live:g2")).toBe(false);
  });
});

describe("the change feed", () => {
  it("reports a delta PURGE of a link the store never held as removed", async () => {
    const { ws, changes } = await boot();
    changes.length = 0;
    ws.receive(deltaMsg(5n, 6n, [purgeChange(6n, EntityKind.TASK_TAG, "arch:g1")]));
    await flush(2);
    expect(changes).toEqual([batch({ task_tag: ["arch:g1"] })]);
  });
});

describe("local edits of an admitted task", () => {
  it("stay in the overlay like any other", async () => {
    const { engine } = await boot({ archive: [{ page: OLD }] });
    await until(() => engine.archiveComplete, "complete");
    await engine.admit(["o"]);
    engine.mutate([mut(uuidv7(), Op.UPDATE, "o", { task: { title: "renamed" }, paths: ["title"] })]);
    expect(engine.tasks.get("o")?.title).toBe("renamed");
  });
});
