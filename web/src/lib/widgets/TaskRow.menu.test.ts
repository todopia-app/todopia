import { describe, expect, it } from "vitest";
import { TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { repeating, task } from "../../../test/sync-fixtures";
import type { MenuEntry } from "./CommandMenuView.svelte";
import { setMenuEntries, taskMenuEntries } from "./TaskRow.svelte";

// The task's command menu (context menus 2026-12-20): its groups in order, "—" the hairline between them.

/** The quick bar's tiles: their commands with their short words. */
const bar = (entries: readonly MenuEntry[]) => entries.flatMap((e) => ("id" in e && e.inline === "Quick actions" ? [[e.id, e.short]] : []));
/** The entries as ids, the four priorities as one, "—" a divider. The menu itself drops the unavailable and the empty groups. */
const shape = (entries: readonly MenuEntry[]) => {
  const out = entries.map((e) => ("divider" in e ? "—" : "header" in e ? `header:${e.header}` : e.id));
  return out.filter((id, i) => id !== "task.setPriority" || out[i - 1] !== id);
};
const find = (entries: readonly MenuEntry[], id: string) => entries.find((e) => "id" in e && e.id === id);

const EDIT = ["task.newSubtask", "task.startRename", "task.pickCover", "task.useListCover", "task.removeCover"];

describe("taskMenuEntries", () => {
  it("a to-do: the quick bar, the priority, the edits, where it goes, Delete alone last", () => {
    expect(shape(taskMenuEntries(task("a", { status: TaskStatus.TODO })))).toEqual([
      "task.toggleDone",
      "task.toggleWontDo",
      "task.duplicate",
      "—",
      "task.setPriority",
      "—",
      ...EDIT,
      "—",
      "task.pickList",
      "task.toggleBacklog",
      "task.toNote",
      "—",
      "task.delete",
    ]);
    expect(bar(taskMenuEntries(task("a", { status: TaskStatus.TODO })))).toEqual([
      ["task.toggleDone", "Complete"],
      ["task.toggleWontDo", "Won't do"],
      ["task.duplicate", "Duplicate"],
    ]);
  });

  it("the priorities are one line, High to None, the task's own checked", () => {
    const line = taskMenuEntries(task("a", { priority: 2 })).filter((e) => "id" in e && e.id === "task.setPriority");
    expect(line).toEqual([3, 2, 1, 0].map((priority) => ({ id: "task.setPriority", args: { id: "a", priority }, inline: "Priority", checked: priority === 2 })));
  });

  it("a series offers Skip after the edits; an occurrence acts on itself and adds Edit separately after it", () => {
    const t = repeating("t1", "FREQ=DAILY", "2026-11-16");
    const s = shape(taskMenuEntries(t));
    expect(s.slice(s.indexOf("task.removeCover") + 1, s.indexOf("task.pickList"))).toEqual(["task.skipOccurrence", "—"]);
    expect(shape(taskMenuEntries(t))).not.toContain("task.detachOccurrence");
    const e = taskMenuEntries(t, "2026-11-18");
    expect(shape(e)[shape(e).indexOf("task.skipOccurrence") + 1]).toBe("task.detachOccurrence");
    for (const id of ["task.duplicate", "task.toggleDone", "task.toggleWontDo", "task.delete", "task.skipOccurrence", "task.detachOccurrence"]) {
      expect(find(e, id), id).toMatchObject({ args: { id: "t1", occurrence: "2026-11-18" } });
    }
    for (const id of ["task.startRename", "task.pickList", "task.toggleBacklog", "task.pickCover"]) expect(find(e, id), id).toMatchObject({ args: { id: "t1" } });
  });

  it("a closed task's closing command is marked as the one that reopens it; a won't-do task lists one Reopen, Won't do's", () => {
    const done = taskMenuEntries(task("d", { status: TaskStatus.DONE }));
    expect(find(done, "task.toggleDone")).toMatchObject({ reopens: true, short: "Reopen" });
    expect(find(done, "task.toggleWontDo")).toMatchObject({ reopens: false, short: "Won't do" });
    const w = taskMenuEntries(task("w", { status: TaskStatus.WONT_DO }));
    expect(bar(w)).toEqual([["task.toggleWontDo", "Reopen"], ["task.duplicate", "Duplicate"]]);
    expect(find(w, "task.toggleWontDo")).toMatchObject({ reopens: true });
  });

  it("a note has no quick bar and no priority, Duplicate among its edits, and Convert to task (notes spec §5.1, §5.3)", () => {
    const list = shape(taskMenuEntries(task("n", { status: TaskStatus.NOTE })));
    expect(list[list.indexOf("task.toggleBacklog") + 1]).toBe("task.toTask");
    expect(bar(taskMenuEntries(task("n", { status: TaskStatus.NOTE })))).toEqual([]);
    expect(list.slice(0, 3)).toEqual(["task.newSubtask", "task.startRename", "task.duplicate"]);
    expect(list.slice(-2)).toEqual(["—", "task.delete"]);
    for (const id of ["task.toNote", "task.setPriority", "task.toggleDone", "task.toggleWontDo"]) expect(list, id).not.toContain(id);
    for (const id of [...EDIT, "task.pickList"]) expect(list, id).toContain(id);
  });
});

describe("setMenuEntries", () => {
  it("holds the set forms in the task menu's order, the priorities unchecked, over the subjects alone", () => {
    const items = [{ id: "a" }, { id: "r", occurrence: "2026-11-20" }];
    // Selection items shed their `surface` and `key`: the set forms take subjects.
    const entries = setMenuEntries(items.map((i) => ({ ...i, surface: "calendar" as const, key: "x" })));
    expect(shape(entries)).toEqual([
      "task.toggleDone",
      "task.toggleWontDo",
      "task.duplicate",
      "—",
      "task.setPriority",
      "—",
      "task.pickList",
      "task.toggleBacklog",
      "task.toNote",
      "task.toTask",
      "—",
      "task.delete",
    ]);
    for (const e of entries) if ("id" in e) expect(e.args, e.id).toMatchObject({ items });
    expect(entries.some((e) => "checked" in e)).toBe(false);
  });

  it("a set of only won't-do tasks holds one Reopen, Won't do's; a set of closed ones keeps both, Complete's reopening", () => {
    const set = [{ id: "a" }, { id: "b" }];
    expect(bar(setMenuEntries(set, "wont_do"))).toEqual([["task.toggleWontDo", "Reopen"], ["task.duplicate", "Duplicate"]]);
    expect(find(setMenuEntries(set, "wont_do"), "task.toggleWontDo")).toMatchObject({ reopens: true });
    expect(find(setMenuEntries(set, "closed"), "task.toggleDone")).toMatchObject({ reopens: true });
    expect(find(setMenuEntries(set, "closed"), "task.toggleWontDo")).toMatchObject({ reopens: false });
    expect(find(setMenuEntries(set), "task.toggleDone")).toMatchObject({ reopens: false });
  });
});
