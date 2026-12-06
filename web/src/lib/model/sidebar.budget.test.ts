import { flushSync } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { uuidv7 } from "../core/id";
import { EntityKind, ListKind, Op, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { fromBacklog, toBacklog } from "./backlog";
import { sidebarRows, type GroupBy } from "./sidebar";
import { createSidebarRows } from "./sidebar.svelte";
import { observe } from "../../../test/reactive.svelte";
import { makeEnv, type Env } from "../../../test/sync-harness";
import { cover, list, mut, tag, task, taskTag } from "../../../test/sync-fixtures";

// Budgets of M2b spec §8.2 (re-scoped by the controller: 4 ms is about an interaction, the cold
// build of 9k rows happens once at start-up), extended by M2c spec §10.2. Real engine, real timers;
// the numbers are printed so they can be reported. 200 lists (3 deep), 10 000 tasks of which 2 000
// are subtasks (500 of them two levels down), 50 tags on two thirds of the top-level tasks,
// nothing collapsed; each of the three modes.
//  (a) cold `sidebarRows` <= 25 ms p95 (the pure reference);
//  (a') the first reactive build (`createSidebarRows` observed, first flush) <= 25 ms p95;
//  (b) `createSidebarRows` warmed up: one task changes (a title or a completion toggle), then
//      `.rows` is read <= 4 ms p95, mutate and flush included.
// M5a spec §11.2 adds the backlog mode over the same store with 2 019 backlog tasks (1 594
// top-level ones and their subtrees): (a) and (a') <= 25 ms p95, one change (a `b` in or out, a
// completion with its linger) <= 4 ms p95; the lists-mode figures above are unchanged.
// Task cover spec §11.2: one top-level task in eight carries a cover (20 distinct photos), so every figure above is read
// with covered tasks in the store (the tasks are the same objects the rows are built from; the photo itself is CSS).
let env: Env | undefined;
const teardown: (() => void)[] = [];
afterEach(async () => {
  for (const f of teardown.splice(0)) f();
  await env?.engine.stop();
  env = undefined;
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(cond: () => boolean) {
  for (let i = 0; i < 2000 && !cond(); i++) await sleep(1);
  if (!cond()) throw new Error("timed out");
}

const pad = (n: number, w: number) => String(n).padStart(w, "0");
const LISTS = 200;
const TASKS = 10_000;
const SUBTASKS = 2_000;
const TAGS = 50;
const ALL_DAY = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };

/** Top-level tasks put in the backlog by `seed(true)` (~1 600, spread over 180 lists), with their subtrees (A9): 2 019 in all. */
const inBacklog = (i: number) => (i % 7 === 3 || i % 7 === 5) && i < 6200;

function seed(backlog = false) {
  const lists = [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" })];
  // 199 custom lists: 40 top level, 80 under them, 79 under those (3 deep)
  for (let i = 0; i < LISTS - 1; i++) {
    const parentId = i < 40 ? "" : i < 120 ? `l${pad((i - 40) % 40, 3)}` : `l${pad(40 + ((i - 120) % 80), 3)}`;
    lists.push(list(`l${pad(i, 3)}`, { parentId, sortKey: `a${pad(i, 3)}`, color: "blue" }));
  }
  const ids = lists.map((l) => l.id);
  const top = TASKS - SUBTASKS;
  const tasks = Array.from({ length: top }, (_, i) =>
    task(`t${pad(i, 5)}`, {
      listId: ids[i % ids.length]!,
      title: `task ${i}`,
      sortKey: `a${pad(i, 5)}`,
      priority: i % 4,
      status: i % 10 === 0 ? TaskStatus.DONE : backlog && inBacklog(i) ? TaskStatus.BACKLOG : TaskStatus.TODO,
      ...(i % 3 === 2 ? ALL_DAY : {}), // a third of the top-level tasks are on the calendar ("hide scheduled" only)
      // one in eight covered, 20 distinct photos (task cover spec §11.2)
      ...(i % 8 === 0 ? { cover: cover({ ref: `https://images.unsplash.com/fixture-${(i / 8) % 6}?ixid=p${(i / 8) % 20}`, photoId: `p${(i / 8) % 20}` }) } : {}),
    }),
  );
  // 1 500 children of open top-level tasks (indexes 1, 6, 11, …), then 500 grandchildren under them.
  for (let j = 0; j < SUBTASKS; j++) {
    const parent = j < 1500 ? tasks[j * 5 + 1]! : tasks[top + j - 1500]!;
    tasks.push(
      task(`s${pad(j, 5)}`, {
        listId: parent.listId,
        parentTaskId: parent.id,
        title: `subtask ${j}`,
        sortKey: `a${pad(j, 5)}`,
        priority: j % 4,
        ...(j % 5 === 2 ? ALL_DAY : {}),
        status: j % 7 === 0 ? TaskStatus.DONE : parent.status === TaskStatus.BACKLOG ? TaskStatus.BACKLOG : TaskStatus.TODO,
      }),
    );
  }
  const tags = Array.from({ length: TAGS }, (_, k) => tag(`g${pad(k, 2)}`, { name: `tag ${pad(k, 2)}` }));
  const taskTags: ReturnType<typeof taskTag>[] = [];
  for (let i = 0; i < top; i++) {
    if (i % 3 !== 0) taskTags.push(taskTag(`t${pad(i, 5)}`, `g${pad(i % TAGS, 2)}`));
    if (i % 5 === 0) taskTags.push(taskTag(`t${pad(i, 5)}`, `g${pad((i + 7) % TAGS, 2)}`));
  }
  return { lists, tasks, tags, taskTags };
}

const percentiles = (times: number[]) => {
  times.sort((a, b) => a - b);
  return { p50: times[Math.floor(times.length / 2)]!, p95: times[Math.floor(times.length * 0.95)]!, max: times.at(-1)! };
};

async function seeded(backlog = false) {
  env = makeEnv();
  const { lists, tasks, tags, taskTags } = seed(backlog);
  env.srv.snapshot = { syncId: 5n, lists, tasks, tags, taskTags };
  await env.engine.start();
  await until(
    () =>
      env!.engine.tasks.size === TASKS &&
      env!.engine.lists.size === LISTS &&
      env!.engine.tags.size === TAGS &&
      env!.engine.taskTags.size === taskTags.length,
  );
  return env.engine;
}

describe.each(["list", "priority", "tag"] as const satisfies readonly GroupBy[])("sidebar rows, %s mode", (groupBy) => {
  it("(a) cold sidebarRows with 200 lists, 10k tasks (2k subtasks) and 50 tags <= 25 ms p95 (50 runs)", async () => {
    const engine = await seeded();
    const opts = { groupBy, collapsed: new Set<string>(), doneOpen: new Set<string>(), lingering: new Set<string>() };
    for (let i = 0; i < 5; i++) sidebarRows(engine, opts); // warm up
    const times: number[] = [];
    let n = 0;
    for (let i = 0; i < 50; i++) {
      const t0 = performance.now();
      n = sidebarRows(engine, opts).length;
      times.push(performance.now() - t0);
    }
    const { p50, p95, max } = percentiles(times);
    console.log(`[budget] sidebarRows cold ${groupBy} (${n} rows): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(n).toBeGreaterThan(LISTS);
    expect(p95).toBeLessThanOrEqual(25);
  });

  it("(a') first reactive build (createSidebarRows observed, first flush) <= 25 ms p95 (40 runs)", async () => {
    // What the app pays at start-up and on a switch of mode: the component's first read, with
    // every memo created. (a) is the pure reference.
    const engine = await seeded();
    const sets = { collapsed: new SvelteSet<string>(), doneOpen: new SvelteSet<string>(), lingering: new SvelteSet<string>() };
    const times: number[] = [];
    let n = 0;
    setFlagsFromString("--expose_gc");
    const gc = runInNewContext("gc") as () => void;
    for (let i = 0; i < 45; i++) {
      gc();
      const t0 = performance.now();
      const sr = createSidebarRows(engine, () => ({ groupBy, ...sets }));
      const stop = observe(() => sr.rows);
      flushSync();
      n = sr.rows.length;
      const t = performance.now() - t0;
      stop();
      sr.dispose(); // not timed: the app disposes on unmount
      if (i >= 5) times.push(t); // the first 5 warm up
    }
    const { p50, p95, max } = percentiles(times);
    console.log(`[budget] createSidebarRows first build ${groupBy} (${n} rows): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(n).toBeGreaterThan(LISTS);
    expect(p95).toBeLessThanOrEqual(25);
  });

  it("(b) one change then the rows via createSidebarRows <= 4 ms p95 (120 runs)", async () => {
    const engine = await seeded();
    const sets = { collapsed: new SvelteSet<string>(), doneOpen: new SvelteSet<string>(), lingering: new SvelteSet<string>() };
    const sr = createSidebarRows(engine, () => ({ groupBy, ...sets }));
    teardown.push(sr.dispose, observe(() => sr.rows));
    flushSync();
    const ids = [...engine.tasks.keys()];
    for (let i = 0; i < 10; i++) engine.mutate([mut(uuidv7(), Op.UPDATE, ids[i]!, { task: { title: `warm ${i}` }, paths: ["title"] })]);
    flushSync();
    // A cycle of four interactions: a title edit; a completion as the UI does it (the status change
    // and its id joining `lingering`); another title edit; the end of the linger (`lingering` loses
    // the id). `byStep[k]` collects step k.
    const byStep: number[][] = [[], [], [], []];
    let n = 0;
    let completing = "";
    for (let i = 0; i < 120; i++) {
      const step = i % 4;
      const t0 = performance.now();
      if (step === 1) {
        completing = ids.find((_, j) => j >= (i * 47 + 3) % ids.length && engine.tasks.get(ids[j]!)!.status === TaskStatus.TODO)!;
        engine.mutate([mut(uuidv7(), Op.UPDATE, completing, { task: { status: TaskStatus.DONE }, paths: ["status"] })]);
        sets.lingering.add(completing);
      } else if (step === 3) {
        sets.lingering.delete(completing);
      } else {
        const id = ids[(i * 47 + 3) % ids.length]!;
        engine.mutate([mut(uuidv7(), Op.UPDATE, id, { task: { title: `edit ${i}` }, paths: ["title"] })]);
      }
      flushSync();
      n = sr.rows.length;
      byStep[step]!.push(performance.now() - t0);
    }
    const all = percentiles(byStep.flat());
    const [title, complete, , lingerEnd] = byStep.map((t) => percentiles(t)) as ReturnType<typeof percentiles>[];
    console.log(
      `[budget] createSidebarRows ${groupBy} one change (${n} rows): p50=${all.p50.toFixed(3)} ms p95=${all.p95.toFixed(3)} ms max=${all.max.toFixed(3)} ms` +
        ` (title p95=${title!.p95.toFixed(3)}, completion+linger p95=${complete!.p95.toFixed(3)}, linger end p95=${lingerEnd!.p95.toFixed(3)})`,
    );
    expect(all.p95).toBeLessThanOrEqual(4);
    expect(complete!.p95).toBeLessThanOrEqual(4);
    expect(lingerEnd!.p95).toBeLessThanOrEqual(4);
  });

  it("(c) collapsing a list, opening Completed or a lingering id alone <= 4 ms p95", async () => {
    const engine = await seeded();
    const sets = { collapsed: new SvelteSet<string>(), doneOpen: new SvelteSet<string>(), lingering: new SvelteSet<string>() };
    const sr = createSidebarRows(engine, () => ({ groupBy, ...sets }));
    teardown.push(sr.dispose, observe(() => sr.rows));
    flushSync();
    const measure = (toggle: (i: number) => void) => {
      const times: number[] = [];
      for (let i = 0; i < 60; i++) {
        const t0 = performance.now();
        toggle(i);
        flushSync();
        void sr.rows.length;
        times.push(performance.now() - t0);
      }
      return percentiles(times);
    };
    const flip = (set: SvelteSet<string>, id: string, i: number) => (i % 2 === 0 ? set.add(id) : set.delete(id));
    const key = (i: number) => (groupBy === "list" ? `l${pad(i % 40, 3)}` : groupBy === "priority" ? `p${i % 4}` : `t:g${pad(i % TAGS, 2)}`);
    const collapse = measure((i) => flip(sets.collapsed, key(i - (i % 2)), i));
    // A task with children (List mode; the other modes ignore task ids).
    const collapseTask = measure((i) => flip(sets.collapsed, `t${pad(5 * (i - (i % 2)) + 1, 5)}`, i));
    const doneOpen = measure((i) => flip(sets.doneOpen, `l${pad(5, 3)}`, i));
    const lingering = measure((i) => flip(sets.lingering, `t${pad(10 * Math.floor(i / 2), 5)}`, i));
    console.log(
      `[budget] createSidebarRows ${groupBy} toggles: collapse p95=${collapse.p95.toFixed(3)} ms, collapse task p95=${collapseTask.p95.toFixed(3)} ms, done open p95=${doneOpen.p95.toFixed(3)} ms, lingering id p95=${lingering.p95.toFixed(3)} ms`,
    );
    expect(collapse.p95).toBeLessThanOrEqual(4);
    expect(collapseTask.p95).toBeLessThanOrEqual(4);
    expect(doneOpen.p95).toBeLessThanOrEqual(4);
    expect(lingering.p95).toBeLessThanOrEqual(4);
  });

  it("(d) adding or removing a tag of a task <= 4 ms p95 (60 runs)", async () => {
    const engine = await seeded();
    const sets = { collapsed: new SvelteSet<string>(), doneOpen: new SvelteSet<string>(), lingering: new SvelteSet<string>() };
    const sr = createSidebarRows(engine, () => ({ groupBy, ...sets }));
    teardown.push(sr.dispose, observe(() => sr.rows));
    flushSync();
    const times: number[] = [];
    for (let i = 0; i < 60; i++) {
      // Top-level tasks without tags (index % 3 === 0, not % 5) get tag g49 and lose it again.
      const k = 3 * (1 + 2 * Math.floor(i / 2)) + 3;
      const taskId = `t${pad(k % 5 === 0 ? k + 3 : k, 5)}`;
      const linkId = `${taskId}:g49`;
      const t0 = performance.now();
      if (i % 2 === 0) engine.mutate([mut(uuidv7(), Op.CREATE, linkId, { taskTag: { taskId, tagId: "g49" } })]);
      else engine.mutate([mut(uuidv7(), Op.PURGE, linkId, { entity: EntityKind.TASK_TAG })]);
      flushSync();
      void sr.rows.length;
      times.push(performance.now() - t0);
    }
    const { p50, p95, max } = percentiles(times);
    console.log(`[budget] createSidebarRows ${groupBy} tag add/remove: p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(p95).toBeLessThanOrEqual(4);
  });
});

// "Hide scheduled" (on by default) over the same store, a third of the top-level tasks and a fifth of
// the subtasks scheduled: the filter is one extra pass per list (`hiddenIds`) and one field read per task.
describe.each(["list", "priority", "tag"] as const satisfies readonly GroupBy[])("sidebar rows, hide scheduled, %s mode", (groupBy) => {
  it("(a) cold sidebarRows <= 25 ms p95 (50 runs)", async () => {
    const engine = await seeded();
    const opts = { groupBy, collapsed: new Set<string>(), doneOpen: new Set<string>(), lingering: new Set<string>(), hideScheduled: true };
    for (let i = 0; i < 5; i++) sidebarRows(engine, opts);
    const times: number[] = [];
    let n = 0;
    for (let i = 0; i < 50; i++) {
      const t0 = performance.now();
      n = sidebarRows(engine, opts).length;
      times.push(performance.now() - t0);
    }
    const { p50, p95, max } = percentiles(times);
    console.log(`[budget] sidebarRows cold hide scheduled ${groupBy} (${n} rows): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(n).toBeGreaterThan(LISTS);
    expect(p95).toBeLessThanOrEqual(25);
  });

  it("(a') first reactive build <= 25 ms p95 (40 runs)", async () => {
    const engine = await seeded();
    const sets = { collapsed: new SvelteSet<string>(), doneOpen: new SvelteSet<string>(), lingering: new SvelteSet<string>() };
    const times: number[] = [];
    setFlagsFromString("--expose_gc");
    const gc = runInNewContext("gc") as () => void;
    for (let i = 0; i < 45; i++) {
      gc();
      const t0 = performance.now();
      const sr = createSidebarRows(engine, () => ({ groupBy, ...sets, hideScheduled: true }));
      const stop = observe(() => sr.rows);
      flushSync();
      void sr.rows.length;
      const t = performance.now() - t0;
      stop();
      sr.dispose();
      if (i >= 5) times.push(t);
    }
    const { p50, p95, max } = percentiles(times);
    console.log(`[budget] createSidebarRows first build hide scheduled ${groupBy}: p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(p95).toBeLessThanOrEqual(25);
  });

  it("(b) scheduling and unscheduling a task, then the rows <= 4 ms p95 (60 runs)", async () => {
    const engine = await seeded();
    const sets = { collapsed: new SvelteSet<string>(), doneOpen: new SvelteSet<string>(), lingering: new SvelteSet<string>() };
    const sr = createSidebarRows(engine, () => ({ groupBy, ...sets, hideScheduled: true }));
    teardown.push(sr.dispose, observe(() => sr.rows));
    flushSync();
    const day = ["schedule_kind", "start_date", "end_date"];
    const times: number[] = [];
    for (let i = 0; i < 60; i++) {
      const id = `t${pad(3 * (2 * Math.floor(i / 2) + 1) + 1, 5)}`; // top-level tasks that start unscheduled (index % 3 === 1), each scheduled then cleared
      const fields = i % 2 === 0 ? ALL_DAY : { scheduleKind: ScheduleKind.NONE };
      const t0 = performance.now();
      engine.mutate([mut(uuidv7(), Op.UPDATE, id, { task: fields, paths: i % 2 === 0 ? day : ["schedule_kind"] })]);
      flushSync();
      void sr.rows.length;
      times.push(performance.now() - t0);
    }
    const { p50, p95, max } = percentiles(times);
    console.log(`[budget] createSidebarRows hide scheduled ${groupBy} schedule/unschedule: p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(p95).toBeLessThanOrEqual(4);
  });
});

describe.each(["list", "priority", "tag"] as const satisfies readonly GroupBy[])("sidebar rows, backlog mode, %s grouping", (groupBy) => {
  it("(a) cold sidebarRows with 10k tasks (~2k backlog) <= 25 ms p95 (50 runs)", async () => {
    const engine = await seeded(true);
    let backlog = 0;
    for (const t of engine.tasks.values()) if (t.status === TaskStatus.BACKLOG) backlog++;
    expect(backlog).toBe(2019);
    const opts = { groupBy, mode: "backlog" as const, collapsed: new Set<string>(), doneOpen: new Set<string>(), lingering: new Set<string>() };
    for (let i = 0; i < 5; i++) sidebarRows(engine, opts); // warm up
    const times: number[] = [];
    let n = 0;
    for (let i = 0; i < 50; i++) {
      const t0 = performance.now();
      n = sidebarRows(engine, opts).length;
      times.push(performance.now() - t0);
    }
    const { p50, p95, max } = percentiles(times);
    console.log(`[budget] sidebarRows cold backlog ${groupBy} (${n} rows, ${backlog} backlog): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(n).toBeGreaterThan(1600);
    expect(p95).toBeLessThanOrEqual(25);
  });

  it("(a') first reactive build in backlog mode (createSidebarRows observed, first flush) <= 25 ms p95 (40 runs)", async () => {
    const engine = await seeded(true);
    const sets = { collapsed: new SvelteSet<string>(), doneOpen: new SvelteSet<string>(), lingering: new SvelteSet<string>() };
    const times: number[] = [];
    let n = 0;
    setFlagsFromString("--expose_gc");
    const gc = runInNewContext("gc") as () => void;
    for (let i = 0; i < 45; i++) {
      gc();
      const t0 = performance.now();
      const sr = createSidebarRows(engine, () => ({ groupBy, mode: "backlog" as const, ...sets }));
      const stop = observe(() => sr.rows);
      flushSync();
      n = sr.rows.length;
      const t = performance.now() - t0;
      stop();
      sr.dispose();
      if (i >= 5) times.push(t);
    }
    const { p50, p95, max } = percentiles(times);
    console.log(`[budget] createSidebarRows first build backlog ${groupBy} (${n} rows): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(n).toBeGreaterThan(1600);
    expect(p95).toBeLessThanOrEqual(25);
  });

  it("(b) one change in backlog mode (a `b` in or out, a completion with its linger) <= 4 ms p95 (120 runs)", async () => {
    const engine = await seeded(true);
    const sets = { collapsed: new SvelteSet<string>(), doneOpen: new SvelteSet<string>(), lingering: new SvelteSet<string>() };
    const sr = createSidebarRows(engine, () => ({ groupBy, mode: "backlog" as const, ...sets }));
    teardown.push(sr.dispose, observe(() => sr.rows));
    flushSync();
    const run = (ms: ReturnType<typeof toBacklog>) => {
      for (const m of ms) m.clientMutId = uuidv7();
      engine.mutate(ms);
    };
    // A cycle of four interactions on one top-level to-do task with subtasks (indexes 1, 6, 11, …
    // not in the backlog): `b` (the task and its subtree go in); a completion of a backlog task as
    // the UI does it (status and `lingering`); the end of the linger; `b` out again.
    const movers = Array.from({ length: 1500 }, (_, j) => `t${pad(j * 5 + 1, 5)}`).filter((id) => engine.tasks.get(id)!.status === TaskStatus.TODO);
    const backlogTop = [...engine.tasks.values()].filter((t) => t.status === TaskStatus.BACKLOG && !t.parentTaskId).map((t) => t.id);
    const byStep: number[][] = [[], [], [], []];
    let n = 0;
    let mover = "";
    let completing = "";
    for (let i = 0; i < 120; i++) {
      const step = i % 4;
      const t0 = performance.now();
      if (step === 0) {
        mover = movers[(i * 13) % movers.length]!;
        run(toBacklog(engine, engine.tasks.get(mover)!));
      } else if (step === 1) {
        completing = backlogTop[(i * 7) % backlogTop.length]!;
        engine.mutate([mut(uuidv7(), Op.UPDATE, completing, { task: { status: TaskStatus.DONE }, paths: ["status"] })]);
        sets.lingering.add(completing);
      } else if (step === 2) {
        sets.lingering.delete(completing);
      } else {
        run(fromBacklog(engine, engine.tasks.get(mover)!));
      }
      flushSync();
      n = sr.rows.length;
      byStep[step]!.push(performance.now() - t0);
      if (step === 3) {
        // Not timed: the completed task goes back to the backlog for the next cycle.
        engine.mutate([mut(uuidv7(), Op.UPDATE, completing, { task: { status: TaskStatus.BACKLOG }, paths: ["status"] })]);
        flushSync();
      }
    }
    const all = percentiles(byStep.flat());
    const [into, complete, lingerEnd, out] = byStep.map((t) => percentiles(t)) as ReturnType<typeof percentiles>[];
    console.log(
      `[budget] createSidebarRows backlog ${groupBy} one change (${n} rows): p50=${all.p50.toFixed(3)} ms p95=${all.p95.toFixed(3)} ms max=${all.max.toFixed(3)} ms` +
        ` (b in p95=${into!.p95.toFixed(3)}, completion+linger p95=${complete!.p95.toFixed(3)}, linger end p95=${lingerEnd!.p95.toFixed(3)}, b out p95=${out!.p95.toFixed(3)})`,
    );
    expect(all.p95).toBeLessThanOrEqual(4);
    expect(into!.p95).toBeLessThanOrEqual(4);
    expect(complete!.p95).toBeLessThanOrEqual(4);
    expect(out!.p95).toBeLessThanOrEqual(4);
  });
});
