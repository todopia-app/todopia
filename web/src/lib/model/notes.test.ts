import { describe, expect, it } from "vitest";
import { TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { cover, list, task, ts } from "../../../test/sync-fixtures";
import { isBlankNote, notesInOrder } from "./notes";

const note = (id: string, over: Parameters<typeof task>[1] = {}) => task(id, { listId: "inbox", status: TaskStatus.NOTE, title: id, updatedAt: ts(1_000), ...over });
const names = (o: Parameters<typeof fakeEngine>[0]) => notesInOrder(fakeEngine({ ...o, lists: [list("inbox"), ...(o?.lists ?? [])] })).map((t) => t.id);

describe("notesInOrder", () => {
  it("has the pinned ones first, then the one changed last; one the server has not answered for is the newest", () => {
    const tasks = [note("old"), note("new", { updatedAt: ts(3_000) }), note("pinned", { pinned: true }), note("waiting", { updatedAt: undefined })];
    expect(names({ tasks })).toEqual(["pinned", "waiting", "new", "old"]);
  });

  it("takes notes of every list and under any task, and no task", () => {
    const tasks = [task("todo", { listId: "inbox" }), note("under", { parentTaskId: "todo" }), note("elsewhere", { listId: "work", updatedAt: ts(2_000) })];
    expect(names({ lists: [list("work", { parentId: "inbox" })], tasks })).toEqual(["elsewhere", "under"]);
  });

  it("leaves out what is in the trash, also by its list or its task", () => {
    const gone = { deletedAt: ts(5_000), trashBatchId: "b" };
    const lists = [list("bin", gone), list("inner", { parentId: "bin" })];
    const tasks = [note("itself", gone), note("list", { listId: "inner" }), task("parent", { listId: "inbox", ...gone }), note("child", { parentTaskId: "parent" }), note("lost", { listId: "nowhere" }), note("kept")];
    expect(names({ lists, tasks })).toEqual(["kept"]);
  });
});

describe("isBlankNote", () => {
  const blank = (over: Parameters<typeof task>[1] = {}, children: Parameters<typeof task>[1][] = []) => {
    const n = note("n", { title: " ", ...over });
    return isBlankNote(fakeEngine({ lists: [list("inbox")], tasks: [n, ...children.map((c, i) => task(`c${i}`, { listId: "inbox", parentTaskId: "n", ...c }))] }), n);
  };
  it("is one with no title, no text, no cover and nothing live under it", () => {
    expect(blank()).toBe(true);
    expect(blank({}, [{ deletedAt: ts(1), trashBatchId: "b" }])).toBe(true);
    expect(blank({ title: "A thought" })).toBe(false);
    expect(blank({ descriptionMd: "text" })).toBe(false);
    expect(blank({ cover: cover({}) })).toBe(false);
    expect(blank({}, [{ title: "" }])).toBe(false);
    expect(blank({ status: TaskStatus.TODO })).toBe(false);
  });
});
