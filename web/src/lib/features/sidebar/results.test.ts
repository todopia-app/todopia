import { describe, expect, it } from "vitest";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { ScheduleKind, TaskStatus, type List, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import type { SearchHit, SearchResult } from "../../search";
import { list, task } from "../../../../test/sync-fixtures";
import { nextStop, nextTaskStop, resultMeta, resultRows, survivingStop } from "./results";

const hit = (id: string, over: Partial<SearchHit> = {}): SearchHit => ({ id, score: 1, terms: [], inTitle: true, ...over });
const answer = (open: string[], done: string[], totals: { open?: number; done?: number } = {}): SearchResult => ({
  open: open.map((id) => hit(id)),
  done: done.map((id) => hit(id)),
  openTotal: totals.open ?? open.length,
  doneTotal: totals.done ?? done.length,
});
const all = () => true;
const keys = (rows: ReturnType<typeof resultRows>) => rows.map((r) => (r.kind === "task" ? r.key : `${r.key}(${r.count})`));

describe("resultRows", () => {
  it("lists the open hits, then a collapsed Completed (doneTotal) without its rows", () => {
    expect(keys(resultRows(answer(["a", "b"], [], { done: 7 }), false, all))).toEqual(["o:a", "o:b", "toggle(7)"]);
  });

  it("shows the done rows under an open toggle", () => {
    const rows = resultRows(answer(["a"], ["x", "y"]), true, all);
    expect(keys(rows)).toEqual(["o:a", "toggle(2)", "c:x", "c:y"]);
    expect(rows[1]).toMatchObject({ kind: "toggle", open: true });
  });

  it("has no toggle when no done task matches", () => {
    expect(keys(resultRows(answer(["a"], []), true, all))).toEqual(["o:a"]);
  });

  it("ends with a footer counting the hits past the caps of the shown sections", () => {
    expect(keys(resultRows(answer(["a"], [], { open: 130, done: 5 }), false, all))).toEqual(["o:a", "toggle(5)", "more(129)"]);
    expect(keys(resultRows(answer(["a"], ["x"], { open: 1, done: 140 }), true, all))).toEqual(["o:a", "toggle(140)", "c:x", "more(139)"]);
    // Completed open but its rows not asked yet (the re-ask is on its way): nothing counts as more.
    expect(keys(resultRows(answer(["a"], [], { open: 1, done: 140 }), true, all))).toEqual(["o:a", "toggle(140)"]);
  });

  it("skips hits whose task is gone or trashed", () => {
    const live = (id: string) => id !== "b" && id !== "y";
    expect(keys(resultRows(answer(["a", "b"], ["x", "y"]), true, live))).toEqual(["o:a", "toggle(2)", "c:x"]);
  });
});

describe("resultMeta", () => {
  const lists = new Map<string, List>([
    ["w", list("w", { name: "Work", color: "blue" })],
    ["gone", list("gone", { name: "Old", color: "red", deletedAt: timestampFromMs(1) })],
  ]);
  const parent = task("p", { title: "Plan the trip", listId: "w" });
  const src = (...ts: Task[]) => ({ lists, tasks: new Map([parent, ...ts].map((t) => [t.id, t])) });

  it("shows the list, the schedule's label and the parent of a subtask", () => {
    const t = task("t", { listId: "w", parentTaskId: "p", scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    expect(resultMeta(t, hit("t"), src(t), "UTC", false)).toEqual({ hue: "blue", text: "Work · Mon 16 Nov · in Plan the trip" });
  });

  it("shows the completion date of a done task without a schedule", () => {
    const t = task("t", { listId: "w", status: TaskStatus.DONE, completedAt: timestampFromMs(Date.UTC(2025, 2, 3, 12)) });
    expect(resultMeta(t, hit("t"), src(t), "UTC", false)).toEqual({ hue: "blue", text: "Work · Done 3 Mar 2025" });
  });

  it("shows the closing date of a won't-do task without a schedule (Won't do 2026-11-22)", () => {
    const t = task("t", { listId: "w", status: TaskStatus.WONT_DO, completedAt: timestampFromMs(Date.UTC(2025, 2, 3, 12)) });
    expect(resultMeta(t, hit("t"), src(t), "UTC", false)).toEqual({ hue: "blue", text: "Work · Won't do 3 Mar 2025" });
  });

  it("shows only the list for an open task without a schedule; a trashed list has neither name nor hue", () => {
    expect(resultMeta(task("t", { listId: "w" }), hit("t"), src(), "UTC", false)).toEqual({ hue: "blue", text: "Work" });
    expect(resultMeta(task("t", { listId: "gone" }), hit("t"), src(), "UTC", false)).toEqual({ hue: "neutral", text: "" });
  });

  it("marks a backlog task's meta (M5a A17), with the list line or the snippet", () => {
    const t = task("t", { listId: "w", status: TaskStatus.BACKLOG });
    expect(resultMeta(t, hit("t"), src(t), "UTC", false)).toEqual({ hue: "blue", text: "Work", backlog: true });
    const snippet = { text: "…later", ranges: [] as [number, number][] };
    expect(resultMeta(t, hit("t", { inTitle: false, snippet }), src(t), "UTC", false)).toEqual({ hue: "blue", snippet, backlog: true });
    // Not backlog: no mark.
    expect(resultMeta(task("u", { listId: "w" }), hit("u"), src(), "UTC", false)).not.toHaveProperty("backlog");
  });

  it("shows the snippet instead for a description-only hit", () => {
    const snippet = { text: "…the passport renewal form", ranges: [[5, 13]] as [number, number][] };
    const t = task("t", { listId: "w", parentTaskId: "p" });
    expect(resultMeta(t, hit("t", { inTitle: false, snippet }), src(t), "UTC", false)).toEqual({ hue: "blue", snippet });
    // A title hit keeps the list line even when a snippet came along.
    expect(resultMeta(t, hit("t", { inTitle: true, snippet: { text: "x", ranges: [] } }), src(t), "UTC", false)).toMatchObject({
      text: "Work · in Plan the trip",
    });
  });
});

describe("nextTaskStop", () => {
  const rows = resultRows(answer(["a", "b"], ["x"], { open: 200 }), true, all);
  const key = (i: number | undefined) => (i === undefined ? undefined : rows[i]?.key);

  it("steps over the task rows only (j / k), skipping the toggle and the footer, and stops at the ends", () => {
    expect(key(nextTaskStop(rows, 0, 1))).toBe("o:b");
    expect(key(nextTaskStop(rows, 1, 1))).toBe("c:x");
    expect(nextTaskStop(rows, 3, 1)).toBeUndefined();
    expect(key(nextTaskStop(rows, 3, -1))).toBe("o:b");
    expect(nextTaskStop(rows, 0, -1)).toBeUndefined();
  });

  it("starts before the first row (-1) or after the last (length)", () => {
    expect(key(nextTaskStop(rows, -1, 1))).toBe("o:a");
    expect(key(nextTaskStop(rows, rows.length, -1))).toBe("c:x");
    // A start past either end (k in a scroller taller than its rows) counts as that end.
    expect(key(nextTaskStop(rows, rows.length + 9, -1))).toBe("c:x");
    expect(key(nextTaskStop(rows, -5, 1))).toBe("o:a");
  });
});

describe("nextStop", () => {
  const rows = resultRows(answer(["a", "b"], ["x"], { open: 200 }), true, all);

  it("walks the task rows and the toggle, never the footer", () => {
    expect(nextStop(rows, "o:a", 1)).toBe("o:b");
    expect(nextStop(rows, "o:b", 1)).toBe("toggle");
    expect(nextStop(rows, "toggle", 1)).toBe("c:x");
    expect(nextStop(rows, "c:x", 1)).toBeUndefined();
    expect(nextStop(rows, "c:x", -1)).toBe("toggle");
  });

  it("goes back to the field above the first row; an unknown key goes nowhere", () => {
    expect(nextStop(rows, "o:a", -1)).toBe("field");
    expect(nextStop(rows, "more", 1)).toBeUndefined();
    expect(nextStop(rows, "o:zzz", 1)).toBeUndefined();
  });
});

describe("survivingStop", () => {
  const before = resultRows(answer(["a", "b", "c"], ["x"]), true, all);
  const without = (...gone: string[]) => resultRows(answer(["a", "b", "c"], ["x"]), true, (id) => !gone.includes(id));

  it("keeps a row that is still there, else takes the next stop, else the previous one", () => {
    expect(survivingStop(before, before, "o:b")).toBe("o:b");
    expect(survivingStop(before, without("b"), "o:b")).toBe("o:c");
    expect(survivingStop(before, without("c"), "o:c")).toBe("toggle");
    expect(survivingStop(before, without("x"), "c:x")).toBe("toggle");
  });

  it("answers undefined when no stop survives or the key was no stop", () => {
    const one = resultRows(answer(["a"], []), false, all);
    expect(survivingStop(one, resultRows(answer(["a"], []), false, () => false), "o:a")).toBeUndefined();
    expect(survivingStop(before, before, "more")).toBeUndefined();
  });
});
