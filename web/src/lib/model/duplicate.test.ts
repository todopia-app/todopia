import { describe, expect, it } from "vitest";
import { CoverSource, EntityKind, Op, ScheduleKind, TaskStatus, type Task, type TaskTag } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { atWallTime, parseIsoDate, timestampOf } from "../core/time";
import { rebase } from "../sync";
import { fakeEngine } from "../../../test/commands-fixtures";
import { cover, goal, list, reminders, repeating, tag, task, taskTag, ts } from "../../../test/sync-fixtures";
import { copyStatus, copyTags, copyTree, insertKey, type CopyRoot } from "./duplicate";
import { NO_DEFAULTS, remindersOf, type ReminderDefaults } from "./reminders";
import { scheduleOf, SCHEDULE_PATHS, type Schedule } from "./schedule";
import { linkId } from "./task-tag";

const BERLIN = "Europe/Berlin";
const uuid = (n: number) => `0193a1b2-c3d4-7e5f-8a9b-${String(n).padStart(12, "0")}`;
// Link ids are UUIDv5 of the pair, so the tags and the copies need real ids.
const G1 = uuid(1);
const G2 = uuid(2);
const G3 = uuid(3);
/** A counter: the copies get uuid(101), uuid(102), … in the order the builder asks. */
const counter = () => {
  let n = 100;
  return () => uuid(++n);
};
const timed = (iso: string, minute: number, durationMin: number): Schedule => {
  const startAt = atWallTime(parseIsoDate(iso), minute, BERLIN);
  return { kind: "timed", startAt, endAt: startAt.add({ minutes: durationMin }), tz: BERLIN };
};
const allDay = (start: string, end = start): Schedule => ({ kind: "allDay", start, end });
const fields = (s: Schedule): Partial<Task> =>
  s.kind === "allDay"
    ? { scheduleKind: ScheduleKind.ALL_DAY, startDate: s.start, endDate: s.end }
    : s.kind === "timed"
      ? { scheduleKind: ScheduleKind.TIMED, startAt: timestampOf(s.startAt), endAt: timestampOf(s.endAt), tz: s.tz }
      : { scheduleKind: ScheduleKind.NONE };
const v = (m: Mutation) => m.patch.value as Task;
const paths = (m: Mutation) => [...(m.mask?.paths ?? [])];
const creates = (ms: readonly Mutation[]) => ms.filter((m) => m.entity === EntityKind.TASK && m.op === Op.CREATE);
const linksOf = (ms: readonly Mutation[], taskId: string) =>
  ms.filter((m) => m.entity === EntityKind.TASK_TAG && (m.patch.value as TaskTag).taskId === taskId).map((m) => (m.patch.value as TaskTag).tagId);
const root = (t: Task, over: Partial<CopyRoot> = {}): CopyRoot => ({
  listId: t.listId,
  parentId: t.parentTaskId || null,
  sortKey: "n",
  schedule: scheduleOf(t),
  under: TaskStatus.TODO,
  ...over,
});
const DEFAULTS: ReminderDefaults = { timed: remindersOf(reminders("b30")), allDay: remindersOf(reminders("d1m540")) };

describe("copyTree", () => {
  it("copies title, description, priority, cover, list, parent, schedule, header key and live tags with fresh ids; no rrule, mode or exdates", () => {
    const s = timed("2026-11-20", 600, 45);
    const original = repeating("a", "FREQ=DAILY", s, {
      listId: "l2",
      parentTaskId: "",
      title: "Water the plants",
      descriptionMd: "Use the **blue** can",
      priority: 2,
      cover: cover(),
      headerSortKey: "h",
      exdates: ["2026-11-21"],
      reminders: reminders("b15"),
      sortKey: "m",
    });
    const e = fakeEngine({
      lists: [list("l1"), list("l2")],
      tasks: [original],
      tags: [tag(G1, { name: "home" }), tag(G2, { name: "garden" }), tag(G3, { name: "gone", deletedAt: ts(1) })],
      taskTags: [taskTag("a", G1), taskTag("a", G2), taskTag("a", G3)],
    });
    const { mutations, ids } = copyTree(e, original, root(original), NO_DEFAULTS, counter());
    const copy = uuid(101);
    expect(ids.get("a")).toBe(copy);
    expect(mutations.map((m) => [m.entity, m.op])).toEqual([
      [EntityKind.TASK, Op.CREATE],
      [EntityKind.TASK_TAG, Op.CREATE],
      [EntityKind.TASK_TAG, Op.CREATE],
    ]);
    const c = v(mutations[0]!);
    expect(mutations[0]!.id).toBe(copy);
    expect(c).toMatchObject({
      id: copy,
      listId: "l2",
      parentTaskId: "",
      title: "Water the plants",
      descriptionMd: "Use the **blue** can",
      priority: 2,
      status: TaskStatus.TODO,
      sortKey: "n",
      headerSortKey: "h",
      rrule: "",
      exdates: [],
    });
    expect(c.cover).toEqual(original.cover);
    expect(c.cover).not.toBe(original.cover);
    expect(scheduleOf(c)).toEqual(s);
    expect(remindersOf(c.reminders)).toEqual(remindersOf(reminders("b15")));
    for (const p of ["rrule", "repeat_mode", "exdates", "parent_task_id"]) expect(paths(mutations[0]!)).not.toContain(p);
    expect(paths(mutations[0]!)).toEqual(expect.arrayContaining([...SCHEDULE_PATHS, "reminders", "header_sort_key", "cover", "description_md"]));
    // Live tags only (the trashed one is left out), linked by the UUIDv5 of the new pair.
    expect(linksOf(mutations, copy)).toEqual([G2, G1]); // liveTagsOf: alphabetical
    expect(mutations[1]!.id).toBe(linkId(copy, G2));
    // The original is not written.
    expect(mutations.some((m) => m.id === "a")).toBe(false);
  });

  it("a task without a cover copies without one, a NONE cover copies as NONE", () => {
    const none = cover({ source: CoverSource.NONE, ref: "", color: "", photoId: "", authorName: "", authorUsername: "", focusX: 0, focusY: 0 });
    for (const [c, source] of [[undefined, undefined], [none, CoverSource.NONE]] as const) {
      const original = task("a", c === undefined ? {} : { cover: c });
      const e = fakeEngine({ lists: [list("l1")], tasks: [original] });
      const { mutations } = copyTree(e, original, root(original), NO_DEFAULTS, counter());
      expect(v(mutations[0]!).cover?.source).toBe(source);
    }
  });

  it("the goal link is copied, a subtask's too; a task without one copies without one (goals spec §4.3)", () => {
    const original = task("a", { goalId: "g1" });
    const e = fakeEngine({ goals: [goal("g1"), goal("g2")], lists: [list("l1")], tasks: [original, task("s1", { parentTaskId: "a", goalId: "g2", sortKey: "b" }), task("s2", { parentTaskId: "a", sortKey: "c" })] });
    const { mutations } = copyTree(e, original, root(original), NO_DEFAULTS, counter());
    const made = creates(mutations);
    expect(made.map((m) => v(m).goalId)).toEqual(["g1", "g2", ""]);
    expect(made.map((m) => paths(m).includes("goal_id"))).toEqual([true, true, false]);
  });

  it("the description is copied byte for byte, att: references and ?w= sizes included", () => {
    const md =
      "Before ![shot.png](att:0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b?w=320) inline [memo.webm](att:0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c)\n\n" +
      "| a | b |\n| - | - |\n| ü | ✓ |\n\n  trailing spaces  \n[file.pdf](att:0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d)";
    const original = task("a", { descriptionMd: md });
    const e = fakeEngine({ lists: [list("l1")], tasks: [original] });
    const { mutations } = copyTree(e, original, root(original), NO_DEFAULTS, counter());
    expect(v(mutations[0]!).descriptionMd).toBe(md);
  });

  it("a subtree copies parents first, sibling order and sort keys kept, depth kept; trashed subtasks are left out", () => {
    const s = allDay("2026-11-20");
    const original = task("a", { sortKey: "m" });
    const e = fakeEngine({
      lists: [list("l1")],
      tasks: [
        original,
        task("s2", { parentTaskId: "a", sortKey: "c", ...fields(s), reminders: reminders("d0m480"), headerSortKey: "k", priority: 3 }),
        task("s1", { parentTaskId: "a", sortKey: "b", cover: cover({ photoId: "p2" }) }),
        task("s3", { parentTaskId: "a", sortKey: "d", deletedAt: ts(1) }),
        task("s3a", { parentTaskId: "s3", sortKey: "a" }),
        task("s11", { parentTaskId: "s1", sortKey: "x" }),
        task("s111", { parentTaskId: "s11", sortKey: "y", status: TaskStatus.DONE }),
      ],
      tags: [tag(G1)],
      taskTags: [taskTag("s11", G1)],
    });
    const { mutations, ids } = copyTree(e, original, root(original, { listId: "l1" }), NO_DEFAULTS, counter());
    const made = creates(mutations).map(v);
    expect(made.map((t) => t.title)).toEqual(["a", "s1", "s11", "s111", "s2"]);
    expect(made.map((t) => t.parentTaskId)).toEqual(["", ids.get("a"), ids.get("s1"), ids.get("s11"), ids.get("a")]);
    expect(made.map((t) => t.sortKey)).toEqual(["n", "b", "x", "y", "c"]);
    expect(made.every((t) => t.listId === "l1")).toBe(true);
    // Each subtask keeps its own fields.
    const s2 = made[4]!;
    expect(scheduleOf(s2)).toEqual(s);
    expect(remindersOf(s2.reminders)).toEqual(remindersOf(reminders("d0m480")));
    expect(s2.headerSortKey).toBe("k");
    expect(s2.priority).toBe(3);
    expect(made[1]!.cover?.photoId).toBe("p2");
    // A subtask's tags are linked right after its CREATE.
    const s11 = mutations.findIndex((m) => m.id === ids.get("s11"));
    expect(mutations[s11 + 1]!.id).toBe(linkId(ids.get("s11")!, G1));
    // Depth kept: the copy tree has the original's shape (applied, it nests four levels deep).
    const applied = fakeEngine({ lists: [list("l1")], tasks: [] });
    for (const m of creates(mutations)) applied.tasks.set(m.id, rebase(undefined, [m]) as Task);
    expect(applied.childrenOf(ids.get("s11")!).map((t) => t.title)).toEqual(["s111"]);
  });

  it("ids maps every original to its copy", () => {
    const original = task("a");
    const e = fakeEngine({
      lists: [list("l1")],
      tasks: [original, task("s1", { parentTaskId: "a" }), task("s2", { parentTaskId: "s1" }), task("t", { parentTaskId: "a", deletedAt: ts(1) })],
    });
    const { mutations, ids } = copyTree(e, original, root(original), NO_DEFAULTS, counter());
    expect([...ids.entries()]).toEqual([
      ["a", uuid(101)],
      ["s1", uuid(102)],
      ["s2", uuid(103)],
    ]);
    expect(creates(mutations).map((m) => m.id)).toEqual([uuid(101), uuid(102), uuid(103)]);
  });

  it("root id given (F13): the root copy takes it and newId is asked only for the subtasks", () => {
    const original = task("a");
    const e = fakeEngine({ lists: [list("l1")], tasks: [original, task("s1", { parentTaskId: "a" })] });
    const { mutations, ids } = copyTree(e, original, root(original, { id: uuid(9) }), NO_DEFAULTS, counter());
    expect(ids.get("a")).toBe(uuid(9));
    expect(ids.get("s1")).toBe(uuid(101));
    expect(v(creates(mutations)[1]!).parentTaskId).toBe(uuid(9));
  });

  it("without newId the copies get fresh UUIDv7 ids", () => {
    const original = task("a");
    const e = fakeEngine({ lists: [list("l1")], tasks: [original] });
    const { ids } = copyTree(e, original, root(original), NO_DEFAULTS);
    expect(ids.get("a")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  describe("statuses", () => {
    it("a note copies a note: top-level, and as a subtask under a backlog parent (notes spec §5.2, §5.4)", () => {
      const original = task("a", { status: TaskStatus.NOTE });
      const e = fakeEngine({ lists: [list("l1")], tasks: [original, task("t", { parentTaskId: "a", status: TaskStatus.TODO })] });
      const made = creates(copyTree(e, original, root(original), NO_DEFAULTS, counter()).mutations);
      expect(made.map((m) => v(m).status)).toEqual([TaskStatus.NOTE, TaskStatus.TODO]);
      expect(paths(made[0]!)).toContain("status");
      // Copied under a backlog parent, it stays a note (its to-do child stays to-do: a note is no backlog parent).
      const under = creates(copyTree(e, original, root(original, { under: TaskStatus.BACKLOG }), NO_DEFAULTS, counter()).mutations);
      expect(under.map((m) => v(m).status)).toEqual([TaskStatus.NOTE, TaskStatus.TODO]);

      const bp = task("bp", { status: TaskStatus.BACKLOG });
      const b = fakeEngine({
        lists: [list("l1")],
        tasks: [bp, task("n", { parentTaskId: "bp", sortKey: "a", status: TaskStatus.NOTE }), task("s", { parentTaskId: "bp", sortKey: "b", status: TaskStatus.BACKLOG })],
      });
      const sub = creates(copyTree(b, bp, root(bp), NO_DEFAULTS, counter()).mutations).map(v);
      expect(sub.map((t) => [t.title, t.status])).toEqual([
        ["bp", TaskStatus.BACKLOG],
        ["n", TaskStatus.NOTE],
        ["s", TaskStatus.BACKLOG],
      ]);
      expect(sub[1]).toMatchObject({ scheduleKind: ScheduleKind.NONE, priority: 0, headerSortKey: "", reminders: [] });
    });

    it("done copies to-do (root and subtasks)", () => {
      const original = task("a", { status: TaskStatus.DONE });
      const e = fakeEngine({ lists: [list("l1")], tasks: [original, task("s", { parentTaskId: "a", status: TaskStatus.DONE })] });
      const made = creates(copyTree(e, original, root(original), NO_DEFAULTS, counter()).mutations).map(v);
      expect(made.map((t) => t.status)).toEqual([TaskStatus.TODO, TaskStatus.TODO]);
    });

    it("a backlog original copies backlog", () => {
      const original = task("a", { status: TaskStatus.BACKLOG });
      const e = fakeEngine({
        lists: [list("l1")],
        tasks: [original, task("s", { parentTaskId: "a", status: TaskStatus.BACKLOG }), task("d", { parentTaskId: "a", status: TaskStatus.DONE })],
      });
      const made = creates(copyTree(e, original, root(original), NO_DEFAULTS, counter()).mutations).map(v);
      expect(made.map((t) => t.status)).toEqual([TaskStatus.BACKLOG, TaskStatus.BACKLOG, TaskStatus.BACKLOG]);
      expect(made.every((t) => t.scheduleKind === ScheduleKind.NONE)).toBe(true);
    });

    it("a backlog subtask under a to-do parent stays backlog", () => {
      const s = allDay("2026-11-20");
      const original = task("a", fields(s));
      const e = fakeEngine({
        lists: [list("l1")],
        tasks: [original, task("b", { parentTaskId: "a", status: TaskStatus.BACKLOG }), task("t", { parentTaskId: "a" })],
      });
      const made = creates(copyTree(e, original, root(original), NO_DEFAULTS, counter()).mutations).map(v);
      expect(made.map((t) => [t.title, t.status])).toEqual([
        ["a", TaskStatus.TODO],
        ["b", TaskStatus.BACKLOG],
        ["t", TaskStatus.TODO],
      ]);
    });

    it("under a backlog parent every copy is backlog, undated, with no reminders", () => {
      const original = task("a", { ...fields(timed("2026-11-20", 600, 30)), reminders: reminders("b15"), parentTaskId: "p" });
      const e = fakeEngine({
        lists: [list("l1")],
        tasks: [
          task("p", { status: TaskStatus.BACKLOG }),
          original,
          task("s", { parentTaskId: "a", ...fields(allDay("2026-11-21")), reminders: reminders("d0m540") }),
          task("d", { parentTaskId: "a", status: TaskStatus.DONE }),
        ],
      });
      const { mutations } = copyTree(e, original, root(original, { under: TaskStatus.BACKLOG }), DEFAULTS, counter());
      const made = creates(mutations);
      expect(made).toHaveLength(3);
      for (const m of made) {
        expect(v(m).status).toBe(TaskStatus.BACKLOG);
        expect(v(m).scheduleKind).toBe(ScheduleKind.NONE);
        expect(v(m).reminders).toEqual([]);
        expect(paths(m)).toContain("schedule_kind");
        expect(paths(m)).not.toContain("start_at");
        expect(paths(m)).not.toContain("reminders");
      }
      expect(v(made[0]!).parentTaskId).toBe("p");
    });

    it("a dated copy of a backlog task is to-do and its backlog subtasks to-do (leaving)", () => {
      const original = task("a", { status: TaskStatus.BACKLOG });
      const e = fakeEngine({
        lists: [list("l1")],
        tasks: [original, task("s", { parentTaskId: "a", status: TaskStatus.BACKLOG }), task("s2", { parentTaskId: "s", status: TaskStatus.BACKLOG })],
      });
      const s = allDay("2026-11-22");
      const made = creates(copyTree(e, original, root(original, { schedule: s }), DEFAULTS, counter()).mutations).map(v);
      expect(made.map((t) => t.status)).toEqual([TaskStatus.TODO, TaskStatus.TODO, TaskStatus.TODO]);
      expect(scheduleOf(made[0]!)).toEqual(s);
      expect(original.status).toBe(TaskStatus.BACKLOG);
    });
  });

  describe("reminders: same kind kept; timed → all-day converted by the defaults; a first date gets the defaults; undated has none", () => {
    const run = (over: Partial<Task>, schedule: Schedule, d: ReminderDefaults = DEFAULTS) => {
      const original = task("a", over);
      const e = fakeEngine({ lists: [list("l1")], tasks: [original] });
      return creates(copyTree(e, original, root(original, { schedule }), d, counter()).mutations)[0]!;
    };
    const timedWith15 = { ...fields(timed("2026-11-20", 600, 30)), reminders: reminders("b15") };

    it("same kind kept (another time)", () => {
      expect(remindersOf(v(run(timedWith15, timed("2026-11-25", 900, 60))).reminders)).toEqual(remindersOf(reminders("b15")));
    });

    it("timed → all-day converted by the defaults (the basic reminder when the default is empty)", () => {
      expect(remindersOf(v(run(timedWith15, allDay("2026-11-25"))).reminders)).toEqual(remindersOf(reminders("d1m540")));
      expect(remindersOf(v(run(timedWith15, allDay("2026-11-25"), NO_DEFAULTS)).reminders)).toEqual(remindersOf(reminders("d0m540")));
    });

    it("a first date gets the defaults; a dated original without reminders keeps none", () => {
      expect(remindersOf(v(run({}, timed("2026-11-25", 900, 60))).reminders)).toEqual(remindersOf(reminders("b30")));
      const none = run(fields(allDay("2026-11-20")), timed("2026-11-25", 900, 60));
      expect(v(none).reminders).toEqual([]);
      expect(paths(none)).not.toContain("reminders");
    });

    it("undated has none", () => {
      const m = run(timedWith15, { kind: "none" });
      expect(v(m).scheduleKind).toBe(ScheduleKind.NONE);
      expect(v(m).reminders).toEqual([]);
      expect(paths(m)).not.toContain("reminders");
    });
  });

  it("root overrides: priority, tagIds, headerSortKey, schedule none", () => {
    const original = task("a", { priority: 1, headerSortKey: "h", ...fields(allDay("2026-11-20")) });
    const e = fakeEngine({
      lists: [list("l1"), list("l2")],
      tasks: [original, task("s", { parentTaskId: "a", priority: 2, headerSortKey: "q" })],
      tags: [tag(G1), tag(G3)],
      taskTags: [taskTag("a", G1), taskTag("s", G1)],
    });
    const { mutations, ids } = copyTree(
      e,
      original,
      root(original, { listId: "l2", parentId: null, priority: 3, tagIds: [G3], headerSortKey: "z", schedule: { kind: "none" } }),
      NO_DEFAULTS,
      counter(),
    );
    const [c, s] = creates(mutations).map(v);
    expect(c).toMatchObject({ listId: "l2", priority: 3, headerSortKey: "z", scheduleKind: ScheduleKind.NONE });
    expect(linksOf(mutations, ids.get("a")!)).toEqual([G3]);
    // The overrides are the root's only: the subtask keeps its own.
    expect(s).toMatchObject({ listId: "l2", priority: 2, headerSortKey: "q" });
    expect(linksOf(mutations, ids.get("s")!)).toEqual([G1]);
  });

  it("schedules: a selected descendant's copy takes its own schedule, its reminders converted; a dated backlog one leaves the backlog with its subtree", () => {
    const BL = TaskStatus.BACKLOG;
    const original = task("a", { ...fields(allDay("2026-11-18")) });
    const e = fakeEngine({
      tasks: [
        original,
        task("s", { parentTaskId: "a", sortKey: "a", reminders: reminders("d0m540"), ...fields(allDay("2026-11-18")) }),
        task("b", { parentTaskId: "a", sortKey: "b", status: BL }),
        task("bb", { parentTaskId: "b", sortKey: "a", status: BL }),
        task("k", { parentTaskId: "a", sortKey: "c", ...fields(allDay("2026-11-18")) }),
      ],
    });
    const schedules = new Map([
      ["s", timed("2026-11-19", 600, 60)],
      ["b", allDay("2026-11-19")],
    ]);
    const { mutations, ids } = copyTree(e, original, root(original, { schedule: allDay("2026-11-19"), schedules }), DEFAULTS, counter());
    const byOriginal = (id: string) => creates(mutations).map(v).find((t) => t.id === ids.get(id))!;
    // A kind change converts the subtask's reminders as `setSchedule` would (`remindersFor`).
    expect(byOriginal("s")).toMatchObject({ scheduleKind: ScheduleKind.TIMED, status: TaskStatus.TODO });
    expect(scheduleOf(byOriginal("s")).kind).toBe("timed");
    expect(byOriginal("s").reminders).not.toEqual(reminders("d0m540"));
    expect(byOriginal("b")).toMatchObject({ startDate: "2026-11-19", status: TaskStatus.TODO });
    expect(byOriginal("bb")).toMatchObject({ status: TaskStatus.TODO, scheduleKind: ScheduleKind.NONE });
    // Not selected: its own schedule.
    expect(byOriginal("k")).toMatchObject({ startDate: "2026-11-18" });
  });
});

describe("copyStatus", () => {
  const { TODO, BACKLOG, DONE, NOTE, WONT_DO } = TaskStatus;
  it.each([
    // under, out, original → copy
    [TODO, false, TODO, TODO],
    [TODO, false, BACKLOG, BACKLOG],
    [TODO, false, DONE, TODO],
    [TODO, true, TODO, TODO],
    [TODO, true, BACKLOG, TODO],
    [TODO, true, DONE, TODO],
    [BACKLOG, false, TODO, BACKLOG],
    [BACKLOG, false, BACKLOG, BACKLOG],
    [BACKLOG, false, DONE, BACKLOG],
    [BACKLOG, true, TODO, BACKLOG],
    [BACKLOG, true, BACKLOG, BACKLOG],
    [BACKLOG, true, DONE, BACKLOG],
    [TODO, false, NOTE, NOTE],
    [TODO, true, NOTE, NOTE],
    [BACKLOG, false, NOTE, NOTE],
    [BACKLOG, true, NOTE, NOTE],
    // Won't do 2026-11-22: a won't-do original copies to-do, as a done one
    [TODO, false, WONT_DO, TODO],
    [TODO, true, WONT_DO, TODO],
    [BACKLOG, false, WONT_DO, BACKLOG],
  ] as const)("under %i, out %s, original %i → %i", (under, out, status, want) => {
    expect(copyStatus({ status }, under, out)).toBe(want);
  });
});

describe("insertKey", () => {
  const sib = (id: string, sortKey: string, over: Partial<Task> = {}) => task(id, { sortKey, ...over });

  it("between two siblings", () => {
    const r = insertKey([sib("x", "a"), sib("y", "c")], "n", 1);
    expect(r.rebalance).toEqual([]);
    expect(r.sortKey > "a" && r.sortKey < "c").toBe(true);
  });

  it("at the end", () => {
    const r = insertKey([sib("x", "a"), sib("y", "c")], "n", 2);
    expect(r.rebalance).toEqual([]);
    expect(r.sortKey > "c").toBe(true);
  });

  it("equal neighbours rebalance and return the siblings' UPDATEs", () => {
    const sibs = [sib("x", "a", { parentTaskId: "p" }), sib("y", "a", { parentTaskId: "p" }), sib("z", "b", { parentTaskId: "p" })];
    const r = insertKey(sibs, "n", 1);
    expect(r.rebalance.length).toBeGreaterThan(0);
    for (const m of r.rebalance) {
      expect(m.op).toBe(Op.UPDATE);
      expect(m.entity).toBe(EntityKind.TASK);
      expect(paths(m)).toEqual(["sort_key"]); // the sibling's own list and parent
      expect(v(m).parentTaskId).toBe("p");
      expect(v(m).listId).toBe("l1");
    }
    const keyOf = (id: string) => (r.rebalance.find((m) => m.id === id) ? v(r.rebalance.find((m) => m.id === id)!).sortKey : sibs.find((s) => s.id === id)!.sortKey);
    const order = [
      ["x", keyOf("x")],
      ["n", r.sortKey],
      ["y", keyOf("y")],
      ["z", keyOf("z")],
    ].sort((a, b) => (a[1]! < b[1]! ? -1 : a[1]! > b[1]! ? 1 : 0));
    expect(order.map((o) => o[0])).toEqual(["x", "n", "y", "z"]);
  });
});

describe("copyTags", () => {
  it("no retag → own", () => {
    const own = [G1, G2];
    const out = copyTags(own);
    expect(out).toEqual([G1, G2]);
    expect(out).not.toBe(own);
  });
  it("from a to b → b replaces a", () => {
    expect(copyTags([G1, G2], { from: G1, to: G3 })).toEqual([G3, G2]);
    expect(copyTags([G1, G3], { from: G1, to: G3 })).toEqual([G3]);
  });
  it("from null to b → b added once", () => {
    expect(copyTags([G1], { from: null, to: G2 })).toEqual([G1, G2]);
    expect(copyTags([G1, G2], { from: null, to: G2 })).toEqual([G1, G2]);
  });
  it("to null → []", () => {
    expect(copyTags([G1, G2], { from: G1, to: null })).toEqual([]);
  });
});

describe("copyTree and a list's goal (ADR 0076)", () => {
  it("a copy keeps its original's live goal, else takes its new list's", () => {
    const e = fakeEngine({
      goals: [goal("g1"), goal("g2"), goal("old", { deletedAt: ts(5) })],
      lists: [list("launch", { goalId: "g1" }), list("plain")],
      tasks: [
        task("free", { listId: "plain", sortKey: "a", status: TaskStatus.TODO }),
        task("own", { listId: "plain", sortKey: "b", status: TaskStatus.TODO, goalId: "g2" }),
        task("stale", { listId: "plain", sortKey: "c", status: TaskStatus.TODO, goalId: "old" }),
        task("kid", { listId: "plain", parentTaskId: "free", sortKey: "a", status: TaskStatus.TODO }),
        task("note", { listId: "plain", sortKey: "d", status: TaskStatus.NOTE }),
      ],
    });
    const into = (id: string, listId: string) => creates(copyTree(e, e.tasks.get(id)!, root(e.tasks.get(id)!, { listId, parentId: null }), NO_DEFAULTS, counter()).mutations).map((m) => v(m).goalId);
    expect(into("free", "launch")).toEqual(["g1", "g1"]);
    expect(into("own", "launch")).toEqual(["g2"]);
    expect(into("stale", "launch")).toEqual(["g1"]);
    expect(into("free", "plain")).toEqual(["", ""]);
    expect(into("note", "launch")).toEqual([""]);
  });
});
