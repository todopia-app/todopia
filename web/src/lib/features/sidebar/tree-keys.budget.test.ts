import { describe, expect, it } from "vitest";
import { ListKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { sidebarRows, type Row } from "../../model/sidebar";
import { fakeEngine } from "../../../../test/commands-fixtures";
import { list, task } from "../../../../test/sync-fixtures";
import { nextTaskRow } from "./rows";
import { treeKey } from "./tree-keys";

// Budget of M4c spec §11.2: `nextTaskRow` (j / k) and `treeKey` (the tree keys) over 10 000 rows
// <= 1 ms p95 per call. Two row arrays: 200 lists with 50 tasks each (a realistic tree), and the
// Inbox holding all 10 000 tasks (the worst parent walk: `←` on its add row scans every task row).
// Plus the worst `nextTaskRow`: 10 000 list rows and no task to stop at. Numbers are printed.

const pad = (n: number, w: number) => String(n).padStart(w, "0");
const percentiles = (times: number[]) => {
  times.sort((a, b) => a - b);
  return { p50: times[Math.floor(times.length / 2)]!, p95: times[Math.floor(times.length * 0.95)]!, max: times.at(-1)! };
};
const opts = { groupBy: "list" as const, collapsed: new Set<string>(), doneOpen: new Set<string>(), lingering: new Set<string>() };

function tree(): Row[] {
  const lists = [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" })];
  for (let i = 0; i < 199; i++) lists.push(list(`l${pad(i, 3)}`, { sortKey: `a${pad(i, 3)}` }));
  const tasks = Array.from({ length: 10_000 }, (_, i) =>
    task(`t${pad(i, 5)}`, { listId: lists[i % lists.length]!.id, sortKey: `a${pad(i, 5)}`, status: TaskStatus.TODO }),
  );
  return sidebarRows(fakeEngine({ lists, tasks }), opts);
}

function inboxOnly(): Row[] {
  const tasks = Array.from({ length: 10_000 }, (_, i) =>
    task(`t${pad(i, 5)}`, { listId: "inbox", sortKey: `a${pad(i, 5)}`, status: TaskStatus.TODO }),
  );
  return sidebarRows(fakeEngine({ lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "a0" })], tasks }), opts);
}

const KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"];

function time(fn: () => unknown, runs: number): number[] {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  return times;
}

describe("tree keys budget", () => {
  it("nextTaskRow over 10 000 rows <= 1 ms p95", () => {
    const rows = tree();
    const flat: Row[] = Array.from({ length: 10_000 }, (_, i) => ({
      kind: "list",
      key: `l:${i}`,
      id: String(i),
      depth: 1,
      inbox: false,
      collapsed: true,
      openCount: 0,
      topCount: 0,
      hue: "neutral",
    }));
    expect(rows.length).toBeGreaterThan(10_000);
    let n = 0;
    const times = [
      ...time(() => nextTaskRow(rows, (n = (n * 7919 + 13) % rows.length), n % 2 ? 1 : -1), 400),
      ...time(() => nextTaskRow(flat, -1, 1), 100),
      ...time(() => nextTaskRow(flat, flat.length, -1), 100),
    ];
    const { p50, p95, max } = percentiles(times);
    console.log(`[budget] nextTaskRow (${rows.length} rows; worst: 10 000 without a task): p50=${p50.toFixed(4)} ms p95=${p95.toFixed(4)} ms max=${max.toFixed(4)} ms`);
    expect(p95).toBeLessThanOrEqual(1);
  });

  it("treeKey over 10 000 rows <= 1 ms p95", () => {
    const rows = tree();
    const inbox = inboxOnly();
    const add = inbox.findIndex((r) => r.kind === "add-task");
    const last = inbox.length - 1;
    let n = 0;
    const times = [
      ...time(() => {
        n = (n * 7919 + 13) % rows.length;
        return treeKey(rows, n, KEYS[n % KEYS.length]!);
      }, 600),
      // The parent walks over every task row of the Inbox.
      ...time(() => treeKey(inbox, add, "ArrowLeft"), 100),
      ...time(() => treeKey(inbox, last, "ArrowLeft"), 100),
      ...time(() => treeKey(inbox, 0, "End"), 100),
    ];
    const { p50, p95, max } = percentiles(times);
    console.log(`[budget] treeKey (${rows.length} rows; worst: the Inbox's 10 000-task parent walk): p50=${p50.toFixed(4)} ms p95=${p95.toFixed(4)} ms max=${max.toFixed(4)} ms`);
    expect(p95).toBeLessThanOrEqual(1);
  });
});
