import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { create, fromJson, toJson, type JsonObject, type JsonValue } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { Op, ReminderSchema, TagSchema, TaskSchema, TaskStatus, TaskTagSchema, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { epochDayOfIso, isoOfEpochDay } from "../core/time";
import { remindersOf, type ReminderDefaults } from "./reminders";
import { closeOccurrence, detachOccurrence, endBefore, setRepeat, skipOccurrence } from "./repeat";
import { scheduleOf, setSchedule } from "./schedule";
import { closeTree } from "./subtasks";
import { liveTagsOf } from "./tag";
import { linkId } from "./task-tag";

// The shared corpus `proto/testdata/repeat/cases.json` binds this module's occurrence edits
// (`closeOccurrence`, `skipOccurrence`, `detachOccurrence`, `endBefore`, `setRepeat`), and the
// schedule write and subtree close they build on (`schedule.ts` `setSchedule`, `subtasks.ts`
// `closeTree`), to the server's `planner/repeat` (server/internal/planner/repeat/corpus_test.go),
// so an assistant completes, skips, reschedules and edits a task exactly as the app does. Tasks are proto JSON. The fake
// store is the series (`task`), its descendants (`children`) and the list's other rows (`list`):
// `tasksIn` and `childrenOf` order them by sort key then id, as the engine; `tags` are the
// series' live tags in `liveTagsOf` order. `want` lists every mutation: op, entity, id, mask
// paths, and the masked fields of the task (proto JSON, every masked field present, `null` for an
// unset message) or the link; `null` when the builder returns null. `next` (close, skip) is the
// series' next occurrence.

interface Args {
  date?: string;
  copyId?: string;
  today?: string;
  status?: string;
  schedule?: JsonObject;
  defaults?: { timed?: JsonValue[]; allDay?: JsonValue[] };
  headerSortKey?: string;
  rrule?: string;
  mode?: "due" | "completion";
}

interface Entry {
  op: string;
  entity: string;
  id: string;
  paths: string[];
  task?: JsonObject;
  link?: { taskId: string; tagId: string };
}

interface Case {
  name: string;
  task: JsonObject;
  children?: JsonObject[];
  list?: JsonObject[];
  tags?: { id: string; name: string }[];
  op: "close" | "skip" | "detach" | "endBefore" | "setRepeat" | "setSchedule" | "closeTree";
  args: Args;
  want: Entry[] | null;
  next?: string | null;
}

const cases = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../proto/testdata/repeat/cases.json"), "utf8")) as { cases: Case[] }).cases;

const taskOf = (j: JsonObject): Task => fromJson(TaskSchema, j);
const byOrder = (a: Task, b: Task) => (a.sortKey !== b.sortKey ? (a.sortKey < b.sortKey ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function repoOf(c: Case, t: Task) {
  const pool = [t, ...(c.children ?? []).map(taskOf), ...(c.list ?? []).map(taskOf)];
  const ordered = (keep: (x: Task) => boolean) => pool.filter(keep).sort(byOrder);
  const tags = c.tags ?? [];
  const links = tags.map((g) => create(TaskTagSchema, { id: linkId(t.id, g.id), taskId: t.id, tagId: g.id }));
  return {
    tasks: new Map(pool.map((x) => [x.id, x])),
    tasksIn: (listId: string) => ordered((x) => x.listId === listId),
    childrenOf: (id: string) => ordered((x) => x.parentTaskId === id),
    tagsOf: (id: string) => (id === t.id ? links : []),
    tags: new Map(tags.map((g) => [g.id, create(TagSchema, { id: g.id, name: g.name })])),
  };
}

const day = (iso: string | undefined) => epochDayOfIso(iso!)!;
const statusOf = (s: string | undefined) => (s === "TASK_STATUS_WONT_DO" ? TaskStatus.WONT_DO : TaskStatus.DONE);

function defaultsOf(d: Args["defaults"]): ReminderDefaults | undefined {
  if (d === undefined) return undefined;
  const list = (l: JsonValue[] | undefined) => remindersOf((l ?? []).map((r) => fromJson(ReminderSchema, r)));
  return { timed: list(d.timed), allDay: list(d.allDay) };
}

const camel = (path: string) => path.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function entry(m: Mutation): Entry {
  const op = m.op === Op.CREATE ? "create" : m.op === Op.UPDATE ? "update" : Op[m.op];
  const paths = [...(m.mask?.paths ?? [])];
  if (m.patch.case === "taskTag") return { op, entity: "task_tag", id: m.id, paths, link: { taskId: m.patch.value.taskId, tagId: m.patch.value.tagId } };
  const json = toJson(TaskSchema, m.patch.value as Task, { alwaysEmitImplicit: true }) as JsonObject;
  return { op, entity: "task", id: m.id, paths, task: Object.fromEntries(paths.map((p) => [camel(p), json[camel(p)] ?? null])) };
}

const iso = (d: number | undefined) => (d === undefined ? null : isoOfEpochDay(d));
const dated = (a: Args) => (a.date === undefined ? {} : { date: a.date });

/** The builder's answer in the corpus' shape: `want` and, for close and skip, `next`. */
function run(c: Case): { want: Entry[] | null; next?: string | null } {
  const t = taskOf(c.task);
  const e = repoOf(c, t);
  const a = c.args;
  switch (c.op) {
    case "close": {
      const r = closeOccurrence(e, t, { ...dated(a), copyId: a.copyId!, today: day(a.today), status: statusOf(a.status) });
      return r === null ? { want: null, next: null } : { want: r.mutations.map(entry), next: iso(r.next) };
    }
    case "skip": {
      const r = skipOccurrence(e, t, { ...dated(a), today: day(a.today) });
      return r === null ? { want: null, next: null } : { want: r.mutations.map(entry), next: iso(r.next) };
    }
    case "detach": {
      const defaults = defaultsOf(a.defaults);
      const r = detachOccurrence(e, t, {
        ...dated(a),
        copyId: a.copyId!,
        today: day(a.today),
        ...(a.schedule === undefined ? {} : { schedule: scheduleOf(taskOf(a.schedule)) }),
        ...(defaults === undefined ? {} : { defaults }),
        ...(a.headerSortKey === undefined ? {} : { headerSortKey: a.headerSortKey }),
      });
      return { want: r === null ? null : r.map(entry) };
    }
    case "endBefore": {
      const r = endBefore(t, a.date!);
      return { want: r === null ? null : [entry(r)] };
    }
    case "setRepeat": {
      const defaults = defaultsOf(a.defaults);
      const r = setRepeat(t, { rrule: a.rrule!, mode: a.mode!, today: a.today!, ...(defaults === undefined ? {} : { defaults }) });
      return { want: r === null ? null : [entry(r)] };
    }
    case "setSchedule": {
      const r = setSchedule(t, scheduleOf(taskOf(a.schedule!)), defaultsOf(a.defaults));
      return { want: r === null ? null : [entry(r)] };
    }
    case "closeTree":
      return { want: closeTree(e, t, statusOf(a.status)).map(entry) };
  }
}

describe("repeat/cases.json", () => {
  it("has the corpus the plan asks for", () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    for (const op of ["close", "skip", "detach", "endBefore", "setRepeat", "setSchedule", "closeTree"]) expect(cases.some((c) => c.op === op), op).toBe(true);
    expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length);
  });

  it.each(cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const t = taskOf(c.task);
    // The corpus lists the series' live tags in the order `liveTagsOf` reads them.
    expect(liveTagsOf(repoOf(c, t), t.id).map((g) => g.id)).toEqual((c.tags ?? []).map((g) => g.id));
    const got = run(c);
    expect(got.want).toEqual(c.want);
    if (c.op === "close" || c.op === "skip") expect(got.next).toBe(c.next);
    else expect(c.next).toBeUndefined();
  });
});
