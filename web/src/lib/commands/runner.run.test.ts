import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { resetUuidv7ForTest } from "../core/id";
import { Op, RejectCode } from "../core/pb/todopia/sync/v1/entities_pb";
import { setWeekStart } from "../model/settings";
import { renameTag, trashTag } from "../model/tag";
import { removeTag } from "../model/task-tag";
import { renameTask, setPriority, trashTask } from "../model/task";
import { createRegistry } from "./registry";
import { createCommands, type Commands } from "./runner.svelte";
import type { AnyCommand, CommandContext, EffectOutcome, RunOutcome } from "./types";
import { fakeContext, fakeEngine, type FakeEngine } from "../../../test/commands-fixtures";
import { settings, tag, task, taskTag, ts } from "../../../test/sync-fixtures";

/** The single form's id of a stub that takes a set-capable command's arguments (ADR 0023). */
const idOf = (a: object) => (a as { id: string }).id;

// ADR 0005: an effect may start a data command through `ctx.run` after an await; never
// synchronously inside a running command. Stub commands with real ids stand in for
// `list.delete` (the effect that asks first) and `list.trash` (the internal data command).

const live = (ctx: CommandContext, id: string) => {
  const t = ctx.engine.tasks.get(id);
  return t !== undefined && !t.deletedAt ? t : undefined;
};

/** The confirm the effect awaits; `answer(true)` lets it continue. */
let answer: (yes: boolean) => void;
let asked: Promise<boolean>;
/** What `ctx.run` returned inside the effect. */
let inner: RunOutcome | undefined;

const stubs: AnyCommand[] = [
  {
    id: "account.signOut",
    title: "Ask, then rename",
    run: (ctx) => ({
      kind: "effect",
      done: (async (): Promise<EffectOutcome> => {
        if (!(await asked)) return { ok: false, error: "cancelled" };
        inner = ctx.run("task.rename", { id: "t1", title: "new" });
        return inner === "ran" ? { ok: true } : { ok: false, error: "cancelled" };
      })(),
    }),
  },
  {
    // Calls `ctx.run` before its first await: still inside `c.run`, so the guard throws and the
    // async function turns that into a rejected `done`.
    id: "account.signOutAll",
    title: "Rename without asking",
    run: (ctx) => ({
      kind: "effect",
      done: (async (): Promise<EffectOutcome> => {
        inner = ctx.run("task.rename", { id: "t1", title: "early" });
        await asked;
        return { ok: true };
      })(),
    }),
  },
  {
    id: "task.rename",
    title: "Rename task",
    internal: true,
    when: (ctx, a) => live(ctx, a.id) !== undefined,
    run: (ctx, a) => ({ kind: "data", mutations: [renameTask(live(ctx, a.id)!, a.title)] }),
  },
  {
    id: "task.delete",
    title: "Nested",
    run: (ctx, a) => {
      ctx.run("task.rename", { id: idOf(a), title: "nested" });
      return { kind: "data", mutations: [trashTask(live(ctx, idOf(a))!)] };
    },
  },
];

let engine: FakeEngine;
let cmds: Commands;
let changes: Mock<() => void>;

beforeEach(() => {
  resetUuidv7ForTest();
  inner = undefined;
  asked = new Promise((r) => (answer = r));
  engine = fakeEngine({ tasks: [task("t1", { title: "old" })] });
  cmds = createCommands(fakeContext(engine), createRegistry(stubs), { apple: true });
  changes = vi.fn<() => void>();
  cmds.onHistoryChange(changes);
});
afterEach(() => cmds.dispose());

describe("ctx.run (ADR 0005)", () => {
  it("an effect runs a data command after its await: one undo step, two history changes", async () => {
    const r = cmds.run("account.signOut");
    expect(engine.calls).toHaveLength(0);
    expect(changes).toHaveBeenCalledTimes(1);
    answer(true);
    expect(await r).toEqual({ ok: true });
    expect(inner).toBe("ran");
    expect(engine.tasks.get("t1")?.title).toBe("new");
    expect(engine.calls).toHaveLength(1);
    expect(changes).toHaveBeenCalledTimes(2);
    expect(cmds.canUndo).toBe(true);
    cmds.undo();
    expect(engine.tasks.get("t1")?.title).toBe("old");
  });

  it("when is re-checked at that moment: unavailable, nothing sent", async () => {
    const r = cmds.run("account.signOut");
    engine.tasks.set("t1", task("t1", { title: "old", deletedAt: ts(1) }));
    answer(true);
    expect(await r).toEqual({ ok: false, error: "cancelled" });
    expect(inner).toBe("unavailable");
    expect(engine.calls).toHaveLength(0);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(cmds.canUndo).toBe(false);
  });

  it("ctx.run synchronously inside a running command throws; the outer run applies nothing", () => {
    expect(() => cmds.run("task.delete", { id: "t1" })).toThrow("commands: ctx.run inside a running command");
    expect(engine.calls).toHaveLength(0);
    expect(engine.tasks.get("t1")?.title).toBe("old");
    expect(cmds.canUndo).toBe(false);
    // The runner is not left "running": the next run works.
    expect(cmds.run("task.rename", { id: "t1", title: "after" })).toBe("ran");
    expect(cmds.canUndo).toBe(true);
  });

  it("an effect calling ctx.run before its first await gets a rejected done; nothing sent", async () => {
    const r = cmds.run("account.signOutAll");
    expect(typeof r).toBe("object");
    await expect(r).rejects.toThrow("commands: ctx.run inside a running command");
    expect(inner).toBeUndefined();
    expect(engine.calls).toHaveLength(0);
    expect(engine.tasks.get("t1")?.title).toBe("old");
    expect(cmds.canUndo).toBe(false);
  });

  it("meta reports internal commands", () => {
    expect(cmds.meta("task.rename").internal).toBe(true);
    expect(cmds.meta("account.signOut").internal).toBeUndefined();
  });
});

// ADR 0008: a data result with the same `coalesce` key as the top undo entry, with no other step
// in between, merges into that entry (it keeps its first inverse). `key` stands in for the
// editor session key of `task.setDescription` (Task 10).
describe("undo coalescing (ADR 0008)", () => {
  let key: string | undefined;
  /** Another task the next rename also renames (a run outside the entry's footprint). */
  let also: string | undefined;
  const coalescing: AnyCommand[] = [
    {
      id: "task.rename",
      title: "Rename task",
      run: (ctx, a) => ({
        kind: "data",
        mutations: [a.id, ...(also === undefined ? [] : [also])].map((id) => renameTask(live(ctx, id)!, a.title)),
        ...(key === undefined ? {} : { coalesce: key }),
      }),
    },
    {
      id: "task.setPriority",
      title: "Set priority",
      run: (ctx, a) => ({ kind: "data", mutations: [setPriority(live(ctx, idOf(a))!, a.priority)] }),
    },
    { id: "nav.home", title: "An effect", run: () => ({ kind: "effect" }) },
    { id: "task.startRename", title: "Not applicable", run: () => null },
    {
      // A data step without an inverse (its target is unknown): applied, but nothing is pushed.
      id: "task.delete",
      title: "Rename a task the store does not have",
      run: () => ({ kind: "data", mutations: [renameTask(task("ghost"), "x")] }),
    },
  ];
  const title = () => engine.tasks.get("t1")?.title;
  const rename = (t: string) => expect(cmds.run("task.rename", { id: "t1", title: t })).toBe("ran");
  /** Undoes until the stack is empty; the number of entries it held. */
  const undoAll = () => {
    let n = 0;
    for (; cmds.canUndo; n++) cmds.undo();
    return n;
  };

  beforeEach(() => {
    cmds.dispose();
    key = "desc:t1:s1";
    also = undefined;
    engine.tasks.set("t2", task("t2", { title: "other" }));
    cmds = createCommands(fakeContext(engine), createRegistry(coalescing), { apple: true });
    cmds.onHistoryChange(changes);
  });

  it("two runs with the same key: both sent, one undo entry; undo restores the state before the first", () => {
    rename("B");
    rename("C");
    expect(engine.calls).toHaveLength(2);
    expect(title()).toBe("C");
    cmds.undo();
    expect(title()).toBe("old");
    expect(cmds.canUndo).toBe(false);
  });

  it("redo re-applies the latest forward state", () => {
    rename("B");
    rename("C");
    rename("D");
    cmds.undo();
    expect(title()).toBe("old");
    cmds.redo();
    expect(title()).toBe("D");
    expect(cmds.canRedo).toBe(false);
    cmds.undo();
    expect(title()).toBe("old");
  });

  it("a different command in between ends the merge: separate entries", () => {
    rename("B");
    expect(cmds.run("task.setPriority", { id: "t1", priority: 2 })).toBe("ran");
    rename("C");
    cmds.undo();
    expect(title()).toBe("B");
    expect(engine.tasks.get("t1")?.priority).toBe(2);
    expect(undoAll()).toBe(2);
    expect(title()).toBe("old");
    expect(engine.tasks.get("t1")?.priority).toBe(0);
  });

  it("a different key starts a new entry", () => {
    rename("B");
    key = "desc:t1:s2";
    rename("C");
    cmds.undo();
    expect(title()).toBe("B");
    expect(undoAll()).toBe(1);
    expect(title()).toBe("old");
  });

  it("a result without a key never merges", () => {
    key = undefined;
    rename("B");
    rename("C");
    expect(undoAll()).toBe(2);
    expect(title()).toBe("old");
  });

  it("after an undo or a redo, a run with the old key starts a new entry", () => {
    rename("B");
    rename("C");
    cmds.undo();
    cmds.redo();
    expect(title()).toBe("C");
    rename("D");
    cmds.undo();
    expect(title()).toBe("C");
    cmds.undo();
    expect(title()).toBe("old");
    expect(cmds.canUndo).toBe(false);

    rename("E");
    cmds.undo();
    rename("F");
    cmds.undo();
    expect(title()).toBe("old");
    expect(cmds.canUndo).toBe(false);
  });

  it("an effect run and an unavailable run in between keep the merge open", () => {
    rename("B");
    expect(cmds.run("nav.home")).toBe("ran");
    expect(cmds.run("task.startRename", { id: "t1" })).toBe("unavailable");
    rename("C");
    expect(undoAll()).toBe(1);
    expect(title()).toBe("old");
  });

  it("a data run that pushes nothing in between ends the merge", () => {
    rename("B");
    expect(cmds.run("task.delete", { id: "ghost" })).toBe("ran");
    rename("C");
    cmds.undo();
    expect(title()).toBe("B");
    expect(undoAll()).toBe(1);
    expect(title()).toBe("old");
  });

  it("a same-key run outside the entry's footprint is its own entry; undo restores everything", () => {
    rename("B");
    also = "t2";
    rename("C");
    expect(engine.tasks.get("t2")?.title).toBe("C");
    cmds.undo();
    expect(title()).toBe("B");
    expect(engine.tasks.get("t2")?.title).toBe("other");
    cmds.undo();
    expect(title()).toBe("old");
    expect(cmds.canUndo).toBe(false);
  });

  it("after a run outside the footprint, the next run with the key merges into the new entry", () => {
    rename("B");
    also = "t2";
    rename("C");
    rename("D");
    expect(undoAll()).toBe(2);
    expect(title()).toBe("old");
    expect(engine.tasks.get("t2")?.title).toBe("other");
  });

  it("a reject of the merged run's mutation drops the coalesced entry (R4)", () => {
    rename("B");
    rename("C");
    changes.mockClear();
    engine.reject(engine.calls[1]![0]!, RejectCode.INVALID);
    expect(cmds.canUndo).toBe(false);
    expect(changes).toHaveBeenCalledTimes(1);
    // The first run's id still belongs to the same (now dropped) entry: nothing else to drop.
    engine.reject(engine.calls[0]![0]!, RejectCode.INVALID);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it("a reject of the first run's mutation drops the coalesced entry too", () => {
    rename("B");
    rename("C");
    engine.reject(engine.calls[0]![0]!, RejectCode.INVALID);
    expect(cmds.canUndo).toBe(false);
    rename("D");
    cmds.undo();
    expect(title()).toBe("C");
  });
});

describe("tags and links through the runner (M2c, ADR 0007)", () => {
  const tagStubs: AnyCommand[] = [
    {
      id: "task.delete",
      title: "Remove the tag from the task",
      run: (ctx, a) => ({ kind: "data", mutations: [removeTag(ctx.engine.taskTags.get(`${idOf(a)}:g1`)!)] }),
    },
    {
      id: "list.rename",
      title: "Rename the tag",
      run: (ctx, a) => ({ kind: "data", mutations: [renameTag(ctx.engine.tags.get(a.id)!, a.name)] }),
    },
    {
      id: "list.trash",
      title: "Trash the tag",
      run: (ctx, a) => ({ kind: "data", mutations: [trashTag(ctx.engine.tags.get("id" in a ? a.id : "")!)] }),
    },
  ];

  beforeEach(() => {
    cmds.dispose();
    engine = fakeEngine({
      tasks: [task("t1")],
      tags: [tag("g1", { name: "work", color: "blue" })],
      taskTags: [taskTag("t1", "g1")],
    });
    cmds = createCommands(fakeContext(engine), createRegistry(tagStubs), { apple: true });
  });

  it("undo of a link PURGE re-creates the link from the pre-image (R3); redo purges it", () => {
    expect(cmds.run("task.delete", { id: "t1" })).toBe("ran");
    expect(engine.taskTags.has("t1:g1")).toBe(false);
    cmds.undo();
    const undo = engine.calls[1]![0]!;
    expect(undo.op).toBe(Op.CREATE);
    expect(undo.mask?.paths).toEqual(["task_id", "tag_id"]);
    expect(engine.taskTags.get("t1:g1")).toMatchObject({ taskId: "t1", tagId: "g1" });
    cmds.redo();
    expect(engine.calls[2]![0]!.op).toBe(Op.PURGE);
    expect(engine.taskTags.has("t1:g1")).toBe(false);
  });

  it("undo of a tag rename and of a tag trash", () => {
    expect(cmds.run("list.rename", { id: "g1", name: "home" })).toBe("ran");
    expect(cmds.run("list.trash", { id: "g1" })).toBe("ran");
    expect(engine.tags.get("g1")?.deletedAt).toBeDefined();
    cmds.undo();
    expect(engine.tags.get("g1")?.deletedAt).toBeUndefined();
    cmds.undo();
    expect(engine.tags.get("g1")?.name).toBe("work");
    expect(cmds.canUndo).toBe(false);
  });
});

// ADR 0011: a data result with `undo: false` is sent like any step but leaves the history alone.
// `list.rename` stands in for `settings.weekStart`, `task.rename` for a coalescing description save.
describe("non-undoable results (ADR 0011)", () => {
  let ctx: ReturnType<typeof fakeContext>;
  const prefStubs: AnyCommand[] = [
    {
      id: "task.rename",
      title: "Rename task",
      run: (c, a) => ({ kind: "data", mutations: [renameTask(live(c, a.id)!, a.title)], coalesce: "desc:t1:s1" }),
    },
    {
      id: "task.setPriority",
      title: "Set priority",
      run: (c, a) => ({ kind: "data", mutations: [setPriority(live(c, idOf(a))!, a.priority)] }),
    },
    {
      id: "list.rename",
      title: "Preference",
      run: (c, a) => {
        const row = c.engine.settings.get("s1")!;
        return { kind: "data", mutations: [setWeekStart(row, Number(a.name))!], undo: false };
      },
    },
  ];
  const title = () => engine.tasks.get("t1")?.title;
  const weekStart = () => engine.settings.get("s1")?.weekStart;
  const pref = (day: number) => expect(cmds.run("list.rename", { id: "s1", name: String(day) })).toBe("ran");

  beforeEach(() => {
    cmds.dispose();
    engine = fakeEngine({ tasks: [task("t1", { title: "old" })], settings: [settings("s1", "u1", { weekStart: 1 })] });
    ctx = fakeContext(engine);
    cmds = createCommands(ctx, createRegistry(prefStubs), { apple: true });
  });

  it("sends the mutation with a fresh id and pushes no undo entry", () => {
    pref(7);
    expect(weekStart()).toBe(7);
    expect(engine.calls).toHaveLength(1);
    expect(engine.calls[0]![0]!.clientMutId).not.toBe("");
    expect(cmds.canUndo).toBe(false);
    expect(cmds.canRedo).toBe(false);
  });

  it("⌘Z after a rename and a preference undoes the rename; the preference stays", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    pref(7);
    expect(cmds.canUndo).toBe(true);
    cmds.undo();
    expect(title()).toBe("old");
    expect(weekStart()).toBe(7);
    expect(cmds.canUndo).toBe(false);
  });

  it("leaves redo as it was (kept, not cleared)", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    cmds.undo();
    expect(cmds.canRedo).toBe(true);
    pref(7);
    expect(cmds.canRedo).toBe(true);
    cmds.redo();
    expect(title()).toBe("new");
    expect(weekStart()).toBe(7);
  });

  it("does not make redo appear when there was none", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    pref(7);
    expect(cmds.canRedo).toBe(false);
  });

  it("a coalescing run continues across it: one entry for both saves", () => {
    cmds.run("task.rename", { id: "t1", title: "B" });
    pref(7);
    cmds.run("task.rename", { id: "t1", title: "C" });
    expect(title()).toBe("C");
    expect(engine.calls).toHaveLength(3);
    cmds.undo();
    expect(title()).toBe("old");
    expect(cmds.canUndo).toBe(false);
  });

  it("a normal data run between still ends the coalescing run", () => {
    cmds.run("task.rename", { id: "t1", title: "B" });
    cmds.run("task.setPriority", { id: "t1", priority: 1 });
    cmds.run("task.rename", { id: "t1", title: "C" });
    expect(cmds.canUndo).toBe(true);
    let n = 0;
    for (; cmds.canUndo; n++) cmds.undo();
    expect(n).toBe(3);
  });

  it("a reject shows the notice and touches no history", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    cmds.undo();
    pref(7);
    engine.reject(engine.calls[2]![0]!, RejectCode.INVALID);
    expect(ctx.ui.notify).toHaveBeenCalledTimes(1);
    expect(ctx.ui.notify).toHaveBeenCalledWith({ tone: "error", message: "The server rejected a change." });
    expect(cmds.canRedo).toBe(true);
    expect(cmds.canUndo).toBe(false);
    cmds.redo();
    expect(title()).toBe("new");
  });

  it("a reject of the earlier rename still drops its entry after a preference ran", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    pref(7);
    engine.reject(engine.calls[0]![0]!, RejectCode.INVALID);
    expect(cmds.canUndo).toBe(false);
  });
});
