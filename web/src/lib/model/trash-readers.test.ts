import { describe, expect, it } from "vitest";
import { ListKind, ScheduleKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { list, tag, task, taskTag, ts } from "../../../test/sync-fixtures";
import { dayItems } from "./calendar";
import { liveLists } from "./list";
import { sidebarRows, type SidebarRowsOptions } from "./sidebar";
import { pruneCollapsed } from "./sidebar-view";
import { liveTags, liveTagsOf } from "./tag";
import { doneTasks, inboxId, openTasks } from "./tasks";

// M5a audit (ADR 0016, Review Focus 6): the bootstrap now brings the whole trash on a fresh device,
// so every store reader must keep filtering `deletedAt`. One store as a snapshot delivers it: a
// trashed list with its tasks (one batch), a trashed task in a live list, a trashed tag whose links
// stay, and a trashed backlog task, all scheduled on the day the calendar reads.

const DAY = "2026-11-16";
const day = Date.parse(`${DAY}T00:00:00Z`) / 86_400_000;
const gone = (batch: string) => ({ deletedAt: ts(1_000), trashBatchId: batch });
const onDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: DAY, endDate: DAY };
const timedOnDay = { scheduleKind: ScheduleKind.TIMED, startAt: ts(Date.parse(`${DAY}T08:00:00Z`)), endAt: ts(Date.parse(`${DAY}T09:00:00Z`)), tz: "UTC" };
const todo = { status: TaskStatus.TODO };

const TRASHED = ["trashed-list", "trashed-list-child", "trashed-in-list-1", "trashed-in-list-2", "trashed-task", "trashed-tag", "trashed-backlog", "trashed-done"];

function snapshotStore() {
  return fakeEngine({
    lists: [
      list("inbox", { kind: ListKind.INBOX, sortKey: "a0" }),
      list("work", { kind: ListKind.CUSTOM, sortKey: "b" }),
      list("trashed-list", { kind: ListKind.CUSTOM, sortKey: "c", ...gone("B") }),
      list("trashed-list-child", { kind: ListKind.CUSTOM, parentId: "trashed-list", ...gone("B") }),
    ],
    tasks: [
      task("keep", { listId: "work", sortKey: "a", ...todo, ...onDay }),
      task("keep-done", { listId: "work", sortKey: "b", status: TaskStatus.DONE, completedAt: ts(0) }),
      task("trashed-in-list-1", { listId: "trashed-list", sortKey: "a", ...todo, ...onDay, ...gone("B") }),
      task("trashed-in-list-2", { listId: "trashed-list", parentTaskId: "trashed-in-list-1", ...todo, ...timedOnDay, ...gone("B") }),
      task("trashed-task", { listId: "work", sortKey: "c", ...todo, ...timedOnDay, ...gone("C") }),
      task("trashed-backlog", { listId: "work", sortKey: "d", status: TaskStatus.BACKLOG, ...gone("D") }),
      task("trashed-done", { listId: "work", sortKey: "e", status: TaskStatus.DONE, completedAt: ts(0), ...onDay, ...gone("E") }),
    ],
    tags: [tag("home", { sortKey: "a" }), tag("trashed-tag", { sortKey: "b", ...gone("G") })],
    taskTags: [taskTag("keep", "home"), taskTag("keep", "trashed-tag"), taskTag("trashed-task", "home"), taskTag("trashed-in-list-1", "trashed-tag")],
  });
}

const opts = (o: Partial<SidebarRowsOptions> = {}): SidebarRowsOptions => ({
  groupBy: "list",
  collapsed: new Set(),
  // Open every "Completed" section and keep every done row lingering: a trashed row must stay hidden anyway.
  doneOpen: new Set(["work", "trashed-list"]),
  lingering: new Set(TRASHED),
  ...o,
});
const shown = (keys: readonly string[]) => keys.filter((k) => TRASHED.some((id) => k.includes(id)));

describe("store readers over a snapshot that holds the trash", () => {
  it("sidebarRows shows no trashed list, task or tag in any grouping or mode", () => {
    const e = snapshotStore();
    for (const groupBy of ["list", "priority", "tag"] as const) {
      for (const mode of ["lists", "backlog"] as const) {
        const keys = sidebarRows(e, opts({ groupBy, mode }), { now: () => 0 }).map((r) => r.key);
        expect(shown(keys), `${groupBy} / ${mode}`).toEqual([]);
      }
    }
    // The live rows are there (the readers do not hide everything).
    expect(sidebarRows(e, opts(), { now: () => 0 }).map((r) => r.key)).toContain("t:keep");
  });

  it("the calendar's day read shows no trashed task", () => {
    const { grid, header } = dayItems(snapshotStore(), day, "UTC");
    expect([...grid, ...header].map((x) => x.id)).toEqual(["keep"]);
  });

  it("the list, tag and task helpers return live rows only", () => {
    const e = snapshotStore();
    expect(liveLists(e, null).map((l) => l.id)).toEqual(["work"]);
    expect(liveLists(e, "trashed-list")).toEqual([]);
    expect(liveTags(e).map((t) => t.id)).toEqual(["home"]);
    expect(liveTagsOf(e, "keep").map((t) => t.id)).toEqual(["home"]);
    expect(openTasks(e, "work").map((t) => t.id)).toEqual(["keep"]);
    expect(doneTasks(e, "work").map((t) => t.id)).toEqual(["keep-done"]);
    expect(inboxId(e)).toBe("inbox");
  });

  it("the collapsed-id prune drops trashed ids (the live set as app/Shell.svelte builds it)", () => {
    const e = snapshotStore();
    // Mirror of Shell's prune input: the non-trashed lists and tasks.
    const live = new Set<string>();
    for (const l of e.lists.values()) if (!l.deletedAt) live.add(l.id);
    for (const t of e.tasks.values()) if (!t.deletedAt) live.add(t.id);
    expect(shown([...live])).toEqual([]);
    expect(pruneCollapsed(["work", "keep", "trashed-list", "trashed-task", "p1", "t:home"], live)).toEqual(["work", "keep", "p1", "t:home"]);
  });
});
