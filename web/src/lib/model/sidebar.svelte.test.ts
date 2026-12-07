import { flushSync } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import { afterEach, describe, expect, it } from "vitest";
import { uuidv7 } from "../core/id";
import { EntityKind, ListKind, Op, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { createSidebarRows } from "./sidebar.svelte";
import { sidebarRows, type GroupBy, type SidebarRowsOptions } from "./sidebar";
import { observe } from "../../../test/reactive.svelte";
import { makeEnv, type Env } from "../../../test/sync-harness";
import { fakeEngine } from "../../../test/commands-fixtures";
import { list, mut, tag, task, taskTag, ts } from "../../../test/sync-fixtures";

let env: Env | undefined;
let stop: (() => void) | undefined;
let dispose: (() => void) | undefined;
afterEach(async () => {
  stop?.();
  dispose?.();
  stop = dispose = undefined;
  await env?.engine.stop();
  env = undefined;
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(cond: () => boolean) {
  for (let i = 0; i < 2000 && !cond(); i++) await sleep(1);
  if (!cond()) throw new Error("timed out");
}

const taskUpdate = (id: string, fields: Parameters<typeof task>[1], paths: string[]) =>
  mut(uuidv7(), Op.UPDATE, id, { task: fields, paths });
const listUpdate = (id: string, fields: Parameters<typeof list>[1], paths: string[]) =>
  mut(uuidv7(), Op.UPDATE, id, { list: fields, paths });

describe("createSidebarRows", () => {
  it("equals sidebarRows in every mode after a scripted sequence of changes", async () => {
    env = makeEnv();
    env.srv.snapshot = {
      syncId: 5n,
      lists: [
        list("inbox", { kind: ListKind.INBOX, sortKey: "a0" }),
        list("work", { sortKey: "b", color: "red" }),
        list("deep", { parentId: "work", sortKey: "a" }),
        list("home", { sortKey: "c" }),
      ],
      tasks: [
        task("t1", { listId: "inbox", sortKey: "a", priority: 3, status: TaskStatus.TODO }),
        task("t2", { listId: "work", sortKey: "a", priority: 2, status: TaskStatus.TODO }),
        task("t3", { listId: "work", sortKey: "b", priority: 3, status: TaskStatus.TODO }),
        task("t4", { listId: "deep", sortKey: "a", priority: 3, status: TaskStatus.TODO }),
        task("t5", { listId: "home", sortKey: "a", status: TaskStatus.DONE }),
        task("t6", { listId: "home", sortKey: "b", status: TaskStatus.TODO }),
        task("t7", { listId: "work", sortKey: "a", parentTaskId: "t2", status: TaskStatus.TODO }),
        task("t8", { listId: "work", sortKey: "a", parentTaskId: "t7", status: TaskStatus.TODO }),
      ],
      tags: [tag("g1", { name: "work" }), tag("g2", { name: "home" })],
      taskTags: [taskTag("t1", "g1"), taskTag("t3", "g2"), taskTag("t3", "g1")],
    };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 8 && env!.engine.lists.size === 4 && env!.engine.taskTags.size === 3);
    const engine = env.engine;

    const collapsed = new SvelteSet<string>();
    const doneOpen = new SvelteSet<string>();
    const lingering = new SvelteSet<string>();
    // `$state` so the input closure re-runs when the script changes them
    const view = $state<{ groupBy: GroupBy; draft: SidebarRowsOptions["draft"]; hideScheduled: boolean; hideCompleted: boolean; hideNotes: boolean }>({
      groupBy: "list",
      draft: undefined,
      hideScheduled: false,
      hideCompleted: false,
      hideNotes: false,
    });
    const input = (): SidebarRowsOptions => ({ groupBy: view.groupBy, collapsed, doneOpen, lingering, draft: view.draft, hideScheduled: view.hideScheduled, hideCompleted: view.hideCompleted, hideNotes: view.hideNotes });
    const sr = createSidebarRows(engine, input);
    dispose = sr.dispose;
    let seen: unknown;
    stop = observe(() => (seen = sr.rows));
    flushSync();

    // The mode the check ends in rotates, so each mode's sections are asserted both after being
    // mutated while observed and after being mutated while unobserved.
    const ALL = ["list", "priority", "tag"] as const;
    let calls = 0;
    const check = (what: string) => {
      flushSync();
      const k = calls++ % ALL.length;
      const modes = [...ALL.slice(k), ...ALL.slice(0, k)];
      for (const mode of modes) {
        view.groupBy = mode;
        flushSync();
        expect(sr.rows, `${what} (${mode})`).toEqual(sidebarRows(engine, input()));
        expect(seen).toBe(sr.rows);
      }
    };

    check("initial");
    engine.mutate([taskUpdate("t2", { title: "renamed" }, ["title"])]);
    check("rename");
    engine.mutate([taskUpdate("t2", { status: TaskStatus.DONE }, ["status"])]);
    lingering.add("t2");
    check("complete (lingering)");
    lingering.delete("t2");
    check("linger over");
    engine.mutate([taskUpdate("t3", { listId: "home", sortKey: "c" }, ["list_id", "sort_key"])]);
    check("move between lists");
    collapsed.add("work");
    check("collapse list");
    collapsed.add("p3");
    check("collapse group");
    collapsed.delete("p3");
    doneOpen.add("home");
    doneOpen.add("work");
    check("open done");
    view.hideCompleted = true;
    check("hide completed");
    view.groupBy = "list";
    flushSync();
    expect(sr.rows.some((r) => r.kind === "done-toggle")).toBe(false);
    view.hideCompleted = false;
    check("show completed");
    view.groupBy = "list";
    flushSync();
    expect(sr.rows.some((r) => r.kind === "done-toggle")).toBe(true);
    engine.mutate([taskUpdate("t3", { status: TaskStatus.NOTE }, ["status"])]);
    check("a note");
    view.hideNotes = true;
    check("hide notes");
    view.groupBy = "list";
    flushSync();
    expect(sr.rows.some((r) => r.kind === "task" && r.id === "t3")).toBe(false);
    view.hideNotes = false;
    check("show notes");
    engine.mutate([taskUpdate("t3", { status: TaskStatus.TODO }, ["status"])]);
    check("a task again");
    engine.mutate([taskUpdate("t6", { priority: 1 }, ["priority"])]);
    check("priority change");
    engine.mutate([mut(uuidv7(), Op.CREATE, "fresh", { list: { name: "fresh", sortKey: "d", kind: ListKind.CUSTOM, color: "blue" } })]);
    check("add a list");
    view.draft = { list: { parentId: "deep" } };
    collapsed.delete("work");
    check("draft under a list");
    view.draft = { list: { parentId: null } };
    check("top-level draft");
    view.draft = { task: { by: "list", listId: "work" } };
    check("task draft in a list");
    view.draft = { task: { by: "priority", priority: 3 } };
    check("task draft in a priority group");
    view.draft = { task: { by: "tag", tagId: null } };
    check("task draft under No tags");
    view.draft = undefined;
    check("no draft");
    engine.mutate([listUpdate("work", { parentId: "home", sortKey: "a" }, ["parent_id", "sort_key"])]);
    check("move a list with children to another depth");
    engine.mutate([listUpdate("deep", { parentId: "home", sortKey: "a" }, ["parent_id", "sort_key"])]);
    check("move a list");
    engine.mutate([mut(uuidv7(), Op.DELETE, "home", { trashBatchId: "b1" })]);
    check("trash a list");
    engine.mutate([mut(uuidv7(), Op.DELETE, "t1", { trashBatchId: "b2" })]);
    check("trash a task");
    engine.mutate([listUpdate("work", { parentId: "", sortKey: "b" }, ["parent_id", "sort_key"])]);
    engine.mutate([taskUpdate("t2", { status: TaskStatus.TODO }, ["status"])]);
    check("reopen a parent with subtasks in a top-level list");
    engine.mutate([mut(uuidv7(), Op.CREATE, "t9", { task: { listId: "work", parentTaskId: "t7", sortKey: "b", status: TaskStatus.TODO } })]);
    check("add a subtask");
    collapsed.add("t7");
    check("collapse a task");
    collapsed.delete("t7");
    collapsed.add("t:g1");
    check("collapse a tag group");
    collapsed.delete("t:g1");
    engine.mutate([mut(uuidv7(), Op.CREATE, "t2:g2", { taskTag: { taskId: "t2", tagId: "g2" } })]);
    check("add a tag to a task");
    engine.mutate([mut(uuidv7(), Op.PURGE, "t3:g2", { entity: EntityKind.TASK_TAG })]);
    check("remove a tag from a task");
    engine.mutate([taskUpdate("t7", { status: TaskStatus.DONE }, ["status"])]);
    lingering.add("t7");
    check("complete a subtask (lingering)");
    engine.mutate([taskUpdate("t2", { status: TaskStatus.DONE }, ["status"]), taskUpdate("t9", { status: TaskStatus.DONE }, ["status"])]);
    lingering.add("t2");
    lingering.add("t9");
    check("complete a parent with its subtree (lingering)");
    lingering.clear();
    check("lingers over");
    engine.mutate([mut(uuidv7(), Op.DELETE, "g1", { entity: EntityKind.TAG, trashBatchId: "b3" })]);
    check("trash a tag");
    engine.mutate([mut(uuidv7(), Op.UPDATE, "g2", { tag: { name: "aaa" }, paths: ["name"] })]);
    check("rename a tag");
    engine.mutate([
      mut(uuidv7(), Op.CREATE, "g3", { tag: { name: "fresh", sortKey: "c" } }),
      mut(uuidv7(), Op.CREATE, "t6:g3", { taskTag: { taskId: "t6", tagId: "g3" } }),
    ]);
    check("create a tag with a link");
    engine.mutate([taskUpdate("t6", { listId: "inbox", sortKey: "z" }, ["list_id", "sort_key"])]);
    check("move a tagged task to another list");

    // "Hide scheduled": the filter on, a schedule set and cleared, the hierarchy rule, the linger.
    const allDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
    const day = ["schedule_kind", "start_date", "end_date"];
    view.hideScheduled = true;
    check("filter on");
    engine.mutate([taskUpdate("t3", allDay, day)]);
    check("schedule a task");
    engine.mutate([taskUpdate("t7", allDay, day)]);
    check("schedule a parent that has an unscheduled child");
    engine.mutate([taskUpdate("t9", allDay, day)]);
    check("schedule the last unscheduled child: the parent goes with it");
    engine.mutate([taskUpdate("t9", { scheduleKind: ScheduleKind.NONE }, ["schedule_kind"])]);
    check("clear a child's schedule: the parent comes back");
    engine.mutate([taskUpdate("t9", { status: TaskStatus.DONE }, ["status"])]);
    lingering.add("t9");
    check("complete the child that keeps its scheduled parent (lingering)");
    lingering.delete("t9");
    check("linger over: the parent goes");
    engine.mutate([taskUpdate("t3", { scheduleKind: ScheduleKind.NONE }, ["schedule_kind"])]);
    check("unschedule a task");
    view.hideScheduled = false;
    check("filter off");
  });

  it("a collapsed task keeps its row object across unrelated changes", async () => {
    env = makeEnv();
    env.srv.snapshot = {
      syncId: 5n,
      lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" }), list("b", { sortKey: "b" })],
      tasks: [
        task("p", { listId: "inbox", sortKey: "a", status: TaskStatus.TODO }),
        task("c", { listId: "inbox", sortKey: "a", parentTaskId: "p", status: TaskStatus.TODO }),
        task("o", { listId: "b", sortKey: "a", status: TaskStatus.TODO }),
      ],
    };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 3);
    const engine = env.engine;
    const none = new SvelteSet<string>();
    const collapsed = new SvelteSet<string>(["p"]);
    const sr = createSidebarRows(engine, () => ({ groupBy: "list", collapsed, doneOpen: none, lingering: none }));
    dispose = sr.dispose;
    stop = observe(() => sr.rows);
    flushSync();
    const before = sr.rows.find((r) => r.key === "t:p");
    expect(before).toMatchObject({ collapsed: true });
    expect(sr.rows.some((r) => r.key === "t:c")).toBe(false);

    const rowsBefore = sr.rows;
    engine.mutate([taskUpdate("o", { status: TaskStatus.DONE }, ["status"])]); // re-assembles the rows
    flushSync();
    expect(sr.rows).not.toBe(rowsBefore);
    expect(sr.rows.find((r) => r.key === "t:p")).toBe(before);
  });

  it("a link change reads only that link and re-derives only the lists it touched (Tag mode)", async () => {
    env = makeEnv();
    env.srv.snapshot = {
      syncId: 5n,
      lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" }), list("a", { sortKey: "b" }), list("b", { sortKey: "c" })],
      tasks: [
        task("t1", { listId: "a", status: TaskStatus.TODO, sortKey: "a" }),
        task("t2", { listId: "b", status: TaskStatus.TODO, sortKey: "a" }),
        task("t3", { listId: "b", status: TaskStatus.TODO, sortKey: "b" }),
      ],
      tags: [tag("g1", { name: "one" }), tag("g2", { name: "two" })],
      taskTags: [taskTag("t2", "g1"), taskTag("t3", "g2")],
    };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 3 && env!.engine.taskTags.size === 2);
    const engine = env.engine;
    // Link reads: links are immutable, so each one is read once, when it first appears, as a plain row
    // (`taskTagLink`): never through the reactive map, whose `get` creates a signal per key and hands out a `$state`
    // proxy (~4 ms of the first build at 7 000 links, the sidebar budget's tag mode).
    let reads = 0;
    let mapReads = 0;
    const realLink = engine.taskTagLink.bind(engine);
    engine.taskTagLink = (id: string) => (reads++, realLink(id));
    const linkMap = engine.taskTags as Map<string, unknown>;
    const realGet = linkMap.get.bind(linkMap);
    const realHas = linkMap.has.bind(linkMap);
    linkMap.get = (id: string) => (mapReads++, realGet(id));
    linkMap.has = (id: string) => (mapReads++, realHas(id));
    const none = new SvelteSet<string>();
    const sr = createSidebarRows(engine, () => ({ groupBy: "tag", collapsed: none, doneOpen: none, lingering: none }));
    dispose = sr.dispose;
    stop = observe(() => sr.rows);
    flushSync();
    expect(reads).toBe(2); // the two links
    expect(mapReads).toBe(0);
    const rowOf = (key: string) => sr.rows.find((r) => r.key === key);
    const before = { t2: rowOf("t:g1:t2"), t3: rowOf("t:g2:t3") };
    expect(before.t2).toBeDefined();

    engine.mutate([mut(uuidv7(), Op.CREATE, "t1:g1", { taskTag: { taskId: "t1", tagId: "g1" } })]);
    let r0 = reads; // the engine's own reads during `mutate` are not the rows'
    flushSync();
    expect(reads - r0).toBe(1); // only the new link is read
    expect(sr.rows.map((r) => r.key)).toEqual(["g:t:g1", "t:g1:t1", "t:g1:t2", "a:t:g1", "g:t:g2", "t:g2:t3", "a:t:g2", "g:t:none", "a:t:none"]);
    // list "b" was not touched: its rows are the same objects
    expect(rowOf("t:g1:t2")).toBe(before.t2);
    expect(rowOf("t:g2:t3")).toBe(before.t3);

    engine.mutate([mut(uuidv7(), Op.PURGE, "t3:g2", { entity: EntityKind.TASK_TAG })]);
    r0 = reads;
    flushSync();
    expect(reads - r0).toBe(3); // a purge only checks which of the three links it has seen is gone
    expect(mapReads).toBe(0);
    expect(rowOf("t:g1:t2")).not.toBe(before.t2); // list "b" re-derived
    expect(sr.rows).toEqual(sidebarRows(engine, { groupBy: "tag", collapsed: none, doneOpen: none, lingering: none }));
  });

  it("re-derives only the sections a change touched", async () => {
    env = makeEnv();
    env.srv.snapshot = {
      syncId: 5n,
      lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" }), list("a", { sortKey: "b" }), list("b", { sortKey: "c" })],
      tasks: [task("t1", { listId: "a", status: TaskStatus.TODO }), task("t2", { listId: "b", status: TaskStatus.TODO })],
    };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 2 && env!.engine.lists.size === 3);
    const engine = env.engine;
    let reads = 0;
    const real = engine.tasksIn.bind(engine);
    engine.tasksIn = (id: string) => (reads++, real(id));
    const none = new SvelteSet<string>();
    const collapsed = new SvelteSet<string>();
    const doneOpen = new SvelteSet<string>();
    const sr = createSidebarRows(engine, () => ({ groupBy: "list", collapsed, doneOpen, lingering: none }));
    dispose = sr.dispose;
    stop = observe(() => sr.rows);
    flushSync();
    expect(reads).toBe(3);
    engine.mutate([taskUpdate("t1", { status: TaskStatus.DONE }, ["status"])]);
    flushSync();
    expect(reads).toBe(4); // only list "a"
    engine.mutate([taskUpdate("t2", { title: "x" }, ["title"])]);
    flushSync();
    expect(reads).toBe(4); // a title is not part of any row
    collapsed.add("a");
    doneOpen.add("b");
    flushSync();
    expect(reads).toBe(4); // view state is applied by the assembly, not by a section
    expect(sr.rows.map((r) => r.key)).toEqual(["l:inbox", "a:inbox", "l:a", "l:b", "t:t2", "a:b", "new-list"]);
  });

  it("a completion with its linger re-derives only its own list, in every mode", async () => {
    env = makeEnv();
    env.srv.snapshot = {
      syncId: 5n,
      lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" }), list("a", { sortKey: "b" }), list("b", { sortKey: "c" })],
      tasks: [
        task("t1", { listId: "a", status: TaskStatus.TODO, sortKey: "a" }),
        task("t2", { listId: "a", status: TaskStatus.DONE, sortKey: "b" }),
        task("t3", { listId: "b", status: TaskStatus.DONE, sortKey: "a" }),
      ],
    };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 3 && env!.engine.lists.size === 3);
    const engine = env.engine;
    let reads = 0;
    const real = engine.tasksIn.bind(engine);
    engine.tasksIn = (id: string) => (reads++, real(id));
    const none = new SvelteSet<string>();
    const lingering = new SvelteSet<string>();
    const view = $state<{ groupBy: GroupBy }>({ groupBy: "list" });
    const sr = createSidebarRows(engine, () => ({ groupBy: view.groupBy, collapsed: none, doneOpen: none, lingering }));
    dispose = sr.dispose;
    stop = observe(() => sr.rows);
    for (const mode of ["list", "priority", "tag"] as const) {
      view.groupBy = mode;
      flushSync();
      const before = reads;
      engine.mutate([taskUpdate("t1", { status: TaskStatus.DONE }, ["status"])]);
      lingering.add("t1");
      flushSync();
      expect(reads - before, `${mode}: complete + linger`).toBe(1); // the facts of list "a" only (inbox and "b" untouched)
      expect(sr.rows.some((r) => r.kind === "task" && r.id === "t1" && r.lingering), mode).toBe(true);
      lingering.delete("t1");
      flushSync();
      expect(reads - before, `${mode}: linger over`).toBe(1); // no task is read again: only the cheap step re-runs
      expect(sr.rows, mode).toEqual(sidebarRows(engine, { groupBy: mode, collapsed: none, doneOpen: none, lingering }));
      engine.mutate([taskUpdate("t1", { status: TaskStatus.TODO }, ["status"])]);
      flushSync();
    }
  });

  it("backlog mode: a mode switch re-derives each list once, a change re-derives its list only, and the rows equal sidebarRows", async () => {
    env = makeEnv();
    env.srv.snapshot = {
      syncId: 5n,
      lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" }), list("a", { sortKey: "b" }), list("b", { sortKey: "c" })],
      tasks: [
        task("t1", { listId: "a", sortKey: "a", status: TaskStatus.TODO }),
        task("t1a", { listId: "a", sortKey: "a", parentTaskId: "t1", status: TaskStatus.TODO }),
        task("t2", { listId: "b", sortKey: "a", status: TaskStatus.BACKLOG, priority: 2 }),
        task("t3", { listId: "b", sortKey: "b", status: TaskStatus.TODO }),
      ],
      tags: [tag("g1", { name: "x" })],
      taskTags: [taskTag("t2", "g1")],
    };
    await env.engine.start();
    await until(() => env!.engine.tasks.size === 4 && env!.engine.lists.size === 3 && env!.engine.taskTags.size === 1);
    const engine = env.engine;
    let reads = 0;
    const real = engine.tasksIn.bind(engine);
    engine.tasksIn = (id: string) => (reads++, real(id));
    const none = new SvelteSet<string>();
    const lingering = new SvelteSet<string>();
    const view = $state<{ groupBy: GroupBy; mode: "lists" | "backlog" }>({ groupBy: "list", mode: "lists" });
    const input = (): SidebarRowsOptions => ({ groupBy: view.groupBy, mode: view.mode, collapsed: none, doneOpen: none, lingering });
    const sr = createSidebarRows(engine, input);
    dispose = sr.dispose;
    stop = observe(() => sr.rows);
    flushSync();
    expect(reads).toBe(3);
    // The reference reads `tasksIn` too: it is called after the counts are taken.
    const same = (what: string) => expect(sr.rows, what).toEqual(sidebarRows(engine, input()));

    view.mode = "backlog";
    flushSync();
    expect(reads, "mode switch").toBe(6); // each list's facts once
    expect(sr.rows.map((r) => r.key)).toEqual(["l:b", "t:t2", "a:b"]);
    same("backlog");

    // `b` on t1: it and its subtask go in (one list re-derived).
    const before = reads;
    engine.mutate([taskUpdate("t1", { status: TaskStatus.BACKLOG }, ["status"]), taskUpdate("t1a", { status: TaskStatus.BACKLOG }, ["status"])]);
    flushSync();
    expect(reads - before, "b").toBe(1);
    expect(sr.rows.map((r) => r.key)).toEqual(["l:a", "t:t1", "t:t1a", "a:a", "l:b", "t:t2", "a:b"]);
    same("b on a parent");

    engine.mutate([taskUpdate("t1a", { status: TaskStatus.TODO }, ["status"])]);
    flushSync();
    same("a to-do subtask under a backlog parent");
    engine.mutate([taskUpdate("t1", { status: TaskStatus.DONE }, ["status"]), taskUpdate("t1a", { status: TaskStatus.DONE }, ["status"])]);
    lingering.add("t1");
    lingering.add("t1a");
    flushSync();
    expect(sr.rows.filter((r) => r.kind === "task" && r.lingering).map((r) => r.key)).toEqual(["t:t1", "t:t1a"]);
    same("complete a backlog subtree (lingering)");
    lingering.clear();
    flushSync();
    same("linger over");
    for (const groupBy of ["priority", "tag", "list"] as const) {
      view.groupBy = groupBy;
      flushSync();
      same(`backlog, ${groupBy}`);
    }
    engine.mutate([taskUpdate("t3", { status: TaskStatus.BACKLOG }, ["status"])]);
    flushSync();
    same("another backlog task");
    view.mode = "lists";
    flushSync();
    same("back to the lists");
    expect(sr.rows.some((r) => r.kind === "task" && (r.id === "t2" || r.id === "t3"))).toBe(false);
  });

  it("rows is empty after dispose and no memo is recreated", async () => {
    env = makeEnv();
    env.srv.snapshot = { syncId: 5n, lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" })], tasks: [] };
    await env.engine.start();
    await until(() => env!.engine.lists.size === 1);
    const none = new SvelteSet<string>();
    const sr = createSidebarRows(env.engine, () => ({ groupBy: "list", collapsed: none, doneOpen: none, lingering: none }));
    expect(sr.rows.map((r) => r.key)).toEqual(["l:inbox", "a:inbox", "new-list"]);
    sr.dispose();
    expect(sr.rows).toEqual([]);
  });

  it("keeps only the last 90 days in Completed, reading the clock when a list's section is built", () => {
    const DAY = 86_400_000;
    let clock = 1_800_000_000_000;
    const engine = fakeEngine({
      reactive: true,
      lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" })],
      tasks: [
        task("old", { listId: "inbox", sortKey: "a", status: TaskStatus.DONE, completedAt: ts(clock - 91 * DAY) }),
        task("new", { listId: "inbox", sortKey: "b", status: TaskStatus.DONE, completedAt: ts(clock - 89 * DAY) }),
      ],
    });
    const none = new SvelteSet<string>();
    const sr = createSidebarRows(engine, () => ({ groupBy: "list", collapsed: none, doneOpen: none, lingering: none }), { now: () => clock });
    dispose = sr.dispose;
    stop = observe(() => sr.rows);
    flushSync();
    expect(sr.rows.find((r) => r.kind === "done-toggle")).toMatchObject({ count: 1 });
    // A change of the list re-derives its section, which reads the clock again: "new" is 91 days old now.
    clock += 2 * DAY;
    engine.tasks.set("x", task("x", { listId: "inbox", sortKey: "c", status: TaskStatus.TODO }));
    flushSync();
    expect(sr.rows.some((r) => r.kind === "done-toggle")).toBe(false);
    expect(sr.rows.filter((r) => r.kind === "task").map((r) => (r as { id: string }).id)).toEqual(["x"]);
  });
});
