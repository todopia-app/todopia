import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createCommands, createRegistry } from "..";
import { loadConvert } from "../convert-chunk";
import { resetUuidv7ForTest } from "../../core/id";
import { ListKind, Op, TaskStatus, type LifeRecord, type List, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { notesList } from "../../life/preferences";
import { fakeAccess, fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { lifeRecord, list, task, ts } from "../../../../test/sync-fixtures";
import { commandDefs } from ".";

// The notes of the Notes page (ADR 0102): todopia's own. The list "Notes" comes with the first one, and what was opened and
// left empty is as if it had never been there.

const NOTE = TaskStatus.NOTE;
const inbox = list("inbox", { kind: ListKind.INBOX, sortKey: "a" });
const note = (id: string, over: Partial<Task> = {}) => task(id, { title: id, listId: "inbox", status: NOTE, ...over });
const kept = (listId: string, over: Partial<LifeRecord> = {}) => lifeRecord(`r-${listId}`, "doc", "notes", { list: listId }, { updatedAt: ts(1_000), ...over });

function setup(o: { lists?: List[]; tasks?: Task[]; records?: LifeRecord[]; canEdit?: boolean; demo?: boolean } = {}) {
  const engine = fakeEngine({ lists: [inbox, ...(o.lists ?? [])], tasks: o.tasks, lifeRecords: o.records });
  const ctx = fakeContext(engine, { inboxId: () => "inbox", ...(o.demo && { demo: true }), ...(o.canEdit === false && { access: fakeAccess({ canEdit: false }) }) });
  const cmds = createCommands(ctx, createRegistry(commandDefs), { apple: false });
  /** The note the editor was opened on last. */
  const opened = () => vi.mocked(ctx.ui.openEditor).mock.lastCall![0].id;
  const named = (name: string) => [...engine.lists.values()].filter((one) => one.name === name && !one.deletedAt);
  return { engine, ctx, ui: ctx.ui, cmds, opened, named };
}

beforeAll(() => loadConvert());
beforeEach(() => resetUuidv7ForTest());

describe("note.new", () => {
  it("makes the list Notes with the first note, in one step, and opens the note on the Notes page", () => {
    const { engine, ui, cmds, opened, named } = setup();
    expect(cmds.title("note.new")).toBe("New note");
    expect(cmds.run("note.new")).toBe("ran");
    const [made] = named("Notes");
    expect(engine.tasks.get(opened())).toMatchObject({ title: "", status: NOTE, listId: made!.id });
    expect(notesList(engine)).toBe(made!.id);
    expect(ui.navigate).toHaveBeenCalledExactlyOnceWith({ name: "page", page: "notes" });
    expect(ui.openEditor).toHaveBeenCalledExactlyOnceWith({ id: opened(), mode: "full" });
    expect(engine.calls).toHaveLength(1);

    cmds.undo();
    expect([engine.tasks.size, named("Notes").length, notesList(engine)]).toEqual([0, 0, undefined]);
    expect(cmds.canUndo).toBe(false);
    cmds.redo();
    expect([engine.tasks.size, named("Notes").length]).toEqual([1, 1]);
  });

  it("uses the same list again, whatever it is called by now, and another one once it was deleted", () => {
    const { engine, cmds, opened, named } = setup({ lists: [list("mine", { name: "Thoughts", sortKey: "b" })], records: [kept("mine")] });
    cmds.run("note.new");
    expect(engine.tasks.get(opened())!.listId).toBe("mine");
    expect(engine.lists.size).toBe(2);

    const after = setup({ lists: [list("mine", { name: "Notes", sortKey: "b", deletedAt: ts(5) })], records: [kept("mine")] });
    after.cmds.run("note.new");
    const [made] = after.named("Notes");
    expect(after.engine.tasks.get(after.opened())!.listId).toBe(made!.id);
    // The same record names the new list.
    expect(after.engine.lifeRecords.size).toBe(1);
    expect(notesList(after.engine)).toBe(made!.id);
    after.cmds.undo();
    expect(notesList(after.engine)).toBe("mine");
    expect(named("Notes")).toEqual([]);
  });

  it("of two lists made on two devices uses the one written last, and leaves the other alone", () => {
    const { engine, cmds, opened } = setup({ lists: [list("one", { name: "Notes", sortKey: "b" }), list("two", { name: "Notes", sortKey: "c" })], records: [kept("two", { updatedAt: ts(9_000) }), kept("one", { updatedAt: ts(2_000) })] });
    cmds.run("note.new");
    expect(engine.tasks.get(opened())!.listId).toBe("two");
    expect(engine.lists.size).toBe(3);
  });

  it("goes to the list it is asked for, and stays where the person is when told to", () => {
    const { engine, ui, cmds, opened, named } = setup({ lists: [list("work", { sortKey: "b" }), list("gone", { deletedAt: ts(5), sortKey: "c" })] });
    expect(cmds.run("note.new", { listId: "work", stay: true })).toBe("ran");
    expect(engine.tasks.get(opened())!.listId).toBe("work");
    expect(named("Notes")).toEqual([]);
    expect(ui.navigate).not.toHaveBeenCalled();
    expect(cmds.run("note.new", { listId: "gone" })).toBe("unavailable");
  });

  it("waits for the account's rows, is not in the demo, and asks for the access before it opens anything", () => {
    const engine = fakeEngine({});
    const empty = createCommands(fakeContext(engine, { inboxId: () => undefined }), createRegistry(commandDefs), { apple: false });
    expect(empty.available("note.new")).toBe(false);
    expect(empty.run("note.create", { title: "Soup" })).toBe("unavailable");
    expect(setup({ demo: true }).cmds.available("note.new")).toBe(false);
    const ended = setup({ canEdit: false });
    expect(ended.cmds.run("note.new")).toBe("paywall");
    expect(ended.ui.openEditor).not.toHaveBeenCalled();
    expect(ended.engine.calls).toEqual([]);
  });
});

describe("note.create", () => {
  it("keeps a title and a text; without a title there is nothing to keep", () => {
    const { engine, cmds } = setup();
    cmds.run("note.create", { title: " Soup ", text: "The one with **lemon**" });
    expect([...engine.tasks.values()]).toMatchObject([{ title: "Soup", descriptionMd: "The one with **lemon**", status: NOTE }]);
    expect(cmds.run("note.create", { title: "  " })).toBe("unavailable");
    expect(cmds.run("note.create", { id: "mine", title: "Tea" })).toBe("ran");
    expect(engine.tasks.get("mine")!.title).toBe("Tea");
    expect(cmds.run("note.create", { id: "mine", title: "Twice" })).toBe("unavailable");
  });
});

describe("note.togglePin", () => {
  it("pins a note and lets it go, by ⌘K for the one in hand; a task has no pin", () => {
    const { engine, ui, cmds } = setup({ tasks: [note("n"), task("t", { listId: "inbox", status: TaskStatus.TODO })] });
    ui.openEditor({ id: "n", mode: "full" });
    expect(cmds.variants("note.togglePin")).toEqual([{ id: "n" }]);
    expect(cmds.title("note.togglePin", { id: "n" })).toBe("Pin note");
    cmds.run("note.togglePin", { id: "n" });
    expect(engine.calls[0]![0]!.mask?.paths).toEqual(["pinned"]);
    expect([engine.tasks.get("n")!.pinned, cmds.title("note.togglePin", { id: "n" })]).toEqual([true, "Unpin note"]);
    cmds.undo();
    expect(engine.tasks.get("n")!.pinned).toBe(false);
    expect(cmds.available("note.togglePin", { id: "t" })).toBe(false);
  });

  it("a pin goes with the conversion to a task and comes back with its undo", () => {
    const { engine, cmds } = setup({ tasks: [note("n", { pinned: true })] });
    cmds.run("task.toTask", { id: "n" });
    expect(engine.tasks.get("n")).toMatchObject({ status: TaskStatus.TODO, pinned: false });
    cmds.undo();
    expect(engine.tasks.get("n")).toMatchObject({ status: NOTE, pinned: true });
  });
});

describe("note.discard", () => {
  it("takes an empty note away with the list that was made for it, and leaves nothing to undo", () => {
    const { engine, cmds, opened, named } = setup();
    cmds.run("note.new");
    cmds.run("note.discard", { id: opened() });
    expect([engine.tasks.size, named("Notes").length, notesList(engine)]).toEqual([0, 0, undefined]);
    expect([cmds.canUndo, cmds.canRedo]).toEqual([false, false]);
  });

  it("leaves the list that was there before, one something else went to meanwhile, and the steps before it", () => {
    const { engine, cmds, opened, named } = setup({ tasks: [task("t", { title: "Old", listId: "inbox", status: TaskStatus.TODO })] });
    cmds.run("task.rename", { id: "t", title: "New" });
    cmds.run("note.new");
    const first = opened();
    cmds.run("note.create", { title: "Soup" });
    cmds.run("note.discard", { id: first });
    expect([...engine.tasks.values()].map(({ title }) => title)).toEqual(["New", "Soup"]);
    expect(named("Notes")).toHaveLength(1);

    cmds.run("note.new");
    cmds.run("note.discard", { id: opened() });
    expect(named("Notes")).toHaveLength(1);
    cmds.undo(); // "Soup"
    expect([...engine.tasks.values()].map(({ title }) => title)).toEqual(["New"]);
  });

  it("keeps whatever has something in it, and everything that is no note", () => {
    const { cmds } = setup({
      tasks: [note("title"), note("text", { title: "", descriptionMd: "Soup" }), note("parent", { title: "" }), task("child", { title: "Under it", parentTaskId: "parent", listId: "inbox", status: TaskStatus.TODO }), task("t", { title: "", listId: "inbox", status: TaskStatus.TODO }), note("trashed", { title: "", deletedAt: ts(5) })],
    });
    for (const id of ["title", "text", "parent", "t", "trashed", "nowhere"]) expect(cmds.available("note.discard", { id }), id).toBe(false);
  });

  it("an empty note that this tab did not make goes alone", () => {
    const { engine, cmds, named } = setup({ lists: [list("mine", { name: "Notes", sortKey: "b" })], records: [kept("mine")], tasks: [note("n", { title: " ", listId: "mine" })] });
    cmds.run("note.discard", { id: "n" });
    expect(engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([[Op.PURGE, "n"]]);
    expect([engine.tasks.size, named("Notes").length, cmds.canUndo]).toEqual([0, 1, false]);
  });
});
