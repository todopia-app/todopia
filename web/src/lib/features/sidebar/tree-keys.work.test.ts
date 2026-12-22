import { jsWork } from "../../../../test/js-work";
import { describe, expect, it } from "vitest";
import { ListKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { sidebarRows, type Row } from "../../model/sidebar";
import { fakeEngine } from "../../../../test/commands-fixtures";
import { list, task } from "../../../../test/sync-fixtures";
import { nextTaskRow } from "./rows";
import { treeKey } from "./tree-keys";

// Two row arrays of 10 000 tasks: 200 lists with 50 tasks each (a realistic tree), and the Inbox holding them all (the
// worst parent walk: `←` on its add row passes every task row).
const pad = (n: number, w: number) => String(n).padStart(w, "0");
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

describe("the tree keys' work", () => {
  it("j / k and every tree key stay near the row they start from", () => {
    const rows = tree();
    expect(rows.length).toBeGreaterThan(10_000);
    let worst = 0;
    for (let i = 0, at = 0; i < 60; i++) {
      at = (at * 7919 + 13) % rows.length;
      worst = Math.max(worst, jsWork(() => nextTaskRow(rows, at, i % 2 ? 1 : -1)), jsWork(() => treeKey(rows, at, KEYS[i % KEYS.length]!)));
    }
    expect(worst).toBeLessThanOrEqual(500);
  });

  it("the worst walk passes each of 10 000 rows once", () => {
    const lists: Row[] = Array.from({ length: 10_000 }, (_, i) => ({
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
    const inbox = inboxOnly();
    const add = inbox.findIndex((r) => r.kind === "add-task");
    expect.soft(jsWork(() => nextTaskRow(lists, -1, 1)), "no task to stop at").toBeLessThanOrEqual(36_000);
    expect.soft(jsWork(() => treeKey(inbox, add, "ArrowLeft")), "the Inbox's parent walk").toBeLessThanOrEqual(110_000);
    expect.soft(jsWork(() => treeKey(inbox, 0, "End")), "End").toBeLessThanOrEqual(10);
  });
});
