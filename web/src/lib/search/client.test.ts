import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { describe, expect, it, vi } from "vitest";
import { fakeEngine, type FakeEngine } from "../../../test/commands-fixtures";
import { TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { tag, task, taskTag } from "../../../test/sync-fixtures";
import { createSearch, type SearchResult, type WorkerLike } from "./client";
import { createIndexCore } from "./index-core";
import type { ToWorker } from "./protocol";
import { serve } from "./serve";

// The core runs in-process behind a fake worker; `idle` and `frame` are queues the test drains.
function rig(engine: FakeEngine) {
  const sent: ToWorker[] = [];
  let terminated = 0;
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(m) {
      sent.push(m as ToWorker);
      handle(m as ToWorker);
    },
    terminate: () => void terminated++,
  };
  const handle = serve(createIndexCore(), (r) => worker.onmessage?.({ data: r }));
  const idles: (() => void)[] = [];
  const frames: (() => void)[] = [];
  const search = createSearch(engine, { spawn: () => worker, idle: (cb) => void idles.push(cb), frame: (cb) => void frames.push(cb) });
  const runAll = (q: (() => void)[]) => {
    const now = q.splice(0);
    for (const cb of now) cb();
  };
  return {
    search,
    sent,
    worker,
    terminated: () => terminated,
    idleTick: () => runAll(idles),
    idlePending: () => idles.length,
    frameTick: () => runAll(frames),
    framePending: () => frames.length,
    ids: async (q: string) => flat(await search.query({ text: q }, { open: 20, done: 20 })).sort(),
  };
}

const gone = { deletedAt: timestampFromMs(1000) };
const EMPTY: SearchResult = { open: [], done: [], openTotal: 0, doneTotal: 0 };
/** The ids of an answer, open then done. */
const flat = (r: SearchResult) => [...r.open, ...r.done].map((h) => h.id);
const one = (text: string) => ({ text }) as const;
const upserts = (r: ReturnType<typeof rig>) => r.sent.flatMap((m) => (m.type === "upsert" ? [m.docs.length] : []));
const loaded = (r: ReturnType<typeof rig>) => {
  while (r.idlePending()) r.idleTick();
};

describe("search client: first load", () => {
  it("loads live tasks in chunks of 500, one per idle callback, and skips trashed ones", () => {
    const tasks = Array.from({ length: 1200 }, (_, i) => task(`t${i}`, { title: `task ${i}` }));
    tasks.push(task("trashed", { title: "trashed", ...gone }));
    const r = rig(fakeEngine({ tasks }));
    expect(r.sent).toEqual([]);
    r.idleTick();
    expect(upserts(r)).toEqual([500]);
    r.idleTick();
    r.idleTick();
    expect(upserts(r)).toEqual([500, 500, 200]);
    expect(r.idlePending()).toBe(1); // the archive's turn
    expect(r.sent.flatMap((m) => (m.type === "upsert" ? m.docs.map((d) => d.id) : []))).not.toContain("trashed");
  });

  it("posts the live tags first, then documents with the raw markdown, tag ids, done and completedAt", async () => {
    const e = fakeEngine({
      tasks: [
        task("a", { title: "Plan", descriptionMd: "**bold** [link](http://x.test)" }),
        task("b", { title: "Finished", status: TaskStatus.DONE, completedAt: timestampFromMs(5000) }),
      ],
      tags: [tag("g1", { name: "home" }), tag("g2", { name: "old", ...gone })],
      taskTags: [taskTag("a", "g1"), taskTag("a", "g2")],
    });
    const r = rig(e);
    loaded(r);
    expect(r.sent).toEqual([
      { type: "tags", set: [{ id: "g1", name: "home" }], remove: [] },
      {
        type: "upsert",
        docs: [
          { id: "a", title: "Plan", description: "**bold** [link](http://x.test)", tagIds: ["g1", "g2"], done: false, completedAt: 0, archived: false },
          { id: "b", title: "Finished", description: "", tagIds: [], done: true, completedAt: 5000, archived: false },
        ],
      },
    ]);
    expect(await r.ids("bold")).toEqual(["a"]);
    expect(await r.ids("http")).toEqual([]);
    expect(await r.ids("home")).toEqual(["a"]);
    expect(await r.ids("finished")).toEqual(["b"]);
    expect(await r.ids("old")).toEqual([]); // the trashed tag's name finds nothing
  });

  it("a note's document is an open one (done: false), and a search finds it among the open hits (notes spec §5.2)", async () => {
    const e = fakeEngine({ tasks: [task("n", { title: "Loose idea", status: TaskStatus.NOTE })] });
    const r = rig(e);
    loaded(r);
    expect(r.sent.flatMap((m) => (m.type === "upsert" ? m.docs : []))).toEqual([
      { id: "n", title: "Loose idea", description: "", tagIds: [], done: false, completedAt: 0, archived: false },
    ]);
    const res = await r.search.query({ text: "idea" }, { open: 5, done: 5 });
    expect(res.open.map((h) => h.id)).toEqual(["n"]);
    expect(res.done).toEqual([]);
    expect(res.doneTotal).toBe(0);
  });

  it("a won't-do task's document is a closed one (done: true), found among the completed hits (Won't do 2026-11-22)", async () => {
    const e = fakeEngine({ tasks: [task("w", { title: "Dropped idea", status: TaskStatus.WONT_DO, completedAt: timestampFromMs(4000) })] });
    const r = rig(e);
    loaded(r);
    expect(r.sent.flatMap((m) => (m.type === "upsert" ? m.docs : []))).toEqual([
      { id: "w", title: "Dropped idea", description: "", tagIds: [], done: true, completedAt: 4000, archived: false },
    ]);
    const res = await r.search.query({ text: "dropped" }, { open: 5, done: 5 });
    expect(res.open).toEqual([]);
    expect(res.done.map((h) => h.id)).toEqual(["w"]);
  });

  it("posts no tags message when there are no live tags", () => {
    const r = rig(fakeEngine({ tasks: [task("a")], tags: [tag("g", { ...gone })] }));
    loaded(r);
    expect(r.sent.map((m) => m.type)).toEqual(["upsert"]);
  });

  it("a query before the load answers over every live task: the first 500 at once, the rest a frame each, not at idle", async () => {
    const few = rig(fakeEngine({ tasks: [task("a", { title: "needle" })] }));
    expect(await few.ids("needle")).toEqual(["a"]); // no idle callback has run: a busy start answered "nothing" for good

    const tasks = Array.from({ length: 1200 }, (_, i) => task(`t${i}`, { title: i === 1199 ? "needle" : `hay ${i}` }));
    const r = rig(fakeEngine({ tasks }));
    let found: string[] | undefined;
    const asked = r.ids("needle").then((ids) => (found = ids));
    expect(upserts(r)).toEqual([500]);
    r.idleTick(); // the callback armed before the query: superseded
    expect(upserts(r)).toEqual([500]);
    r.frameTick();
    await Promise.resolve();
    expect(found).toBeUndefined();
    r.frameTick();
    await asked;
    expect(found).toEqual(["t1199"]);
    expect(upserts(r)).toEqual([500, 500, 200]);
    expect([r.idlePending(), r.framePending()]).toEqual([1, 0]); // the archive's turn, once
  });

  it("a task changed while a query waits for the load is found as it is now", async () => {
    const tasks = Array.from({ length: 600 }, (_, i) => task(`t${i}`, { title: `hay ${i}` }));
    const e = fakeEngine({ tasks });
    const r = rig(e);
    const asked = r.ids("needle");
    e.tasks.set("t599", task("t599", { title: "needle" }));
    e.change({ task: ["t599"] });
    while (r.framePending()) r.frameTick();
    expect(await asked).toEqual(["t599"]);
  });

  it("a query waiting for the load is settled empty when the search ends", async () => {
    const tasks = Array.from({ length: 600 }, (_, i) => task(`t${i}`));
    const ended = rig(fakeEngine({ tasks }));
    const asked = ended.search.query(one("task"), { open: 5, done: 5 });
    ended.search.dispose();
    expect(await asked).toEqual(EMPTY);
  });
});

describe("search client: change feed", () => {
  it("coalesces a batch into one upsert and one remove per frame, from the latest state", () => {
    const e = fakeEngine({ tasks: [task("a", { title: "one" }), task("b", { title: "two" })] });
    const r = rig(e);
    loaded(r);
    r.sent.length = 0;
    e.tasks.set("a", task("a", { title: "one!" }));
    e.change({ task: ["a"] });
    e.tasks.set("a", task("a", { title: "one!!" }));
    e.tasks.set("c", task("c", { title: "three" }));
    e.tasks.delete("b");
    e.change({ task: ["a", "b", "c"] });
    expect(r.framePending()).toBe(1);
    expect(r.sent).toEqual([]);
    r.frameTick();
    expect(r.sent).toEqual([
      { type: "upsert", docs: [expect.objectContaining({ id: "a", title: "one!!" }), expect.objectContaining({ id: "c", title: "three" })] },
      { type: "remove", ids: ["b"] },
    ]);
    expect(r.framePending()).toBe(0);
  });

  it("removes a trashed task and brings it back on restore", async () => {
    const e = fakeEngine({ tasks: [task("a", { title: "groceries" })] });
    const r = rig(e);
    loaded(r);
    expect(await r.ids("groceries")).toEqual(["a"]);
    e.tasks.set("a", task("a", { title: "groceries", ...gone }));
    e.change({ task: ["a"] });
    r.frameTick();
    expect(await r.ids("groceries")).toEqual([]);
    e.tasks.set("a", task("a", { title: "groceries" }));
    e.change({ task: ["a"] });
    r.frameTick();
    expect(await r.ids("groceries")).toEqual(["a"]);
  });

  it("query flushes queued changes before asking the worker so a just-removed task is not returned", async () => {
    const e = fakeEngine({ tasks: [done("a", "Old filing")] });
    const r = rig(e);
    loaded(r);
    expect(await r.ids("Old filing")).toEqual(["a"]);
    e.tasks.delete("a");
    e.change({ task: ["a"] });
    // Even before the next animation frame fires, a query sees the removal.
    expect(await r.ids("Old filing")).toEqual([]);
  });

  it("a renamed or trashed tag is one tags message and re-posts no task", async () => {
    const e = fakeEngine({
      tasks: [task("a", { title: "x" }), task("b", { title: "y" }), task("c", { title: "z" })],
      tags: [tag("g", { name: "errands" })],
      taskTags: [taskTag("a", "g"), taskTag("b", "g")],
    });
    const r = rig(e);
    loaded(r);
    expect(await r.ids("errands")).toEqual(["a", "b"]);
    r.sent.length = 0;
    e.tags.set("g", tag("g", { name: "chores" }));
    e.change({ tag: ["g"] });
    expect(r.sent).toEqual([]);
    r.frameTick();
    expect(r.sent).toEqual([{ type: "tags", set: [{ id: "g", name: "chores" }], remove: [] }]);
    expect(await r.ids("errands")).toEqual([]);
    expect(await r.ids("chores")).toEqual(["a", "b"]);
    r.sent.length = 0;
    e.tags.set("g", tag("g", { name: "chores", ...gone }));
    e.change({ tag: ["g"] });
    r.frameTick();
    expect(r.sent).toEqual([{ type: "tags", set: [], remove: ["g"] }]);
    expect(await r.ids("chores")).toEqual([]);
    // restored: the links never left, the name matches again
    e.tags.set("g", tag("g", { name: "chores" }));
    e.change({ tag: ["g"] });
    r.frameTick();
    expect(await r.ids("chores")).toEqual(["a", "b"]);
  });

  it("coalesces tag changes of one frame into one message, a deleted tag counts as removed", () => {
    const e = fakeEngine({ tags: [tag("g1", { name: "one" }), tag("g2", { name: "two" })] });
    const r = rig(e);
    loaded(r);
    r.sent.length = 0;
    e.tags.set("g1", tag("g1", { name: "uno" }));
    e.tags.delete("g2");
    e.change({ tag: ["g1"] });
    e.change({ tag: ["g1", "g2"] });
    r.frameTick();
    expect(r.sent).toEqual([{ type: "tags", set: [{ id: "g1", name: "uno" }], remove: ["g2"] }]);
  });

  it("flushes tags before the documents of the same frame", () => {
    const e = fakeEngine({ tasks: [task("a")] });
    const r = rig(e);
    loaded(r);
    r.sent.length = 0;
    e.tags.set("g", tag("g", { name: "new" }));
    e.taskTags.set("a:g", taskTag("a", "g"));
    e.change({ tag: ["g"], task_tag: ["a:g"] });
    r.frameTick();
    expect(r.sent.map((m) => m.type)).toEqual(["tags", "upsert"]);
    expect(r.sent[1]).toMatchObject({ docs: [{ id: "a", tagIds: ["g"] }] });
  });

  it("re-posts the task of an added and of a removed link", async () => {
    const e = fakeEngine({ tasks: [task("a", { title: "x" })], tags: [tag("g", { name: "urgent" })] });
    const r = rig(e);
    loaded(r);
    const link = taskTag("a", "g");
    e.taskTags.set(link.id, link);
    e.change({ task_tag: [link.id] });
    r.frameTick();
    expect(await r.ids("urgent")).toEqual(["a"]);
    e.taskTags.delete(link.id);
    e.change({ task_tag: [link.id] });
    r.frameTick();
    expect(await r.ids("urgent")).toEqual([]);
  });

  it("re-posts the task of a link that was already there when the search was created", async () => {
    const e = fakeEngine({ tasks: [task("a", { title: "x" })], tags: [tag("g", { name: "urgent" })], taskTags: [taskTag("a", "g")] });
    const r = rig(e);
    loaded(r);
    expect(await r.ids("urgent")).toEqual(["a"]);
    e.taskTags.clear();
    e.change({ task_tag: ["a:g"] });
    r.frameTick();
    expect(await r.ids("urgent")).toEqual([]);
  });

  it("indexes a task that arrives during the first load, and the load does not undo a later change", async () => {
    const tasks = Array.from({ length: 600 }, (_, i) => task(`t${i}`, { title: `hay ${i}` }));
    const e = fakeEngine({ tasks });
    const r = rig(e);
    r.idleTick();
    e.tasks.set("t599", task("t599", { title: "renamed" }));
    e.tasks.set("new", task("new", { title: "fresh" }));
    e.change({ task: ["t599", "new"] });
    r.frameTick();
    r.idleTick();
    expect(await r.ids("renamed")).toEqual(["t599"]);
    expect(await r.ids("hay 599")).toEqual([]);
    expect(await r.ids("fresh")).toEqual(["new"]);
  });
});

describe("search client: large batches", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => task(`t${String(i).padStart(4, "0")}`, { title: `word${i}` }));
  const sizes = (r: ReturnType<typeof rig>) => r.sent.map((m) => (m.type === "upsert" ? m.docs.length : m.type === "remove" ? m.ids.length : 0));

  it("flushes a 1 200-id batch in three frames of at most 500 ids, and indexes all of them", async () => {
    const e = fakeEngine();
    const r = rig(e);
    loaded(r);
    const tasks = many(1200);
    for (const t of tasks) e.tasks.set(t.id, t);
    e.change({ task: tasks.map((t) => t.id) });
    for (const want of [500, 500, 200]) {
      expect(r.framePending()).toBe(1);
      r.sent.length = 0;
      r.frameTick();
      expect(sizes(r)).toEqual([want]);
    }
    expect(r.framePending()).toBe(0);
    // exact title words rank first (fuzzy neighbours follow): the first, middle and last batch
    for (const i of [0, 600, 1199]) expect(flat(await r.search.query(one(`word${i}`), { open: 1, done: 1 }))).toEqual([`t${String(i).padStart(4, "0")}`]);
  });

  it("a query mid-batch flushes one chunk and keeps one frame chain: never more than 500 ids a frame", async () => {
    const e = fakeEngine();
    const r = rig(e);
    loaded(r);
    const tasks = many(2000);
    for (const t of tasks) e.tasks.set(t.id, t);
    e.change({ task: tasks.map((t) => t.id) });
    r.sent.length = 0;
    await r.search.query(one("word1"), { open: 1, done: 1 });
    await r.search.query(one("word2"), { open: 1, done: 1 });
    expect(sizes(r).filter((n) => n > 0)).toEqual([500, 500]);
    r.sent.length = 0;
    r.frameTick();
    expect(sizes(r)).toEqual([500]);
    r.sent.length = 0;
    r.frameTick();
    expect(sizes(r)).toEqual([500]);
    expect(r.framePending()).toBe(0);
  });

  it("counts upserts and removes together toward the 500", () => {
    const e = fakeEngine();
    const r = rig(e);
    loaded(r);
    const ids = many(600).map((t) => t.id); // none exist: 600 removes
    e.change({ task: ids });
    r.frameTick();
    expect(sizes(r)).toEqual([500]);
    r.frameTick();
    expect(sizes(r)).toEqual([500, 100]);
  });

  it("posts a bootstrap that lands before the first idle callback once", async () => {
    const e = fakeEngine();
    const r = rig(e);
    const tasks = many(1200);
    for (const t of tasks) e.tasks.set(t.id, t);
    e.change({ task: tasks.map((t) => t.id) });
    r.frameTick(); // 500 of them flushed, 700 still pending
    loaded(r); // the snapshot load: skips the flushed and the pending ones
    while (r.framePending()) r.frameTick();
    const posted = r.sent.flatMap((m) => (m.type === "upsert" ? m.docs.map((d) => d.id) : []));
    expect(posted).toHaveLength(1200);
    expect(new Set(posted).size).toBe(1200);
    expect(flat(await r.search.query(one("word1199"), { open: 1, done: 1 }))).toEqual(["t1199"]);
  });

  it("loads a task the flush did not touch even while others are flushed", async () => {
    const e = fakeEngine({ tasks: [task("old", { title: "ancient" })] });
    const r = rig(e);
    e.tasks.set("new", task("new", { title: "fresh" }));
    e.change({ task: ["new"] });
    r.frameTick();
    loaded(r);
    expect(await r.ids("ancient")).toEqual(["old"]);
    expect(await r.ids("fresh")).toEqual(["new"]);
  });
});

describe("search client: worker failure", () => {
  const warn = () => vi.spyOn(console, "warn").mockImplementation(() => {});

  it("settles every pending query with [] on a worker error and answers later ones at once", async () => {
    const spy = warn();
    const e = fakeEngine({ tasks: [task("a", { title: "alpha" })] });
    const r = rig(e);
    loaded(r);
    r.worker.postMessage = () => {}; // the worker never answers
    const p1 = r.search.query(one("alp"), { open: 5, done: 5 });
    const p2 = r.search.query(one("alph"), { open: 5, done: 5 });
    r.worker.onerror?.({ message: "failed to load" });
    expect(await p1).toEqual(EMPTY);
    expect(await p2).toEqual(EMPTY);
    expect(await r.search.query(one("alpha"), { open: 5, done: 5 })).toEqual(EMPTY);
    r.worker.onerror?.({});
    expect(spy).toHaveBeenCalledTimes(1);
    // a broken index is no longer fed
    e.tasks.set("b", task("b", { title: "beta" }));
    e.change({ task: ["b"] });
    r.frameTick();
    expect(r.sent.filter((m) => m.type === "query")).toHaveLength(0);
    spy.mockRestore();
  });

  it("treats a message that cannot be deserialized as a failure", async () => {
    const spy = warn();
    const r = rig(fakeEngine({ tasks: [task("a", { title: "alpha" })] }));
    loaded(r);
    r.worker.postMessage = () => {};
    const p = r.search.query(one("alp"), { open: 5, done: 5 });
    r.worker.onmessageerror?.({});
    expect(await p).toEqual(EMPTY);
    expect(await r.search.query(one("alp"), { open: 5, done: 5 })).toEqual(EMPTY);
    spy.mockRestore();
  });

  it("does not warn for an error after dispose", () => {
    const spy = warn();
    const r = rig(fakeEngine());
    r.search.dispose();
    r.worker.onerror?.({});
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("search client: query and dispose", () => {
  it("resolves blank text without tags empty, without asking the worker", async () => {
    const r = rig(fakeEngine());
    expect(await r.search.query(one("   "), { open: 5, done: 5 })).toEqual(EMPTY);
    expect(await r.search.query({ text: "", tags: [] }, { open: 5, done: 5 })).toEqual(EMPTY);
    expect(r.sent).toEqual([]);
  });

  it("answers open and done hits apart with totals, each cut at its limit", async () => {
    const tasks = [
      task("o1", { title: "common one" }),
      task("o2", { title: "common two" }),
      task("d1", { title: "common three", status: TaskStatus.DONE, completedAt: timestampFromMs(3000) }),
      task("d2", { title: "common four", status: TaskStatus.DONE, completedAt: timestampFromMs(2000) }),
    ];
    const r = rig(fakeEngine({ tasks }));
    loaded(r);
    const all = await r.search.query(one("common"), { open: 20, done: 20 });
    expect(all.open.map((h) => h.id).sort()).toEqual(["o1", "o2"]);
    expect(all.done.map((h) => h.id).sort()).toEqual(["d1", "d2"]);
    expect([all.openTotal, all.doneTotal]).toEqual([2, 2]);
    expect(all.open[0]).toMatchObject({ terms: ["common"], inTitle: true });
    const cut = await r.search.query(one("common"), { open: 1, done: 0 });
    expect([cut.open.length, cut.done.length, cut.openTotal, cut.doneTotal]).toEqual([1, 0, 2, 2]);
    expect(r.sent.filter((m) => m.type === "query").at(-1)).toMatchObject({ text: "common", tags: [], open: 1, done: 0 });
  });

  it("passes the tag groups; tags with blank text list the carrying tasks", async () => {
    const e = fakeEngine({
      tasks: [task("a", { title: "one" }), task("b", { title: "two" }), task("c", { title: "three" })],
      tags: [tag("g1", { name: "home" }), tag("g2", { name: "work" })],
      taskTags: [taskTag("a", "g1"), taskTag("b", "g2"), taskTag("c", "g1"), taskTag("c", "g2")],
    });
    const r = rig(e);
    loaded(r);
    expect(flat(await r.search.query({ text: "", tags: [["g1"]] }, { open: 10, done: 10 })).sort()).toEqual(["a", "c"]);
    expect(flat(await r.search.query({ text: "", tags: [["g1"], ["g2"]] }, { open: 10, done: 10 }))).toEqual(["c"]);
    expect(flat(await r.search.query({ text: "two", tags: [["g1", "g2"]] }, { open: 10, done: 10 }))).toEqual(["b"]);
    expect(r.sent.filter((m) => m.type === "query").at(-1)).toMatchObject({ text: "two", tags: [["g1", "g2"]] });
  });

  it("resolves every query, a superseded one included, with increasing seq", async () => {
    const e = fakeEngine({ tasks: [task("a", { title: "alpha" }), task("b", { title: "alpine" })] });
    const r = rig(e);
    loaded(r);
    const first = r.search.query(one("alp"), { open: 20, done: 20 });
    const second = r.search.query(one("alpha"), { open: 20, done: 20 });
    expect(flat(await first).sort()).toEqual(["a", "b"]);
    expect(flat(await second)).toEqual(["a"]);
    const seqs = r.sent.flatMap((m) => (m.type === "query" ? [m.seq] : []));
    expect(seqs).toEqual([1, 2]);
  });

  it("resolves out-of-order answers to their own query", async () => {
    const e = fakeEngine({ tasks: [task("a", { title: "alpha" }), task("b", { title: "beta" })] });
    const r = rig(e);
    loaded(r);
    // hold the answers back, then deliver them in reverse
    const held: unknown[] = [];
    const real = r.worker.onmessage!;
    r.worker.onmessage = (ev) => void held.push(ev.data);
    const p1 = r.search.query(one("alpha"), { open: 20, done: 20 });
    const p2 = r.search.query(one("beta"), { open: 20, done: 20 });
    r.worker.onmessage = real;
    for (const m of held.reverse()) real({ data: m });
    expect(flat(await p1)).toEqual(["a"]);
    expect(flat(await p2)).toEqual(["b"]);
  });

  it("dispose unsubscribes, terminates, stops the load and settles pending queries", async () => {
    const tasks = Array.from({ length: 600 }, (_, i) => task(`t${i}`));
    const e = fakeEngine({ tasks });
    const r = rig(e);
    expect(e.changeSubscribers()).toBe(1);
    expect(e.archiveSubscribers()).toBe(1);
    r.idleTick();
    r.worker.postMessage = () => {}; // a query that never gets an answer
    const pending = r.search.query(one("t"), { open: 5, done: 5 });
    e.change({ task: ["t1"] });
    r.search.dispose();
    expect(e.changeSubscribers()).toBe(0);
    expect(e.archiveSubscribers()).toBe(0);
    expect(r.terminated()).toBe(1);
    expect(await pending).toEqual(EMPTY);
    expect(await r.search.query(one("t"), { open: 5, done: 5 })).toEqual(EMPTY);
    r.idleTick();
    r.frameTick();
    r.search.dispose();
    expect(r.terminated()).toBe(1);
  });
});

// ---- the device archive (spec M4b §6.4, ADR 0014) ----

const done = (id: string, title: string, ms = 1000) => task(id, { title, status: TaskStatus.DONE, completedAt: timestampFromMs(ms) });
/** Lets the client's `engine.archived` reads and `admit` resolve. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Admission that records the call and brings nothing in: a test that looks at the index's
 *  archived documents keeps them archived while it queries. */
const inert = (e: FakeEngine) => {
  e.admit = async (ids) => void e.admits.push(ids);
  return e;
};
/** Drains the first load, the archive's reads included. */
async function loadedAll(r: ReturnType<typeof rig>) {
  for (let i = 0; i < 100 && r.idlePending(); i++) {
    r.idleTick();
    await settle();
  }
}

describe("search client: the archive's first load", () => {
  it("after the store, posts the archive in chunks of 500 records, one per idle tick: tasks not in the store, then links on", async () => {
    const old = Array.from({ length: 600 }, (_, i) => done(`a${String(i).padStart(3, "0")}`, `old ${i}`));
    const held = done("a000", "held by admission");
    const e = inert(fakeEngine({
      tasks: [task("s", { title: "store" }), held],
      tags: [tag("g", { name: "errands" })],
      archive: { tasks: old, links: [taskTag("a599", "g"), taskTag("a000", "g")] },
    }));
    const r = rig(e);
    r.idleTick(); // the live tags, then the store's one chunk
    expect(r.sent.map((m) => m.type)).toEqual(["tags", "upsert"]);
    expect(r.idlePending()).toBe(1);
    r.sent.length = 0;
    r.idleTick();
    await settle();
    // records 0..499: 500 tasks, the one the store holds skipped
    expect(r.sent).toHaveLength(1);
    const first = r.sent[0] as Extract<ToWorker, { type: "upsert" }>;
    expect(first.docs).toHaveLength(499);
    expect(first.docs[0]).toEqual({ id: "a001", title: "old 1", description: "", tagIds: [], done: true, completedAt: 1000, archived: true });
    expect(r.idlePending()).toBe(1);
    r.sent.length = 0;
    r.idleTick();
    await settle();
    // records 500..601: 100 tasks, then the links (the held task's link skipped)
    expect(r.sent.map((m) => m.type)).toEqual(["upsert", "links"]);
    expect((r.sent[0] as Extract<ToWorker, { type: "upsert" }>).docs).toHaveLength(100);
    expect(r.sent[1]).toEqual({ type: "links", on: [{ taskId: "a599", tagId: "g" }], off: [] });
    expect(r.idlePending()).toBe(0);
    expect(await r.ids("old 599")).toEqual(["a599"]);
    expect(await r.ids("errands")).toEqual(["a599"]);
  });

  it("follows `next` through reads that return no rows", async () => {
    const e = inert(fakeEngine({ archive: { tasks: [done("x", "far away")] } }));
    const real = e.archived.bind(e);
    let calls = 0;
    e.archived = async (after, limit) => (++calls === 1 ? { tasks: [], links: [], next: { kind: "task", id: "" } } : real(undefined, limit));
    const r = rig(e);
    await loadedAll(r);
    expect(calls).toBe(2);
    expect(await r.ids("far")).toEqual(["x"]);
  });

  it("an archived task carries the tag ids of its links the store holds", async () => {
    const e = inert(fakeEngine({ tags: [tag("g", { name: "home" })], taskTags: [taskTag("x", "g")], archive: { tasks: [done("x", "far")] } }));
    const r = rig(e);
    await loadedAll(r);
    const doc = r.sent.flatMap((m) => (m.type === "upsert" ? m.docs : [])).find((d) => d.id === "x");
    expect(doc).toMatchObject({ tagIds: ["g"], archived: true });
    expect(await r.ids("home")).toEqual(["x"]);
  });
});

describe("search client: archiveIndexed", () => {
  const archive = (n: number) => Array.from({ length: n }, (_, i) => done(`a${String(i).padStart(3, "0")}`, `old ${i}`));

  it("is false until the stored archive is in the index, even when the pass is complete", async () => {
    const e = inert(fakeEngine({ archive: { tasks: archive(1200) } })); // archiveComplete: true
    const r = rig(e);
    expect(r.search.archiveIndexed).toBe(false); // nothing loaded yet
    r.idleTick(); // the store (empty)
    expect(r.search.archiveIndexed).toBe(false);
    r.idleTick(); // the first archive read starts
    await settle();
    expect(r.search.archiveIndexed).toBe(false); // 500 of 1200
    r.idleTick();
    await settle();
    expect(r.search.archiveIndexed).toBe(false); // 1000 of 1200
    r.idleTick();
    await settle();
    expect(r.idlePending()).toBe(0);
    expect(r.search.archiveIndexed).toBe(true);
  });

  it("stays false while the pass is incomplete, and turns true once it completes", async () => {
    const e = inert(fakeEngine({ archive: { tasks: archive(3) }, archiveComplete: false }));
    const r = rig(e);
    await loadedAll(r);
    expect(r.search.archiveIndexed).toBe(false);
    e.archiveComplete = true;
    expect(r.search.archiveIndexed).toBe(true);
  });

  it("a reset cleared the stored archive: nothing is left to load, only the pass remains", async () => {
    const e = inert(fakeEngine({ archive: { tasks: archive(3) }, archiveComplete: false }));
    const r = rig(e);
    r.idleTick(); // the store
    r.idleTick(); // the archive read starts; its answer is dropped by the reset
    e.archiveEvent({ kind: "reset" });
    await settle();
    expect(r.search.archiveIndexed).toBe(false); // the pass is not complete
    e.archiveComplete = true;
    expect(r.search.archiveIndexed).toBe(true);
  });

  it("stays false until onArchive rows waiting for the next frame have been posted", async () => {
    const e = inert(fakeEngine({ archiveComplete: false }));
    const r = rig(e);
    await loadedAll(r);
    e.archiveComplete = true;
    e.archiveEvent({ kind: "rows", tasks: [done("x", "old ledger")], links: [] });
    expect(r.search.archiveIndexed).toBe(false);
    r.frameTick();
    expect(r.search.archiveIndexed).toBe(true);
    expect(await r.ids("ledger")).toEqual(["x"]);
  });

  it("is true once the index is broken or disposed: nothing more will be loaded", () => {
    const e = fakeEngine({ archiveComplete: false });
    const r = rig(e);
    r.worker.onerror?.(new Error("boom"));
    expect(r.search.archiveIndexed).toBe(true);
    const r2 = rig(fakeEngine({ archiveComplete: false }));
    r2.search.dispose();
    expect(r2.search.archiveIndexed).toBe(true);
  });
});

describe("search client: archive events and links", () => {
  it("onArchive rows post in the next frame, the same way: tasks not in the store, then links on", async () => {
    const e = inert(fakeEngine({ tasks: [done("held", "held")], tags: [tag("g", { name: "garden" })] }));
    const r = rig(e);
    await loadedAll(r);
    r.sent.length = 0;
    e.archiveEvent({ kind: "rows", tasks: [done("x", "rake leaves"), done("held", "stale")], links: [taskTag("x", "g")] });
    expect(r.sent).toEqual([]);
    expect(r.framePending()).toBe(1);
    r.frameTick();
    expect(r.sent).toEqual([
      { type: "upsert", docs: [expect.objectContaining({ id: "x", archived: true })] },
      { type: "links", on: [{ taskId: "x", tagId: "g" }], off: [] },
    ]);
    expect(await r.ids("rake")).toEqual(["x"]);
    expect(await r.ids("garden")).toEqual(["x"]);
    expect(await r.ids("stale")).toEqual([]);
  });

  it("reset posts dropArchived at once and drops pending archive rows and an archive read in flight", async () => {
    const e = inert(fakeEngine({ archive: { tasks: [done("x", "first pass")] } }));
    let release!: () => void;
    const real = e.archived.bind(e);
    e.archived = async (after, limit) => {
      await new Promise<void>((resolve) => (release = resolve));
      return real(after, limit);
    };
    const r = rig(e);
    r.idleTick(); // the store (empty)
    r.idleTick(); // the archive read starts and waits
    e.archiveEvent({ kind: "rows", tasks: [done("y", "pending row")], links: [] });
    r.sent.length = 0;
    e.archiveEvent({ kind: "reset" });
    expect(r.sent).toEqual([{ type: "dropArchived" }]);
    release();
    await settle();
    r.frameTick();
    expect(r.sent).toEqual([{ type: "dropArchived" }]);
    expect(await r.ids("first")).toEqual([]);
    expect(await r.ids("pending")).toEqual([]);
    // the pull refills it afterwards
    e.archiveEvent({ kind: "rows", tasks: [done("z", "second pass")], links: [] });
    r.frameTick();
    expect(await r.ids("second")).toEqual(["z"]);
  });

  it("a waiting archive row never outlives a newer store change: trashed then purged before the frame", async () => {
    const e = inert(fakeEngine());
    const r = rig(e);
    await loadedAll(r);
    e.archiveEvent({ kind: "rows", tasks: [done("x", "rake leaves")], links: [] });
    // a delta trashes X (it is promoted into the store), then purges it, before the frame
    e.tasks.set("x", task("x", { title: "rake leaves", status: TaskStatus.DONE, ...gone }));
    e.change({ task: ["x"] });
    e.tasks.delete("x");
    e.change({ task: ["x"] });
    r.frameTick();
    const res = await r.search.query(one("rake"), { open: 10, done: 10 });
    expect(flat(res)).toEqual([]);
    expect(res.doneTotal).toBe(0);
  });

  it("a row of an archive read in flight that the store changed meanwhile is dropped (a purged link, a purged task)", async () => {
    const link = taskTag("x", "g");
    const e = inert(fakeEngine({ tags: [tag("g", { name: "urgent" })], archive: { tasks: [done("x", "old"), done("y", "gone soon")], links: [link] } }));
    const real = e.archived.bind(e);
    let release!: () => void;
    e.archived = async (after, limit) => {
      const read = await real(after, limit); // the rows as read, before the deltas below
      await new Promise<void>((resolve) => (release = resolve));
      return read;
    };
    const r = rig(e);
    r.idleTick(); // the store (empty), then the tags
    r.idleTick(); // the archive read starts and waits
    await settle();
    // A12: purges of rows the store never held, reported while the read runs
    e.change({ task_tag: [link.id] });
    e.change({ task: ["y"] });
    r.frameTick();
    release();
    await settle();
    r.frameTick();
    expect(await r.ids("old")).toEqual(["x"]);
    expect(await r.ids("urgent")).toEqual([]);
    expect(await r.ids("gone")).toEqual([]);
  });

  it("at most 500 documents per frame, store backlog and archive rows together", async () => {
    const e = inert(fakeEngine());
    const r = rig(e);
    await loadedAll(r);
    r.sent.length = 0;
    const store = Array.from({ length: 300 }, (_, i) => task(`s${String(i).padStart(3, "0")}`, { title: `store${i}` }));
    for (const t of store) e.tasks.set(t.id, t);
    e.change({ task: store.map((t) => t.id) });
    const rows = Array.from({ length: 400 }, (_, i) => done(`a${String(i).padStart(3, "0")}`, `arch${i}`));
    e.archiveEvent({ kind: "rows", tasks: rows, links: [] });
    const perFrame: number[] = [];
    while (r.framePending()) {
      r.sent.length = 0;
      r.frameTick();
      perFrame.push(r.sent.reduce((n, m) => n + (m.type === "upsert" ? m.docs.length : m.type === "remove" ? m.ids.length : 0), 0));
    }
    expect(perFrame).toEqual([500, 200]);
    expect(flat(await r.search.query(one("arch399"), { open: 1, done: 1 }))).toEqual(["a399"]);
    expect(flat(await r.search.query(one("store299"), { open: 1, done: 1 }))).toEqual(["s299"]);
  });

  it("a reset drops a waiting links on of an archived task", async () => {
    const e = inert(fakeEngine({ tags: [tag("g", { name: "urgent" })] }));
    const r = rig(e);
    await loadedAll(r);
    e.archiveEvent({ kind: "rows", tasks: [], links: [taskTag("x", "g")] });
    r.sent.length = 0;
    e.archiveEvent({ kind: "reset" });
    r.frameTick();
    expect(r.sent).toEqual([{ type: "dropArchived" }]);
  });

  it("a reset forgets the archive's link pairs: a later removal of such a link posts nothing", async () => {
    const link = taskTag("x", "g");
    const e = inert(fakeEngine({ tags: [tag("g", { name: "urgent" })], archive: { tasks: [done("x", "old")], links: [link] } }));
    const r = rig(e);
    await loadedAll(r);
    e.archiveEvent({ kind: "reset" });
    r.sent.length = 0;
    e.change({ task_tag: [link.id] });
    r.frameTick();
    expect(r.sent).toEqual([]);
  });

  it("a link change of a store task re-posts the task; of an archived task posts links on / off", async () => {
    const e = inert(fakeEngine({
      tasks: [task("s", { title: "store" })],
      tags: [tag("g", { name: "urgent" })],
      archive: { tasks: [done("x", "old")] },
    }));
    const r = rig(e);
    await loadedAll(r);
    r.sent.length = 0;
    const toStore = taskTag("s", "g");
    const toArchived = taskTag("x", "g");
    e.taskTags.set(toStore.id, toStore);
    e.taskTags.set(toArchived.id, toArchived);
    e.change({ task_tag: [toStore.id, toArchived.id] });
    r.frameTick();
    expect(r.sent).toEqual([
      { type: "upsert", docs: [expect.objectContaining({ id: "s", tagIds: ["g"] })] },
      { type: "links", on: [{ taskId: "x", tagId: "g" }], off: [] },
    ]);
    expect(await r.ids("urgent")).toEqual(["s", "x"]);
    r.sent.length = 0;
    e.taskTags.delete(toArchived.id);
    e.change({ task_tag: [toArchived.id] });
    r.frameTick();
    expect(r.sent).toEqual([{ type: "links", on: [], off: [{ taskId: "x", tagId: "g" }] }]);
    expect(await r.ids("urgent")).toEqual(["s"]);
  });

  it("a delta purge of an archived link the store never held (A12) posts links off through the link map", async () => {
    const link = taskTag("x", "g");
    const e = inert(fakeEngine({ tags: [tag("g", { name: "urgent" })], archive: { tasks: [done("x", "old")], links: [link] } }));
    const r = rig(e);
    await loadedAll(r);
    expect(await r.ids("urgent")).toEqual(["x"]);
    e.archive.links.delete(link.id);
    r.sent.length = 0;
    e.change({ task_tag: [link.id] });
    r.frameTick();
    expect(r.sent).toEqual([{ type: "links", on: [], off: [{ taskId: "x", tagId: "g" }] }]);
    expect(await r.ids("urgent")).toEqual([]);
    expect(await r.ids("old")).toEqual(["x"]);
  });

  it("a link turned on and off within one frame posts its last state only", () => {
    const e = inert(fakeEngine({ tags: [tag("g", { name: "urgent" })] }));
    const r = rig(e);
    loaded(r);
    r.sent.length = 0;
    const link = taskTag("x", "g");
    e.taskTags.set(link.id, link);
    e.change({ task_tag: [link.id] });
    e.taskTags.delete(link.id);
    e.change({ task_tag: [link.id] });
    r.frameTick();
    expect(r.sent).toEqual([{ type: "links", on: [], off: [{ taskId: "x", tagId: "g" }] }]);
  });

  it("an admitted task replaces its archived document (the store's copy wins)", async () => {
    const e = fakeEngine({ archive: { tasks: [done("x", "archived title")] } });
    const r = rig(e);
    await loadedAll(r);
    e.tasks.set("x", done("x", "renamed in store"));
    e.change({ task: ["x"] });
    r.frameTick();
    expect(await r.ids("archived")).toEqual([]);
    expect(await r.ids("renamed")).toEqual(["x"]);
    // a reset keeps the store's document
    e.archiveEvent({ kind: "reset" });
    expect(await r.ids("renamed")).toEqual(["x"]);
  });
});

describe("search client: admission (A31)", () => {
  it("admits the done hits the store does not hold before resolving, and not before", async () => {
    const e = fakeEngine({
      tasks: [task("o", { title: "paint open" }), done("d", "paint done")],
      archive: { tasks: [done("x", "paint fence"), done("y", "paint shed")] },
    });
    const r = rig(e);
    await loadedAll(r);
    const real = e.admit.bind(e);
    let release!: () => void;
    e.admit = async (ids) => {
      await new Promise<void>((resolve) => (release = resolve));
      return real(ids);
    };
    let resolved = false;
    const p = r.search.query(one("paint"), { open: 10, done: 10 }).then((x) => {
      resolved = true;
      return x;
    });
    await settle();
    expect(resolved).toBe(false);
    expect(e.admits).toEqual([]);
    release();
    const result = await p;
    expect(e.admits).toHaveLength(1);
    expect([...e.admits[0]!].sort()).toEqual(["x", "y"]);
    expect(result.done.map((h) => h.id).sort()).toEqual(["d", "x", "y"]);
    for (const h of [...result.open, ...result.done]) expect(e.tasks.has(h.id)).toBe(true);
  });

  it("does not call admit when every hit is in the store, or when no done hit is asked", async () => {
    const e = fakeEngine({ tasks: [done("d", "paint done")], archive: { tasks: [done("x", "paint fence")] } });
    const r = rig(e);
    await loadedAll(r);
    await r.search.query(one("paint"), { open: 10, done: 0 });
    await r.search.query(one("done"), { open: 10, done: 10 });
    expect(e.admits).toEqual([]);
  });

  it("`total` caps open and done together, open first, and admits only the done hits it keeps", async () => {
    const open = Array.from({ length: 3 }, (_, i) => task(`o${i}`, { title: `paint open ${i}` }));
    const old = Array.from({ length: 5 }, (_, i) => done(`x${i}`, `paint old ${i}`, 1000 + i));
    const e = fakeEngine({ tasks: open, archive: { tasks: old } });
    const r = rig(e);
    await loadedAll(r);
    const result = await r.search.query(one("paint"), { open: 10, done: 10, total: 5 });
    expect(result.open).toHaveLength(3);
    expect(result.done).toHaveLength(2);
    expect([result.openTotal, result.doneTotal]).toEqual([3, 5]); // the totals still count every match
    expect(e.admits).toHaveLength(1);
    expect(e.admits[0]).toHaveLength(2); // the two shown, not the five found
    expect([...e.admits[0]!].sort()).toEqual(result.done.map((h) => h.id).sort());
  });

  it("`total` smaller than the open hits leaves no done hit and admits nothing", async () => {
    const open = Array.from({ length: 3 }, (_, i) => task(`o${i}`, { title: `paint open ${i}` }));
    const e = fakeEngine({ tasks: open, archive: { tasks: [done("x", "paint old")] } });
    const r = rig(e);
    await loadedAll(r);
    const result = await r.search.query(one("paint"), { open: 10, done: 10, total: 2 });
    expect([result.open.length, result.done.length]).toEqual([2, 0]);
    expect(e.admits).toEqual([]);
  });

  it("resolves even when admission fails", async () => {
    const e = fakeEngine({ archive: { tasks: [done("x", "paint fence")] } });
    const r = rig(e);
    await loadedAll(r);
    e.admit = () => Promise.reject(new Error("idb gone"));
    expect(flat(await r.search.query(one("paint"), { open: 10, done: 10 }))).toEqual(["x"]);
  });
});
