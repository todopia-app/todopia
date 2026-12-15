import { describe, expect, it } from "vitest";
import { TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../../test/commands-fixtures";
import { goal, goalCheckin, list, tag, task, ts } from "../../../../test/sync-fixtures";
import { daysLeft, trashEntries, TRASH_DAYS } from "./entries";

// M5a spec §7.1, A19, A20, A35: the trash panel's entries, a pure function of the store and a clock.

const DAY = 86_400_000;
const NOW = 100 * DAY;
/** A row deleted `days` days (and `extra` ms) before NOW, in batch `batch`. */
const gone = (batch: string, days: number, extra = 0) => ({ deletedAt: ts(NOW - days * DAY - extra), trashBatchId: batch });

describe("daysLeft", () => {
  const left = (days: number, extra = 0) => daysLeft(NOW - days * DAY - extra, NOW);

  it("counts whole days up to the 30-day boundary", () => {
    expect(TRASH_DAYS).toBe(30);
    expect(left(0)).toBe(30);
    expect(left(0, 1000)).toBe(30);
    expect(left(1)).toBe(29);
    expect(left(1, 1000)).toBe(29);
    expect(left(29)).toBe(1);
    expect(left(29, DAY / 2)).toBe(1);
  });

  it("is 0 from the 30th day on, never negative", () => {
    expect(left(30)).toBe(0);
    expect(left(31)).toBe(0);
    expect(left(400)).toBe(0);
  });

  it("never exceeds 30 when the clock is behind the deletion", () => {
    expect(daysLeft(NOW + 5 * DAY, NOW)).toBe(30);
  });
});

describe("trashEntries: titles and counts (A19)", () => {
  it("a list: alone, with tasks, with sublists, with both; singular forms", () => {
    const e = fakeEngine({
      lists: [
        list("inbox"),
        list("a", { name: "Alone", ...gone("ba", 1) }),
        list("b", { name: "Busy", ...gone("bb", 2) }),
        list("c", { name: "Parent", ...gone("bc", 3) }),
        list("c1", { name: "Child", parentId: "c", ...gone("bc", 3) }),
        list("d", { name: "Both", ...gone("bd", 4) }),
        list("d1", { name: "D1", parentId: "d", ...gone("bd", 4) }),
        list("d2", { name: "D2", parentId: "d", ...gone("bd", 4) }),
        list("f", { name: "One", ...gone("bf", 5) }),
      ],
      tasks: [
        task("b1", { listId: "b", ...gone("bb", 2) }),
        task("b2", { listId: "b", ...gone("bb", 2) }),
        task("d-t1", { listId: "d", ...gone("bd", 4) }),
        task("d-t2", { listId: "d1", ...gone("bd", 4) }),
        task("d-t3", { listId: "d2", ...gone("bd", 4) }),
        task("f1", { listId: "f", ...gone("bf", 5) }),
      ],
    });
    const titles = Object.fromEntries(trashEntries(e, NOW).map((x) => [x.root.batch, x.title]));
    expect(titles).toEqual({
      ba: "List “Alone”",
      bb: "List “Busy” and 2 tasks",
      bc: "List “Parent” and 1 list",
      bd: "List “Both”, 2 lists and 3 tasks",
      bf: "List “One” and 1 task",
    });
  });

  it("a task: alone and with subtasks", () => {
    const e = fakeEngine({
      lists: [list("inbox")],
      tasks: [
        task("m", { listId: "inbox", title: "Buy milk", ...gone("bm", 1) }),
        task("p", { listId: "inbox", title: "Plan", ...gone("bp", 2) }),
        task("p1", { listId: "inbox", parentTaskId: "p", ...gone("bp", 2) }),
        task("p2", { listId: "inbox", parentTaskId: "p", ...gone("bp", 2) }),
        task("p2a", { listId: "inbox", parentTaskId: "p2", ...gone("bp", 2) }),
        task("q", { listId: "inbox", title: "Solo", ...gone("bq", 3) }),
        task("q1", { listId: "inbox", parentTaskId: "q", ...gone("bq", 3) }),
      ],
    });
    const titles = Object.fromEntries(trashEntries(e, NOW).map((x) => [x.root.batch, x.title]));
    expect(titles).toEqual({ bm: "“Buy milk”", bp: "“Plan” and 3 subtasks", bq: "“Solo” and 1 subtask" });
  });

  it("a note root is marked `note` (its entry shows the note mark); a task, a list and a tag are not (notes spec §5.2)", () => {
    const e = fakeEngine({
      lists: [list("inbox"), list("l", { name: "Work", ...gone("bl", 4) })],
      tasks: [
        task("n", { listId: "inbox", title: "A thought", status: TaskStatus.NOTE, ...gone("bn", 1) }),
        task("m", { listId: "inbox", title: "Buy milk", status: TaskStatus.TODO, ...gone("bm", 2) }),
      ],
      tags: [tag("u", { name: "urgent", ...gone("bu", 3) })],
    });
    const notes = Object.fromEntries(trashEntries(e, NOW).map((x) => [x.root.batch, x.note]));
    expect(notes).toEqual({ bn: true, bm: undefined, bl: undefined, bu: undefined });
  });

  it("a tag", () => {
    const e = fakeEngine({ lists: [list("inbox")], tags: [tag("u", { name: "urgent", ...gone("bu", 1) })] });
    expect(trashEntries(e, NOW)[0]).toMatchObject({ root: { kind: "tag", id: "u", batch: "bu" }, title: "Tag “urgent”" });
  });

  it("a goal, with its check-ins counted (goals spec §4.4); singular form; none while its delete is pending", () => {
    const checkins = (goalId: string, batch: string, n: number) => Array.from({ length: n }, (_, i) => goalCheckin(`${goalId}-c${i}`, goalId, gone(batch, 1)));
    const e = fakeEngine({
      goals: [goal("a", { title: "Run", ...gone("ba", 1) }), goal("b", { title: "Read", ...gone("bb", 2) }), goal("c", { title: "Save", ...gone("bc", 3) })],
      goalCheckins: [...checkins("a", "ba", 3), ...checkins("b", "bb", 1)],
    });
    expect(trashEntries(e, NOW).map((x) => [x.root, x.title])).toEqual([
      [{ kind: "goal", id: "a", batch: "ba" }, "Goal “Run” and 3 check-ins"],
      [{ kind: "goal", id: "b", batch: "bb" }, "Goal “Read” and 1 check-in"],
      [{ kind: "goal", id: "c", batch: "bc" }, "Goal “Save”"],
    ]);
  });

  it("an empty name reads Untitled list / task / tag", () => {
    const e = fakeEngine({
      lists: [list("inbox"), list("l", { name: "", ...gone("bl", 1) })],
      tasks: [task("t", { listId: "inbox", title: "", ...gone("bt", 2) }), task("t1", { listId: "inbox", parentTaskId: "t", title: "", ...gone("bt", 2) })],
      tags: [tag("g", { name: "", ...gone("bg", 3) })],
    });
    const titles = Object.fromEntries(trashEntries(e, NOW).map((x) => [x.root.batch, x.title]));
    expect(titles).toEqual({ bl: "Untitled list", bt: "Untitled task and 1 subtask", bg: "Untitled tag" });
  });

  it("a pending delete holds only its root: no count is claimed (the engine shows the rest once the server answers)", () => {
    const e = fakeEngine({
      lists: [list("inbox"), list("w", { name: "Work", ...gone("bw", 0) })],
      tasks: [task("w1", { listId: "w" })], // not in the batch yet
    });
    expect(trashEntries(e, NOW)[0]!.title).toBe("List “Work”");
  });

  it("displays clean titles for trashed tasks with markdown links (and nested blockedBy parents)", () => {
    const e = fakeEngine({
      lists: [list("inbox")],
      tasks: [
        task("p", { listId: "inbox", title: "[Parent\\. Link](https://parent.example)", ...gone("bp", 1) }),
        task("c", { listId: "inbox", parentTaskId: "p", title: "[Millco — Partner\\. Remote](https://bymillco.com/)", ...gone("bc", 2) }),
      ],
    });
    const byBatch = Object.fromEntries(trashEntries(e, NOW).map((x) => [x.root.batch, x]));
    expect(byBatch.bp!.title).toBe("“Parent. Link”");
    expect(byBatch.bc!.title).toBe("“Millco — Partner. Remote”");
    expect(byBatch.bc!.blockedBy).toBe("“Parent. Link”");
  });
});

describe("trashEntries: meta (A19, A35)", () => {
  const meta = (days: number, extra = 0) => {
    const e = fakeEngine({ lists: [list("inbox")], tags: [tag("g", { name: "x", ...gone("b", days, extra) })] });
    return trashEntries(e, NOW)[0]!.meta;
  };

  it("Deleted today / yesterday / N days ago, with the days left", () => {
    expect(meta(0, 3_600_000)).toBe("Deleted today · 30 days left");
    expect(meta(1, 3_600_000)).toBe("Deleted yesterday · 29 days left");
    expect(meta(3)).toBe("Deleted 3 days ago · 27 days left");
  });

  it("1 day left, singular", () => {
    expect(meta(29, 3_600_000)).toBe("Deleted 29 days ago · 1 day left");
  });

  it("Deleted for good today at 0 days left", () => {
    expect(meta(30)).toBe("Deleted 30 days ago · Deleted for good today");
    expect(meta(33)).toBe("Deleted 33 days ago · Deleted for good today");
  });
});

describe("trashEntries: nested, hidden, skipped, order", () => {
  const e = fakeEngine({
    lists: [
      list("inbox"),
      list("work", { name: "Work", ...gone("bl", 5) }),
      list("sub", { name: "Sub", parentId: "work", ...gone("bl", 5) }),
      list("nameless", { name: "", ...gone("bn", 6) }),
      list("live", { name: "Live" }),
    ],
    tasks: [
      task("w1", { listId: "work", ...gone("bl", 5) }),
      // Deleted before its list: nested in "bl".
      task("old", { listId: "sub", title: "Old", ...gone("bt", 9) }),
      task("old2", { listId: "nameless", title: "Older", ...gone("bt2", 12) }),
      // A task whose list is gone from the store (being purged).
      task("orphan", { listId: "vanished", title: "Orphan", ...gone("bx", 1) }),
      // Two roots in one batch.
      task("r1", { listId: "live", ...gone("b2", 2) }),
      task("r2", { listId: "live", ...gone("b2", 2) }),
      task("fresh", { listId: "live", title: "Fresh", ...gone("bf", 0, 1000) }),
    ],
  });
  const entries = trashEntries(e, NOW);

  it("a won't-do root is marked `wontDo` (its entry shows the ✕); a done or open task is not (Won't do 2026-11-22)", () => {
    const e = fakeEngine({
      lists: [list("inbox")],
      tasks: [
        task("w", { listId: "inbox", title: "Skipped", status: TaskStatus.WONT_DO, ...gone("bw", 1) }),
        task("d", { listId: "inbox", title: "Done", status: TaskStatus.DONE, ...gone("bd", 2) }),
        task("m", { listId: "inbox", title: "Buy milk", status: TaskStatus.TODO, ...gone("bm", 3) }),
      ],
    });
    const marks = Object.fromEntries(trashEntries(e, NOW).map((x) => [x.root.batch, x.wontDo]));
    expect(marks).toEqual({ bw: true, bd: undefined, bm: undefined });
  });

  it("a nested entry is listed, blocked by its container, with the nested note instead of the days left", () => {
    const x = entries.find((n) => n.root.batch === "bt")!;
    expect(x.title).toBe("“Old”");
    expect(x.blockedBy).toBe("“Sub”");
    expect(x.meta).toBe("Deleted 9 days ago · In “Sub”, which is in the trash");
    expect(entries.find((n) => n.root.batch === "bt2")!.blockedBy).toBe("Untitled list");
    expect(entries.find((n) => n.root.batch === "bl")!.blockedBy).toBeUndefined();
  });

  it("an entry whose container is missing and a batch with two roots are skipped", () => {
    expect(entries.map((n) => n.root.batch)).not.toContain("bx");
    expect(entries.map((n) => n.root.batch)).not.toContain("b2");
  });

  it("newest deletion first, with deletedAt", () => {
    expect(entries.map((n) => n.root.batch)).toEqual(["bf", "bl", "bn", "bt", "bt2"]);
    expect(entries[0]!.deletedAt).toBe(NOW - 1000);
  });
});
