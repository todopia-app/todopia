import { jsWork } from "../../../test/js-work";
import { flushSync } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import { afterEach, describe, expect, it } from "vitest";
import { uuidv7 } from "../core/id";
import { EntityKind, ListKind, Op, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import type { SyncEngine } from "../sync";
import { fromBacklog, toBacklog } from "./backlog";
import { sidebarRows, type GroupBy, type Row } from "./sidebar";
import { createSidebarRows } from "./sidebar.svelte";
import { observe } from "../../../test/reactive.svelte";
import { localEngine } from "../../../test/sync-harness";
import { cover, list, mut, tag, task, taskTag } from "../../../test/sync-fixtures";

// What the sidebar's rows cost: 200 lists (3 deep), a fifth of the tasks subtasks (a quarter of them two levels down), 50
// tags on two thirds of the top-level tasks, one task in eight with a cover, nothing collapsed; in each grouping. A build
// reads every task; one change must not.
let engine: SyncEngine | undefined;
const teardown: (() => void)[] = [];
async function stop() {
  for (const f of teardown.splice(0)) f();
  await engine?.stop();
  engine = undefined;
}
afterEach(stop);

const pad = (n: number, w: number) => String(n).padStart(w, "0");
const LISTS = 200;
const TAGS = 50;
const ALL_DAY = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };

/** Top-level tasks put in the backlog by a backlog seed, with their subtrees (A9). */
const inBacklog = (i: number) => (i % 7 === 3 || i % 7 === 5) && i < 6200;

function seed(total: number, backlog: boolean) {
  const subtasks = total / 5;
  const lists = [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" })];
  // 199 custom lists: 40 top level, 80 under them, 79 under those (3 deep)
  for (let i = 0; i < LISTS - 1; i++) {
    const parentId = i < 40 ? "" : i < 120 ? `l${pad((i - 40) % 40, 3)}` : `l${pad(40 + ((i - 120) % 80), 3)}`;
    lists.push(list(`l${pad(i, 3)}`, { parentId, sortKey: `a${pad(i, 3)}`, color: "blue" }));
  }
  const ids = lists.map((l) => l.id);
  const top = total - subtasks;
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
  // Children of open top-level tasks (indexes 1, 6, 11, …), then a third as many grandchildren under them.
  for (let j = 0; j < subtasks; j++) {
    const parent = j < (subtasks * 3) / 4 ? tasks[j * 5 + 1]! : tasks[top + j - (subtasks * 3) / 4]!;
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

async function seeded(total: number, backlog = false): Promise<SyncEngine> {
  await stop();
  engine = await localEngine(seed(total, backlog));
  expect(engine.tasks.size).toBe(total);
  return engine;
}

type Options = { hideScheduled?: boolean; mode?: "backlog" };

/** The rows as the component holds them: observed, built, and warmed by one change. */
function live(e: SyncEngine, groupBy: GroupBy, over: Options = {}) {
  const sets = { collapsed: new SvelteSet<string>(), doneOpen: new SvelteSet<string>(), lingering: new SvelteSet<string>() };
  const sr = createSidebarRows(e, () => ({ groupBy, ...sets, ...over }));
  teardown.push(observe(() => sr.rows), sr.dispose);
  const build = jsWork(() => flushSync());
  const edit = (id: string, title: string) => e.mutate([mut(uuidv7(), Op.UPDATE, id, { task: { title }, paths: ["title"] })]);
  edit("t00002", "warm");
  flushSync();
  const change = (run: () => void): number =>
    jsWork(() => {
      run();
      flushSync();
      void sr.rows.length;
    });
  return { sets, build, change, edit, rows: (): readonly Row[] => sr.rows };
}

const MODES = ["list", "priority", "tag"] as const satisfies readonly GroupBy[];
/** The steps a change may take per task there is: it walks the tree of rows again, and a rebuild of them takes 18 to 35. */
const CHANGE = 6.5;
const none = () => ({ collapsed: new Set<string>(), doneOpen: new Set<string>(), lingering: new Set<string>() });

describe.each(MODES)("the sidebar's work, %s grouping", (groupBy) => {
  it.each([
    ["the lists", {}],
    ["with the scheduled tasks hidden", { hideScheduled: true }],
    ["the backlog", { mode: "backlog" }],
  ] as const)("a build passes each task a few times: %s", async (_, over) => {
    const e = await seeded(2000, "mode" in over);
    const rows = () => sidebarRows(e, { groupBy, ...none(), ...over });
    expect(rows().length).toBeGreaterThan(LISTS);
    expect.soft(jsWork(rows) / 2000, "a task, plain").toBeLessThanOrEqual(40);
    expect.soft(live(e, groupBy, over).build / 2000, "a task, the first reactive build").toBeLessThanOrEqual(42);
  });

  it("one change does not build the other tasks' rows again", async () => {
    const steps = async (total: number): Promise<Record<string, number>> => {
      const e = await seeded(total);
      const { sets, change, edit } = live(e, groupBy);
      const key = groupBy === "list" ? "l005" : groupBy === "priority" ? "p1" : "t:g05";
      return {
        title: change(() => edit("t00011", "edited")),
        completion: change(() => {
          e.mutate([mut(uuidv7(), Op.UPDATE, "t00013", { task: { status: TaskStatus.DONE }, paths: ["status"] })]);
          sets.lingering.add("t00013");
        }),
        "linger end": change(() => sets.lingering.delete("t00013")),
        collapse: change(() => sets.collapsed.add(key)),
        "collapse a task": change(() => sets.collapsed.add("t00001")),
        "open Completed": change(() => sets.doneOpen.add("l005")),
        "tag on": change(() => e.mutate([mut(uuidv7(), Op.CREATE, "t00009:g49", { taskTag: { taskId: "t00009", tagId: "g49" } })])),
        "tag off": change(() => e.mutate([mut(uuidv7(), Op.PURGE, "t00009:g49", { entity: EntityKind.TASK_TAG })])),
      };
    };
    const work = await steps(6000);
    expect.soft(work.title, "a title is read by its row alone").toBeLessThanOrEqual(550);
    for (const [step, n] of Object.entries(work)) expect.soft(n / 6000, `${step}, a task`).toBeLessThanOrEqual(CHANGE);
  });

  it("scheduling a task out of the lists, and a task in and out of the backlog, do not either", async () => {
    const steps = async (total: number): Promise<Record<string, number>> => {
      const e = await seeded(total);
      const hidden = live(e, groupBy, { hideScheduled: true });
      const out = hidden.change(() => e.mutate([mut(uuidv7(), Op.UPDATE, "t00004", { task: ALL_DAY, paths: ["schedule_kind", "start_date", "end_date"] })]));
      const back = hidden.change(() => e.mutate([mut(uuidv7(), Op.UPDATE, "t00004", { task: { scheduleKind: ScheduleKind.NONE }, paths: ["schedule_kind"] })]));
      const b = await seeded(total, true);
      const backlog = live(b, groupBy, { mode: "backlog" });
      const run = (ms: ReturnType<typeof toBacklog>) => {
        for (const m of ms) m.clientMutId = uuidv7();
        b.mutate(ms);
      };
      return {
        scheduled: out,
        unscheduled: back,
        "into the backlog": backlog.change(() => run(toBacklog(b, b.tasks.get("t00001")!))),
        "out of it": backlog.change(() => run(fromBacklog(b, b.tasks.get("t00001")!))),
      };
    };
    for (const [step, n] of Object.entries(await steps(6000))) expect.soft(n / 6000, `${step}, a task`).toBeLessThanOrEqual(CHANGE);
  });
});
