import { flushSync } from "svelte";
import { describe, expect, it } from "vitest";
import { EntityKind, Op, ScheduleKind, type List, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { LONG_BUCKET } from "./day-index";
import { EntityStore, goalStore, listStore, LiveRows, tagStore, taskStore } from "./store.svelte";
import { goal, list, mut, tag, task, ts } from "../../../test/sync-fixtures";

function put(store: ReturnType<typeof taskStore>, row: Task) {
  store.applyConfirmed(row, row.id);
  store.recompute(row.id, []);
}

describe("EntityStore", () => {
  it("applyConfirmed alone does not touch visible; recompute does", () => {
    const s = taskStore();
    s.applyConfirmed(task("t1"), "t1");
    expect(s.visible.has("t1")).toBe(false);
    s.recompute("t1", []);
    expect(s.visible.get("t1")?.title).toBe("t1");
  });

  it("applies pending mutations on top of confirmed", () => {
    const s = taskStore();
    put(s, task("t1", { title: "old" }));
    s.recompute("t1", [mut("m", Op.UPDATE, "t1", { task: { title: "new" }, paths: ["title"] })]);
    expect(s.visible.get("t1")?.title).toBe("new");
    expect(s.confirmed.get("t1")?.title).toBe("old");
    s.recompute("t1", []);
    expect(s.visible.get("t1")?.title).toBe("old");
  });

  it("visible values are $state proxies, not the confirmed objects", () => {
    const s = taskStore();
    put(s, task("t1"));
    expect(s.visible.get("t1")).not.toBe(s.confirmed.get("t1"));
  });

  it("store recompute only touches one entity", () => {
    const s = taskStore();
    for (const id of ["t1", "t2", "t3"]) put(s, task(id));
    const before = new Map(s.visible);
    s.recompute("t2", [mut("m", Op.UPDATE, "t2", { task: { title: "x" }, paths: ["title"] })]);
    expect(s.visible.get("t1")).toBe(before.get("t1"));
    expect(s.visible.get("t3")).toBe(before.get("t3"));
    // the touched entity is also updated in place, keeping its identity
    expect(s.visible.get("t2")).toBe(before.get("t2"));
    expect(s.visible.get("t2")?.title).toBe("x");
  });

  it("recompute reports whether the visible row was created, removed or changed", () => {
    const s = taskStore();
    s.applyConfirmed(task("t1", { title: "a" }), "t1");
    expect(s.recompute("t1", [])).toBe(true); // created
    expect(s.recompute("t1", [])).toBe(false); // nothing changed
    const m = mut("m", Op.UPDATE, "t1", { task: { title: "b" }, paths: ["title"] });
    expect(s.recompute("t1", [m])).toBe(true); // a field changed
    expect(s.recompute("t1", [m])).toBe(false);
    expect(s.recompute("t1", [])).toBe(true); // rolled back
    expect(s.recompute("nope", [])).toBe(false); // absent and stays absent
    s.applyConfirmed(null, "t1");
    expect(s.recompute("t1", [])).toBe(true); // removed
    expect(s.recompute("t1", [])).toBe(false);
  });

  it("recompute does not write when nothing changed", () => {
    const s = taskStore();
    put(s, task("t1"));
    let runs = 0;
    const cleanup = $effect.root(() => {
      $effect(() => {
        void s.visible.get("t1")?.title;
        runs++;
      });
    });
    flushSync();
    expect(runs).toBe(1);
    s.recompute("t1", []);
    flushSync();
    expect(runs).toBe(1);
    s.applyConfirmed(task("t1", { title: "changed" }), "t1");
    s.recompute("t1", []);
    flushSync();
    expect(runs).toBe(2);
    cleanup();
  });

  it("a rejected pending DELETE clears deletedAt again, keeping identity", () => {
    const s = taskStore();
    put(s, task("t1"));
    const obj = s.visible.get("t1");
    s.recompute("t1", [mut("m", Op.DELETE, "t1", { trashBatchId: "b" })]);
    expect(s.visible.get("t1")?.deletedAt).toBeDefined();
    s.recompute("t1", []);
    expect(s.visible.get("t1")?.deletedAt).toBeUndefined();
    expect(s.visible.get("t1")?.trashBatchId).toBe("");
    expect(s.visible.get("t1")).toBe(obj);
  });

  it("a server row that unsets optional timestamps clears them on the visible object", () => {
    const s = taskStore();
    put(s, task("t1", { startAt: ts(1000), endAt: ts(2000), completedAt: ts(3000) }));
    const obj = s.visible.get("t1");
    expect(obj?.startAt).toBeDefined();
    s.applyConfirmed(task("t1", { endAt: ts(2000) }), "t1");
    s.recompute("t1", []);
    expect(s.visible.get("t1")).toBe(obj);
    expect(obj?.startAt).toBeUndefined();
    expect(obj?.completedAt).toBeUndefined();
    expect(obj?.endAt?.seconds).toBe(2n);
  });

  it("store indexes update on move", () => {
    const s = taskStore();
    put(s, task("t1", { listId: "l1" }));
    put(s, task("t2", { listId: "l1", parentTaskId: "t1" }));
    expect(s.by("list", "l1").sort()).toEqual(["t1", "t2"]);
    expect(s.byParent("t1")).toEqual(["t2"]);

    s.applyConfirmed(task("t2", { listId: "l2", parentTaskId: "" }), "t2");
    s.recompute("t2", []);
    expect(s.by("list", "l1")).toEqual(["t1"]);
    expect(s.by("list", "l2")).toEqual(["t2"]);
    expect(s.byParent("t1")).toEqual([]);
  });

  it("indexes follow pending moves and roll back", () => {
    const s = taskStore();
    put(s, task("t1", { listId: "l1" }));
    s.recompute("t1", [mut("m", Op.UPDATE, "t1", { task: { listId: "l2" }, paths: ["list_id"] })]);
    expect(s.by("list", "l2")).toEqual(["t1"]);
    expect(s.by("list", "l1")).toEqual([]);
    s.recompute("t1", []);
    expect(s.by("list", "l1")).toEqual(["t1"]);
  });

  it("deleted entities stay visible with deletedAt; PURGE removes them", () => {
    const s = taskStore();
    put(s, task("t1"));
    s.recompute("t1", [mut("m", Op.DELETE, "t1", { trashBatchId: "b" })]);
    expect(s.visible.get("t1")?.deletedAt).toBeDefined();
    expect(s.by("list", "l1")).toEqual(["t1"]);
    s.applyConfirmed(null, "t1");
    s.recompute("t1", []);
    expect(s.visible.has("t1")).toBe(false);
    expect(s.confirmed.has("t1")).toBe(false);
    expect(s.by("list", "l1")).toEqual([]);
  });

  it("a pending CREATE shows before confirmation and disappears on reject", () => {
    const s = taskStore();
    const create = mut("m", Op.CREATE, "t9", { task: { title: "n" } });
    s.recompute("t9", [create]);
    expect(s.visible.get("t9")?.title).toBe("n");
    s.recompute("t9", []);
    expect(s.visible.has("t9")).toBe(false);
  });

  it("lists index by parent", () => {
    const s = listStore();
    for (const l of [list("a"), list("b", { parentId: "a" }), list("c", { parentId: "a" })]) {
      s.applyConfirmed(l as List, l.id);
      s.recompute(l.id, []);
    }
    expect(s.byParent("a").sort()).toEqual(["b", "c"]);
    expect(s.byParent("")).toEqual(["a"]);
  });
});

describe("EntityStore multi-key indexes", () => {
  const multi = () =>
    new EntityStore<Task>({ tag: (t) => t.title.split(",").filter(Boolean), list: (t) => t.listId });

  it("an indexer may return several keys; an empty array means not indexed", () => {
    const s = multi();
    put(s, task("t1", { title: "a,b" }));
    put(s, task("t2", { title: "b" }));
    put(s, task("t3", { title: "" }));
    expect(s.by("tag", "a")).toEqual(["t1"]);
    expect(s.by("tag", "b").sort()).toEqual(["t1", "t2"]);
    expect(s.by("list", "l1").sort()).toEqual(["t1", "t2", "t3"]);
  });

  it("a change leaves the old keys and enters the new ones; unchanged keys are not touched", () => {
    const s = multi();
    put(s, task("t1", { title: "a,b" }));
    s.recompute("t1", [mut("m", Op.UPDATE, "t1", { task: { title: "b,c" }, paths: ["title"] })]);
    expect(s.by("tag", "a")).toEqual([]);
    expect(s.by("tag", "b")).toEqual(["t1"]);
    expect(s.by("tag", "c")).toEqual(["t1"]);
    s.recompute("t1", []);
    expect(s.by("tag", "c")).toEqual([]);
    expect(s.by("tag", "a")).toEqual(["t1"]);
  });

  it("removing the entity leaves every key; an empty bucket is dropped", () => {
    const s = multi();
    put(s, task("t1", { title: "a,b" }));
    s.applyConfirmed(null, "t1");
    s.recompute("t1", []);
    expect(s.by("tag", "a")).toEqual([]);
    expect(s.by("tag", "b")).toEqual([]);
  });

  it("an unchanged key does not notify its readers", () => {
    const s = multi();
    put(s, task("t1", { title: "a,b" }));
    let runs = 0;
    const cleanup = $effect.root(() => {
      $effect(() => {
        void s.by("tag", "a");
        runs++;
      });
    });
    flushSync();
    expect(runs).toBe(1);
    s.recompute("t1", [mut("m", Op.UPDATE, "t1", { task: { title: "a,c" }, paths: ["title"] })]);
    flushSync();
    expect(runs).toBe(1);
    cleanup();
  });

  it("inAny is the unique union of several keys, in display order", () => {
    const s = multi();
    put(s, task("t1", { title: "a,b", sortKey: "c" }));
    put(s, task("t2", { title: "b", sortKey: "a" }));
    put(s, task("t3", { title: "z", sortKey: "b" }));
    expect(s.inAny("tag", ["a", "b", "nope"]).map((t) => t.id)).toEqual(["t2", "t1"]);
  });

  it("a reader of in / inAny re-runs on a sort key change and sees the new order (ties by id)", () => {
    const s = multi();
    put(s, task("t1", { title: "a", sortKey: "b" }));
    put(s, task("t2", { title: "a", sortKey: "c" }));
    put(s, task("t0", { title: "a", sortKey: "c" }));
    let single: string[] = [];
    let union: string[] = [];
    const cleanup = $effect.root(() => {
      $effect(() => {
        single = s.in("tag", "a").map((t) => t.id);
      });
      $effect(() => {
        union = s.inAny("tag", ["a"]).map((t) => t.id);
      });
    });
    flushSync();
    expect(single).toEqual(["t1", "t0", "t2"]);
    expect(union).toEqual(["t1", "t0", "t2"]);
    s.recompute("t1", [mut("m", Op.UPDATE, "t1", { task: { sortKey: "d" }, paths: ["sort_key"] })]);
    flushSync();
    expect(single).toEqual(["t0", "t2", "t1"]);
    expect(union).toEqual(["t0", "t2", "t1"]);
    cleanup();
  });
});

describe("EntityStore ordered reads (the cached order)", () => {
  const byTag = () => new EntityStore<Task>({ tag: (t) => t.title });

  it("in() hands out a fresh array: changing it changes neither the store nor the next read", () => {
    const s = byTag();
    put(s, task("t1", { title: "a", sortKey: "b" }));
    put(s, task("t2", { title: "a", sortKey: "c" }));
    const first = s.in("tag", "a");
    first.reverse();
    first.pop();
    expect(s.in("tag", "a").map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(s.in("tag", "a")).not.toBe(s.in("tag", "a"));
  });

  it("a read outside any reaction sees a sort key change, a join and a leave (the cache is dropped, not read stale)", () => {
    const s = byTag();
    put(s, task("t1", { title: "a", sortKey: "b" }));
    put(s, task("t2", { title: "a", sortKey: "c" }));
    expect(s.in("tag", "a").map((t) => t.id)).toEqual(["t1", "t2"]);
    s.recompute("t1", [mut("m1", Op.UPDATE, "t1", { task: { sortKey: "d" }, paths: ["sort_key"] })]);
    expect(s.in("tag", "a").map((t) => t.id)).toEqual(["t2", "t1"]);
    put(s, task("t3", { title: "a", sortKey: "a" }));
    expect(s.in("tag", "a").map((t) => t.id)).toEqual(["t3", "t2", "t1"]);
    s.recompute("t2", [mut("m2", Op.UPDATE, "t2", { task: { title: "z" }, paths: ["title"] })]);
    expect(s.in("tag", "a").map((t) => t.id)).toEqual(["t3", "t1"]);
    expect(s.inAny("tag", ["a", "z"]).map((t) => t.id)).toEqual(["t3", "t2", "t1"]);
  });

  it("a read of a key nobody has, outside any reaction, is empty and leaves the key set alone", () => {
    const s = byTag();
    put(s, task("t1", { title: "a" }));
    expect(s.in("tag", "missing")).toEqual([]);
    expect(s.by("tag", "missing")).toEqual([]);
    expect([...s.keysOf("tag")]).toEqual(["a"]);
  });
});

describe("taskStore day index", () => {
  const allDay = (id: string, from: string, to: string, over: Partial<Pick<Task, "deletedAt">> = {}) =>
    task(id, { scheduleKind: ScheduleKind.ALL_DAY, startDate: from, endDate: to, ...over });
  const d = (iso: string) => Date.parse(iso) / 86_400_000;

  it("re-indexes when the schedule changes: old days left, new days entered", () => {
    const s = taskStore();
    put(s, allDay("t1", "2026-11-16", "2026-11-17"));
    expect(s.by("day", String(d("2026-11-16")))).toEqual(["t1"]);
    s.recompute("t1", [
      mut("m", Op.UPDATE, "t1", {
        task: { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-17", endDate: "2026-11-18" },
        paths: ["schedule_kind", "start_date", "end_date"],
      }),
    ]);
    expect(s.by("day", String(d("2026-11-16")))).toEqual([]);
    expect(s.by("day", String(d("2026-11-17")))).toEqual(["t1"]);
    expect(s.by("day", String(d("2026-11-18")))).toEqual(["t1"]);
  });

  it("unscheduling removes every key; a long task lives under long", () => {
    const s = taskStore();
    put(s, allDay("t1", "2026-01-01", "2026-12-31"));
    expect(s.by("day", LONG_BUCKET)).toEqual(["t1"]);
    s.recompute("t1", [
      mut("m", Op.UPDATE, "t1", { task: { scheduleKind: ScheduleKind.NONE }, paths: ["schedule_kind"] }),
    ]);
    expect(s.by("day", LONG_BUCKET)).toEqual([]);
  });

  it("inAny over the day index returns each task once, trashed rows included", () => {
    const s = taskStore();
    put(s, allDay("t1", "2026-11-16", "2026-11-18"));
    put(s, allDay("t2", "2026-11-17", "2026-11-17", { deletedAt: ts(1) }));
    put(s, allDay("t3", "2026-01-01", "2026-12-31"));
    put(s, allDay("t4", "2026-12-01", "2026-12-01"));
    const days = [d("2026-11-16"), d("2026-11-17"), d("2026-11-18"), LONG_BUCKET].map(String);
    expect(s.inAny("day", days).map((t) => t.id).sort()).toEqual(["t1", "t2", "t3"]);
  });

  it("long to bucketed and bucketed to long move the task between the long key and the days", () => {
    const s = taskStore();
    put(s, allDay("t1", "2026-01-01", "2026-12-31"));
    const shrink = mut("m1", Op.UPDATE, "t1", {
      task: { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-17" },
      paths: ["schedule_kind", "start_date", "end_date"],
    });
    s.recompute("t1", [shrink]);
    expect(s.by("day", LONG_BUCKET)).toEqual([]);
    expect(s.by("day", String(d("2026-11-16")))).toEqual(["t1"]);
    expect(s.by("day", String(d("2026-11-17")))).toEqual(["t1"]);
    s.recompute("t1", [
      shrink,
      mut("m2", Op.UPDATE, "t1", {
        task: { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-01-01", endDate: "2026-12-31" },
        paths: ["schedule_kind", "start_date", "end_date"],
      }),
    ]);
    expect(s.by("day", LONG_BUCKET)).toEqual(["t1"]);
    expect(s.by("day", String(d("2026-11-16")))).toEqual([]);
    expect(s.by("day", String(d("2026-11-17")))).toEqual([]);
  });

  describe("reactivity per bucket", () => {
    const move = (s: ReturnType<typeof taskStore>, id: string, iso: string) =>
      s.recompute(id, [
        mut(`m-${id}-${iso}`, Op.UPDATE, id, {
          task: { scheduleKind: ScheduleKind.ALL_DAY, startDate: iso, endDate: iso },
          paths: ["schedule_kind", "start_date", "end_date"],
        }),
      ]);

    function watch(s: ReturnType<typeof taskStore>, from: string, to: string) {
      const runs: string[][] = [];
      const days = [LONG_BUCKET];
      for (let x = d(from); x <= d(to); x++) days.push(String(x));
      const stop = $effect.root(() => {
        $effect(() => {
          runs.push(s.inAny("day", days).map((t) => t.id));
        });
      });
      flushSync();
      return { runs, stop };
    }

    it("a reader of empty days plus long does not re-run when an unrelated task moves into another empty day", () => {
      const s = taskStore();
      put(s, allDay("far", "2026-03-01", "2026-03-01"));
      const w = watch(s, "2026-11-16", "2026-11-22"); // every day empty, no long task
      expect(w.runs).toEqual([[]]);
      move(s, "far", "2026-04-01"); // a brand-new key elsewhere
      move(s, "far", "2026-05-01");
      put(s, allDay("other", "2026-06-01", "2026-06-02"));
      s.applyConfirmed(null, "other");
      s.recompute("other", []); // a delete elsewhere
      flushSync();
      expect(w.runs).toEqual([[]]);
      w.stop();
    });

    it("it does re-run when a task enters or leaves a day in its window, or the long key", () => {
      const s = taskStore();
      put(s, allDay("a", "2026-03-01", "2026-03-01"));
      const w = watch(s, "2026-11-16", "2026-11-22");
      move(s, "a", "2026-11-18");
      flushSync();
      expect(w.runs).toEqual([[], ["a"]]);
      move(s, "a", "2026-11-30");
      flushSync();
      expect(w.runs).toEqual([[], ["a"], []]);
      put(s, allDay("l", "2026-01-01", "2026-12-31"));
      flushSync();
      expect(w.runs.at(-1)).toEqual(["l"]);
      expect(w.runs).toHaveLength(4);
      w.stop();
    });

    it("a task spanning the window edge re-runs the reader once it is dropped from a day", () => {
      const s = taskStore();
      put(s, allDay("a", "2026-11-21", "2026-11-23"));
      const w = watch(s, "2026-11-16", "2026-11-22");
      expect(w.runs).toEqual([["a"]]);
      move(s, "a", "2026-11-23"); // leaves the window's day 21 and 22, enters only 23 (outside)
      flushSync();
      expect(w.runs).toEqual([["a"], []]);
      w.stop();
    });
  });
});

// M5a (ADR 0016, plan R4): the trash batch index and `keysOf`.
describe("batch index and keysOf", () => {
  it("lists, tasks and tags index trashed rows by trashBatchId; live rows are not indexed", () => {
    const tasks = taskStore();
    put(tasks, task("t1", { deletedAt: ts(1), trashBatchId: "b1" }));
    put(tasks, task("t2", { deletedAt: ts(1), trashBatchId: "b1" }));
    put(tasks, task("t3", { trashBatchId: "" }));
    expect(tasks.in("batch", "b1").map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(tasks.keysOf("batch")).toEqual(["b1"]);
    const lists = listStore();
    lists.applyConfirmed(list("l1", { deletedAt: ts(1), trashBatchId: "b2" }), "l1");
    lists.recompute("l1", []);
    expect(lists.keysOf("batch")).toEqual(["b2"]);
    const tags = tagStore();
    tags.applyConfirmed(tag("g1", { deletedAt: ts(1), trashBatchId: "b3" }), "g1");
    tags.recompute("g1", []);
    expect(tags.in("batch", "b3").map((t) => t.id)).toEqual(["g1"]);
    expect(tags.keysOf("batch")).toEqual(["b3"]);
  });

  it("a pending DELETE enters its batch, a pending RESTORE leaves it; empty buckets are not keys", () => {
    const s = taskStore();
    put(s, task("t1"));
    expect(s.keysOf("batch")).toEqual([]);
    const del = mut("d", Op.DELETE, "t1", { trashBatchId: "b" });
    s.recompute("t1", [del]);
    expect(s.keysOf("batch")).toEqual(["b"]);
    void s.in("batch", "b"); // an observed bucket is kept when it empties: still not a key
    s.recompute("t1", [del, mut("r", Op.RESTORE, "t1", { trashBatchId: "b" })]);
    expect(s.keysOf("batch")).toEqual([]);
    expect(s.in("batch", "b")).toEqual([]);
  });

  it("a reader of keysOf re-runs when a bucket gains its first member or loses its last, not otherwise", () => {
    const s = taskStore();
    for (const id of ["t1", "t2", "t3"]) put(s, task(id));
    const runs: string[][] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        runs.push([...s.keysOf("batch")].sort());
      });
    });
    flushSync();
    const del = (id: string, b: string) => mut(`d-${id}`, Op.DELETE, id, { trashBatchId: b });
    s.recompute("t1", [del("t1", "b1")]); // b1 gains its first member
    flushSync();
    s.recompute("t2", [del("t2", "b1")]); // a second member: no new key
    flushSync();
    s.recompute("t3", [mut("u", Op.UPDATE, "t3", { task: { title: "x" }, paths: ["title"] })]); // unrelated
    flushSync();
    s.recompute("t1", []); // b1 keeps t2
    flushSync();
    s.recompute("t2", []); // b1 loses its last member
    flushSync();
    expect(runs).toEqual([[], ["b1"], []]);
    stop();
  });
});

// M5b (plan R9): the repeat index, every task with a rule (trashed and done included) under "1".
describe("repeat index", () => {
  it("indexes a task with a rule under one key; a pending UPDATE moves it in and out", () => {
    const s = taskStore();
    put(s, task("r1", { rrule: "FREQ=DAILY", sortKey: "b" }));
    put(s, task("r2", { rrule: "FREQ=WEEKLY;BYDAY=MO", sortKey: "a", deletedAt: ts(1), trashBatchId: "b" }));
    put(s, task("p"));
    expect(s.in("repeat", "1").map((t) => t.id)).toEqual(["r2", "r1"]);
    expect(s.keysOf("repeat")).toEqual(["1"]);
    s.recompute("p", [mut("u", Op.UPDATE, "p", { task: { rrule: "FREQ=DAILY" }, paths: ["rrule"] })]);
    expect(s.in("repeat", "1").map((t) => t.id)).toEqual(["p", "r2", "r1"]);
    s.recompute("r1", [mut("c", Op.UPDATE, "r1", { task: { rrule: "" }, paths: ["rrule"] })]);
    expect(s.in("repeat", "1").map((t) => t.id)).toEqual(["p", "r2"]);
  });
});

describe("LiveRows (goals, ADR 0069)", () => {
  it("a view without the trashed rows; a reader of one key re-runs when that row is trashed or restored", () => {
    const s = goalStore();
    for (const g of [goal("a"), goal("b"), goal("x", { deletedAt: ts(1), trashBatchId: "B" })]) {
      s.applyConfirmed(g, g.id);
      s.recompute(g.id, []);
    }
    const live = new LiveRows(s.visible);
    expect([...live.keys()].sort()).toEqual(["a", "b"]);
    expect(live.size).toBe(2);
    expect(live.has("x")).toBe(false);
    const seen: string[] = [];
    live.forEach((g, id, map) => seen.push(`${id}:${g.id}:${map === live}`));
    expect(seen.sort()).toEqual(["a:a:true", "b:b:true"]);

    const reads: (string | undefined)[] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        reads.push(live.get("a")?.id);
      });
    });
    flushSync();
    const trash = mut("018f0000-0000-7000-8000-000000000001", Op.DELETE, "a", { entity: EntityKind.GOAL, trashBatchId: "T" });
    s.recompute("a", [trash]);
    flushSync();
    s.recompute("a", []);
    flushSync();
    expect(reads).toEqual(["a", undefined, "a"]);
    expect([...live.values()].map((g) => g.id).sort()).toEqual(["a", "b"]);
    stop();
  });
});
