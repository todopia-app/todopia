import { describe, expect, it } from "vitest";
import type { Task, TaskTag } from "../core/pb/todopia/sync/v1/entities_pb";
import { gather, type ArchivePort } from "./archive";
import type { ArchiveKind, ArchiveRow } from "./persistence";
import { task, taskTag } from "../../../test/sync-fixtures";

// `gather` (plan R4): the rows an admission or a promotion brings into the store, read from the
// device archive through a small port.

function port(rows: ArchiveRow[]): ArchivePort & { calls: string[] } {
  const calls: string[] = [];
  const owner = (r: ArchiveRow) => (r.kind === "task" ? (r.row as Task).parentTaskId : (r.row as TaskTag).taskId);
  const order = (a: ArchiveRow, b: ArchiveRow) =>
    a.kind === b.kind ? (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0) : a.kind < b.kind ? -1 : 1;
  return {
    calls,
    archiveGet: async (ws, keys) => {
      calls.push(`get ${keys.map((k) => k.id).join(",")}`);
      expect(ws).toBe("w");
      return keys.flatMap((k) => rows.filter((r) => r.kind === k.kind && r.row.id === k.id));
    },
    archiveByOwner: async (ws, owners) => {
      calls.push(`owned ${owners.join(",")}`);
      expect(ws).toBe("w");
      return [...new Set(owners)].flatMap((o) => rows.filter((r) => owner(r) === o).sort(order));
    },
  };
}

const t = (id: string, parentTaskId = ""): ArchiveRow => ({ kind: "task", row: task(id, { parentTaskId }), rev: 7n });
const l = (taskId: string, tagId: string): ArchiveRow => ({ kind: "task_tag", row: taskTag(taskId, tagId), rev: 7n });
const keys = (rows: readonly ArchiveRow[]) => rows.map((r) => `${r.kind}:${r.row.id}`).sort();
const none = () => false;

describe("gather", () => {
  it("brings a task, its archived parent chain up to a held parent, and the chain's links", async () => {
    // held <- a <- b <- x (x asked); every archived ancestor and its link comes, the held one does not
    const p = port([t("a", "held"), t("b", "a"), t("x", "b"), l("a", "g1"), l("b", "g2"), t("sibling", "b")]);
    const held = (kind: ArchiveKind, id: string) => kind === "task" && id === "held";
    const got = await gather(p, "w", ["x"], held);
    expect(keys(got)).toEqual(["task:a", "task:b", "task:x", "task_tag:a:g1", "task_tag:b:g2"]);
  });

  it("stops the parent chain at a missing parent", async () => {
    const p = port([t("b", "gone"), t("x", "b")]);
    expect(keys(await gather(p, "w", ["x"], none))).toEqual(["task:b", "task:x"]);
  });

  it("brings a 3-level subtree breadth-first and the links of every gathered task", async () => {
    const p = port([
      t("x"),
      t("c1", "x"),
      t("c2", "x"),
      t("g1", "c1"),
      t("gg1", "g1"),
      l("x", "a"),
      l("c2", "b"),
      l("gg1", "c"),
      t("other"),
      l("other", "a"),
    ]);
    const got = await gather(p, "w", ["x"], none);
    expect(keys(got)).toEqual([
      "task:c1",
      "task:c2",
      "task:g1",
      "task:gg1",
      "task:x",
      "task_tag:c2:b",
      "task_tag:gg1:c",
      "task_tag:x:a",
    ]);
  });

  it("skips held rows and does not descend below a held subtask", async () => {
    const p = port([t("x"), t("c1", "x"), t("c2", "x"), t("g1", "c2"), l("x", "a"), l("x", "b")]);
    const held = (kind: ArchiveKind, id: string) =>
      (kind === "task" && id === "c2") || (kind === "task_tag" && id === "x:b");
    expect(keys(await gather(p, "w", ["x"], held))).toEqual(["task:c1", "task:x", "task_tag:x:a"]);
  });

  it("returns each row once when asked ids share ancestors or contain each other", async () => {
    const p = port([t("p"), t("x", "p"), t("y", "p"), t("z", "x"), l("p", "g")]);
    const got = await gather(p, "w", ["x", "y", "z", "x"], none);
    expect(keys(got)).toEqual(["task:p", "task:x", "task:y", "task:z", "task_tag:p:g"]);
    expect(got).toHaveLength(new Set(keys(got)).size);
  });

  it("descends below a task that is both an asked task's subtask and another's ancestor", async () => {
    // x <- a <- {y, b}: asking x and y, the chain of y takes a; x's subtree must still reach b
    const rows = [t("x"), t("a", "x"), t("y", "a"), t("b", "a"), l("b", "g")];
    const want = ["task:a", "task:b", "task:x", "task:y", "task_tag:b:g"];
    expect(keys(await gather(port(rows), "w", ["x", "y"], none))).toEqual(want);
    expect(keys(await gather(port(rows), "w", ["y", "x"], none))).toEqual(want);
    expect(keys(await gather(port(rows), "w", ["x"], none))).toEqual(want);
  });

  it("ignores an id the archive does not hold", async () => {
    const p = port([t("x"), l("x", "g")]);
    expect(keys(await gather(p, "w", ["nope", "x"], none))).toEqual(["task:x", "task_tag:x:g"]);
    expect(await gather(p, "w", ["nope"], none)).toEqual([]);
  });

  it("for a held id gathers its archived subtree and links, and its parent chain through parentOf", async () => {
    // x is held (a delta brought it in); its parent, its subtask and its link are archived
    const p = port([t("p"), t("c", "x"), l("x", "g"), l("p", "h"), t("sib", "p")]);
    const held = (kind: ArchiveKind, id: string) => kind === "task" && id === "x";
    const got = await gather(p, "w", ["x"], held, (id) => (id === "x" ? "p" : undefined));
    expect(keys(got)).toEqual(["task:c", "task:p", "task_tag:p:h", "task_tag:x:g"]);
  });

  it("stops the parent chain after 10 levels", async () => {
    const chain = [t("a0")];
    for (let i = 1; i <= 12; i++) chain.push(t(`a${i}`, `a${i - 1}`));
    const got = await gather(port(chain), "w", ["a12"], none);
    expect(keys(got)).toEqual(["task:a10", "task:a11", "task:a12", "task:a2", "task:a3", "task:a4", "task:a5", "task:a6", "task:a7", "task:a8", "task:a9"]);
  });

  it("asks nothing for an empty id list", async () => {
    const p = port([t("x")]);
    expect(await gather(p, "w", [], none)).toEqual([]);
    expect(p.calls).toEqual([]);
  });
});
