import { describe, expect, it } from "vitest";
import { TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { task } from "../../../test/sync-fixtures";
import { setMenuEntries, taskMenuEntries } from "./TaskRow.svelte";

// The task's command menu (notes spec §5.1, §5.3): a note offers Convert to task and no Priority group.

const ids = (entries: readonly ({ id: string } | { header: string })[]) => entries.map((e) => ("id" in e ? e.id : `header:${e.header}`));

describe("taskMenuEntries", () => {
  it("a to-do holds Convert to note right after Move to backlog, and the Priority group", () => {
    const list = ids(taskMenuEntries(task("a", { status: TaskStatus.TODO })));
    expect(list[list.indexOf("task.toggleBacklog") + 1]).toBe("task.toNote");
    expect(list).not.toContain("task.toTask");
    expect(list.filter((id) => id === "task.setPriority")).toHaveLength(4);
    expect(list).toContain("header:Priority");
  });

  it("Won't do holds the place right after Complete; a note's menu has none (Won't do 2026-11-22)", () => {
    const list = ids(taskMenuEntries(task("a", { status: TaskStatus.TODO })));
    expect(list[list.indexOf("task.toggleDone") + 1]).toBe("task.toggleWontDo");
    expect(ids(taskMenuEntries(task("w", { status: TaskStatus.WONT_DO })))).toContain("task.toggleWontDo");
    expect(ids(taskMenuEntries(task("a"), "2026-11-23"))).toContain("task.toggleWontDo");
    expect(ids(taskMenuEntries(task("n", { status: TaskStatus.NOTE })))).not.toContain("task.toggleWontDo");
  });

  it("a won't-do task's menu holds one Reopen, Won't do's: Complete would read Reopen too (Won't do 2026-11-22)", () => {
    const list = ids(taskMenuEntries(task("w", { status: TaskStatus.WONT_DO })));
    expect(list).not.toContain("task.toggleDone");
    expect(list.filter((id) => id === "task.toggleWontDo")).toHaveLength(1);
    expect(list[list.indexOf("task.duplicate") + 1]).toBe("task.toggleWontDo");
  });

  it("a note holds Convert to task, and no Priority header or priority items", () => {
    const list = ids(taskMenuEntries(task("n", { status: TaskStatus.NOTE })));
    expect(list[list.indexOf("task.toggleBacklog") + 1]).toBe("task.toTask");
    expect(list).not.toContain("task.toNote");
    expect(list).not.toContain("task.setPriority");
    expect(list).not.toContain("header:Priority");
    // What stays.
    for (const id of ["task.startRename", "task.newSubtask", "task.duplicate", "task.pickList", "task.delete", "task.pickCover"]) expect(list, id).toContain(id);
  });
});

describe("setMenuEntries", () => {
  it("holds Won't do right after Complete, over the same items (Won't do 2026-11-22)", () => {
    const entries = setMenuEntries([{ id: "a" }, { id: "b" }]);
    const list = ids(entries);
    expect(list[list.indexOf("task.toggleDone") + 1]).toBe("task.toggleWontDo");
    expect(entries.find((e) => "id" in e && e.id === "task.toggleWontDo")).toMatchObject({ args: { items: [{ id: "a" }, { id: "b" }] } });
  });

  it("a set of only won't-do tasks holds one Reopen, Won't do's: Complete would read Reopen too (Won't do 2026-11-22)", () => {
    const list = ids(setMenuEntries([{ id: "a" }, { id: "b" }], true));
    expect(list).not.toContain("task.toggleDone");
    expect(list.filter((id) => id === "task.toggleWontDo")).toHaveLength(1);
    expect(list[0]).toBe("task.toggleWontDo");
    // Any other set keeps both.
    expect(ids(setMenuEntries([{ id: "a" }, { id: "b" }], false))).toContain("task.toggleDone");
  });

  it("holds both convert commands (the commands drop the one that matches nothing)", () => {
    const list = ids(setMenuEntries([{ id: "a" }, { id: "n" }]));
    expect(list).toContain("task.toNote");
    expect(list).toContain("task.toTask");
    expect(list.indexOf("task.toNote")).toBeLessThan(list.indexOf("task.toTask"));
    expect(setMenuEntries([{ id: "a" }, { id: "n" }]).find((e) => "id" in e && e.id === "task.toNote")).toMatchObject({ args: { items: [{ id: "a" }, { id: "n" }] } });
  });
});
