import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest } from "../core/id";
import { Op, RejectCode, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { renameTask, trashTask } from "../model/task";
import type { Mutation } from "../sync";
import { createRegistry } from "./registry";
import { createCommands, type Commands } from "./runner.svelte";
import type { AnyCommand, CommandContext, CommandId, EffectOutcome } from "./types";
import { fakeContext, fakeEngine, type FakeEngine } from "../../../test/commands-fixtures";
import { connectSocket, flush, makeEnv, until, type Env } from "../../../test/sync-harness";
import { task } from "../../../test/sync-fixtures";

/** The single form's id of a stub that takes a set-capable command's arguments (ADR 0023). */
const idOf = (a: object) => (a as { id: string }).id;

const live = (ctx: CommandContext, id: string) => {
  const t = ctx.engine.tasks.get(id);
  return t !== undefined && !t.deletedAt ? t : undefined;
};

const signOutDone = Promise.resolve<EffectOutcome>({ ok: true });
const order: string[] = [];

const stubs: AnyCommand[] = [
  {
    id: "app.undo",
    title: "Undo",
    shortcut: "mod+z",
    when: (ctx) => ctx.history.canUndo,
    run: (ctx) => {
      ctx.history.undo();
      return { kind: "effect" };
    },
  },
  {
    id: "app.redo",
    title: "Redo",
    shortcut: "shift+mod+z",
    when: (ctx) => ctx.history.canRedo,
    run: (ctx) => {
      ctx.history.redo();
      return { kind: "effect" };
    },
  },
  {
    id: "task.rename",
    title: "Rename task",
    when: (ctx, a) => live(ctx, a.id) !== undefined,
    run: (ctx, a) => {
      order.push("run");
      return { kind: "data", mutations: [renameTask(live(ctx, a.id)!, a.title)] };
    },
  },
  {
    id: "task.delete",
    title: "Delete task",
    danger: true,
    when: (ctx, a) => live(ctx, idOf(a)) !== undefined,
    run: (ctx, a) => ({ kind: "data", mutations: [trashTask(live(ctx, idOf(a))!)] }),
  },
  {
    id: "task.toggleDone",
    title: (ctx, a) => (live(ctx, idOf(a))?.status === TaskStatus.DONE ? "Mark as not done" : "Complete"),
    run: () => ({ kind: "data", mutations: [] }),
  },
  { id: "task.startRename", title: "Rename", run: () => null },
  {
    id: "task.create",
    title: "Create task",
    // Its own inverse: undo renames t1 instead of purging what it created.
    run: (ctx) => ({
      kind: "data",
      mutations: [renameTask(live(ctx, "t1")!, "created")],
      inverse: [renameTask(live(ctx, "t1")!, "own inverse")],
    }),
  },
  { id: "account.signOut", title: "Sign out", run: () => ({ kind: "effect", done: signOutDone }) },
];

let engine: FakeEngine;
let ctx: ReturnType<typeof fakeContext>;
let cmds: Commands;

function setup(o: Parameters<typeof createCommands>[2] = {}) {
  engine = fakeEngine({ tasks: [task("t1", { title: "old" })] });
  ctx = fakeContext(engine);
  cmds = createCommands(ctx, createRegistry(stubs), { apple: true, ...o });
}

const title = () => engine.tasks.get("t1")?.title;
const sent = () => engine.calls.flat();
const keyEvent = (key: string, over: { metaKey?: boolean; shiftKey?: boolean } = {}) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  target: null,
  ...over,
  preventDefault: vi.fn(),
});

beforeEach(() => {
  resetUuidv7ForTest();
  order.length = 0;
  setup();
});
afterEach(() => cmds.dispose());

describe("commands runner", () => {
  it("meta exposes the shortcut and the danger flag of a command", () => {
    expect(cmds.meta("app.undo")).toEqual({ shortcut: "mod+z", danger: undefined });
    expect(cmds.meta("task.delete")).toEqual({ shortcut: undefined, danger: true });
    expect(cmds.meta("task.startRename")).toEqual({ shortcut: undefined, danger: undefined });
  });

  it("when false: unavailable, nothing sent, nothing on the stack", () => {
    expect(cmds.available("task.rename", { id: "nope", title: "x" })).toBe(false);
    expect(cmds.run("task.rename", { id: "nope", title: "x" })).toBe("unavailable");
    expect(engine.calls).toHaveLength(0);
    expect(cmds.canUndo).toBe(false);
  });

  it("a null result or an empty step is unavailable and changes nothing", () => {
    expect(cmds.run("task.startRename", { id: "t1" })).toBe("unavailable");
    expect(cmds.run("task.toggleDone", { id: "t1" })).toBe("unavailable");
    expect(engine.calls).toHaveLength(0);
    expect(cmds.canUndo).toBe(false);
  });

  it("rename, undo, redo; every application has fresh clientMutIds", () => {
    expect(cmds.run("task.rename", { id: "t1", title: "new" })).toBe("ran");
    expect(title()).toBe("new");
    expect(cmds.canUndo).toBe(true);
    cmds.undo();
    expect(title()).toBe("old");
    expect([cmds.canUndo, cmds.canRedo]).toEqual([false, true]);
    cmds.redo();
    expect(title()).toBe("new");
    expect([cmds.canUndo, cmds.canRedo]).toEqual([true, false]);
    cmds.undo();
    expect(title()).toBe("old");
    const ids = sent().map((m) => m.clientMutId);
    expect(ids).toHaveLength(4);
    expect(ids.every((id) => id !== "")).toBe(true);
    expect(new Set(ids).size).toBe(4);
  });

  it("delete, undo, redo, undo: a fresh batch per DELETE, each RESTORE carries its DELETE's batch", () => {
    cmds.run("task.delete", { id: "t1" });
    expect(engine.tasks.get("t1")?.deletedAt).toBeDefined();
    cmds.undo();
    cmds.redo();
    cmds.undo();
    const [d1, r1, d2, r2] = sent() as [Mutation, Mutation, Mutation, Mutation];
    expect([d1.op, r1.op, d2.op, r2.op]).toEqual([Op.DELETE, Op.RESTORE, Op.DELETE, Op.RESTORE]);
    expect(d1.trashBatchId).not.toBe("");
    expect(d2.trashBatchId).not.toBe("");
    expect(d2.trashBatchId).not.toBe(d1.trashBatchId);
    expect(r1.trashBatchId).toBe(d1.trashBatchId);
    expect(r2.trashBatchId).toBe(d2.trashBatchId);
    expect(engine.tasks.get("t1")?.deletedAt).toBeUndefined();
  });

  it("a remote edit between undo and redo is restored by the next undo, not the stale value", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    cmds.undo();
    engine.tasks.set("t1", task("t1", { title: "remote" }));
    cmds.redo();
    expect(title()).toBe("new");
    cmds.undo();
    expect(title()).toBe("remote");
  });

  it("each stack holds at most 100 entries; the oldest is dropped", () => {
    for (let i = 0; i <= 100; i++) cmds.run("task.rename", { id: "t1", title: `v${i}` });
    for (let i = 0; i < 100; i++) {
      expect(cmds.canUndo).toBe(true);
      cmds.undo();
    }
    expect(cmds.canUndo).toBe(false);
    expect(title()).toBe("v0");
  });

  it("the depth option overrides the default", () => {
    setup({ depth: 2 });
    for (const t of ["a", "b", "c"]) cmds.run("task.rename", { id: "t1", title: t });
    cmds.undo();
    cmds.undo();
    expect(cmds.canUndo).toBe(false);
    expect(title()).toBe("a");
  });

  it("a new command after an undo clears redo", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    cmds.undo();
    expect(cmds.canRedo).toBe(true);
    cmds.run("task.rename", { id: "t1", title: "other" });
    expect(cmds.canRedo).toBe(false);
  });

  it("a command's own inverse is used instead of the computed one", () => {
    cmds.run("task.create", { title: "x" });
    expect(title()).toBe("created");
    cmds.undo();
    expect(title()).toBe("own inverse");
    cmds.redo(); // the redo entry is computed from the visible state
    expect(title()).toBe("created");
  });

  it("reject of an undo drops its redo entry and notifies", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    cmds.undo();
    expect(cmds.canRedo).toBe(true);
    engine.reject(engine.calls[1]![0]!, RejectCode.DELETED);
    expect(cmds.canRedo).toBe(false);
    expect(cmds.canUndo).toBe(false);
    expect(ctx.ui.notify).toHaveBeenCalledTimes(1);
    expect(ctx.ui.notify).toHaveBeenCalledWith({
      tone: "error",
      message: "The server rejected a change.",
    });
    // No stuck state: the runner keeps working.
    cmds.run("task.rename", { id: "t1", title: "again" });
    expect(cmds.canUndo).toBe(true);
  });

  it("a reject removes exactly the entry holding that mutation's inverse", () => {
    setup({ rejectMessage: (r) => `code ${r.code}` });
    cmds.run("task.rename", { id: "t1", title: "a" });
    cmds.run("task.rename", { id: "t1", title: "b" });
    engine.reject(engine.calls[1]![0]!, RejectCode.NOT_FOUND);
    expect(ctx.ui.notify).toHaveBeenCalledWith({ tone: "error", message: `code ${RejectCode.NOT_FOUND}` });
    cmds.undo(); // undoes "a" (the inverse of "b" is gone)
    expect(title()).toBe("old");
    expect(cmds.canUndo).toBe(false);
    // A reject of a mutation whose entry already left the stacks still notifies, once.
    engine.reject(engine.calls[0]![0]!, RejectCode.INVALID);
    expect(ctx.ui.notify).toHaveBeenCalledTimes(2);
    expect(cmds.canRedo).toBe(true);
  });

  it("a reject whose message is undefined still drops its entry but shows no notice", () => {
    setup({ rejectMessage: () => undefined });
    cmds.run("task.rename", { id: "t1", title: "a" });
    engine.reject(engine.calls[0]![0]!, RejectCode.NOT_FOUND);
    expect(cmds.canUndo).toBe(false);
    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("an effect returns its done promise (or 'ran') and leaves the stacks alone", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    cmds.run("task.rename", { id: "t1", title: "newer" });
    cmds.undo();
    expect(cmds.run("account.signOut")).toBe(signOutDone);
    expect([cmds.canUndo, cmds.canRedo]).toEqual([true, true]);
    expect(cmds.run("app.undo")).toBe("ran");
    expect(title()).toBe("old");
  });

  it("onHistoryChange fires before the command runs, once per run, undo or redo", () => {
    const off = cmds.onHistoryChange(() => order.push("onHistoryChange"));
    cmds.run("task.rename", { id: "t1", title: "new" });
    expect(order).toEqual(["onHistoryChange", "run"]);
    cmds.run("app.undo"); // app.undo calls history.undo(): still one onHistoryChange
    cmds.redo();
    expect(order).toEqual(["onHistoryChange", "run", "onHistoryChange", "onHistoryChange"]);
    cmds.run("task.rename", { id: "nope", title: "x" }); // unavailable: nothing ran
    cmds.redo(); // nothing to redo
    expect(order).toHaveLength(4);
    off();
    cmds.undo();
    expect(order).toHaveLength(4);
  });

  it("a reject that drops an entry fires onHistoryChange (a notice action must not outlive its step)", () => {
    cmds.run("task.delete", { id: "t1" });
    const seen = vi.fn();
    cmds.onHistoryChange(seen);
    engine.reject(engine.calls[0]![0]!, RejectCode.DELETED);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(cmds.canUndo).toBe(false);
    // A reject whose entry is already gone changes nothing: no signal.
    engine.reject(engine.calls[0]![0]!, RejectCode.DELETED);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("dispose unsubscribes from onReject", () => {
    expect(engine.subscribers()).toBe(1);
    cmds.run("task.rename", { id: "t1", title: "new" });
    cmds.dispose();
    expect(engine.subscribers()).toBe(0);
    engine.reject(engine.calls[0]![0]!, RejectCode.INVALID);
    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("title is the command's title, or its function of the state", () => {
    expect(cmds.title("task.rename", { id: "t1", title: "x" })).toBe("Rename task");
    expect(cmds.title("task.toggleDone", { id: "t1" })).toBe("Complete");
    engine.tasks.set("t1", task("t1", { status: TaskStatus.DONE }));
    expect(cmds.title("task.toggleDone", { id: "t1" })).toBe("Mark as not done");
  });

  it("an unknown command id throws", () => {
    const bare = createCommands(ctx, createRegistry([]), { apple: true });
    expect(() => bare.run("task.rename", { id: "t1", title: "x" })).toThrow(/unknown command/);
    bare.dispose();
  });

  it("handleKey runs a matching available command and prevents the default", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    const z = keyEvent("z", { metaKey: true });
    expect(cmds.handleKey(z)).toBe(true);
    expect(z.preventDefault).toHaveBeenCalledTimes(1);
    expect(title()).toBe("old");
    const redo = keyEvent("Z", { metaKey: true, shiftKey: true });
    expect(cmds.handleKey(redo)).toBe(true);
    expect(title()).toBe("new");
    const x = keyEvent("x");
    expect(cmds.handleKey(x)).toBe(false);
    expect(x.preventDefault).not.toHaveBeenCalled();
  });

  it("handleKey with a filter runs only the commands in the set", () => {
    cmds.run("task.rename", { id: "t1", title: "new" });
    const z = keyEvent("z", { metaKey: true });
    expect(cmds.handleKey(z, new Set<CommandId>(["app.redo"]))).toBe(false);
    expect(z.preventDefault).not.toHaveBeenCalled();
    expect(title()).toBe("new");
    expect(cmds.handleKey(z, new Set<CommandId>(["app.undo", "app.redo"]))).toBe(true);
    expect(title()).toBe("old");
  });

  it("handleKey leaves a matching but unavailable command to the browser", () => {
    const z = keyEvent("z", { metaKey: true });
    expect(cmds.handleKey(z)).toBe(false);
    expect(z.preventDefault).not.toHaveBeenCalled();
  });

  it("canUndo and canRedo are reactive", () => {
    const seen: [boolean, boolean][] = [];
    const stop = $effect.root(() => {
      $effect(() => {
        seen.push([cmds.canUndo, cmds.canRedo]);
      });
    });
    flushSync();
    cmds.run("task.rename", { id: "t1", title: "new" });
    flushSync();
    cmds.undo();
    flushSync();
    stop();
    expect(seen).toEqual([
      [false, false],
      [true, false],
      [false, true],
    ]);
  });
});

// One round trip through the real engine (spec §6.1): the server rejects the rename.
describe("commands runner on the real engine", () => {
  let env: Env | undefined;
  beforeEach(() => {
    // setImmediate stays real: fake-indexeddb schedules with it.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  });
  afterEach(async () => {
    await env?.engine.stop();
    env = undefined;
    vi.useRealTimers();
  });

  it("a rejected rename rolls back, leaves the undo stack and shows one error notice", async () => {
    env = makeEnv();
    env.srv.snapshot = { syncId: 5n, tasks: [task("t1", { title: "old" })] };
    await env.engine.start();
    const ws = await connectSocket(env);
    await until(() => env!.engine.tasks.has("t1"), "bootstrap");
    const rctx = fakeContext(env.engine);
    const runner = createCommands(rctx, createRegistry(stubs), { apple: true });
    runner.run("task.rename", { id: "t1", title: "new" });
    expect(env.engine.tasks.get("t1")?.title).toBe("new");
    expect(runner.canUndo).toBe(true);
    await until(() => ws.pushes().length === 1, "push");
    const m = ws.pushes()[0]!.mutations[0]!;
    ws.receive({
      msg: {
        case: "pushResult",
        value: {
          workspaceId: "w",
          results: [
            {
              clientMutId: m.clientMutId,
              result: { case: "reject", value: { code: RejectCode.DELETED, message: "gone" } },
            },
          ],
        },
      },
    });
    await flush(2);
    expect(env.engine.tasks.get("t1")?.title).toBe("old");
    expect(runner.canUndo).toBe(false);
    expect(rctx.ui.notify).toHaveBeenCalledTimes(1);
    expect(rctx.ui.notify).toHaveBeenCalledWith({ tone: "error", message: "The server rejected a change." });
    runner.dispose();
  });
});

describe("commands runner: sequences", () => {
  let seq: Commands;
  let ran: string[];
  beforeEach(() => {
    ran = [];
    const stub = (id: "nav.home" | "calendar.today" | "task.new", shortcut: string): AnyCommand =>
      ({
        id,
        title: id,
        shortcut,
        run: () => {
          ran.push(id);
          return { kind: "effect" };
        },
      }) as AnyCommand;
    seq = createCommands(fakeContext(fakeEngine()), createRegistry([
      stub("nav.home", "g i"),
      stub("calendar.today", "?"),
      stub("task.new", "c"),
    ]), { apple: true });
  });
  afterEach(() => seq.dispose());

  it("prevents the default and returns true for a pending prefix, then runs the sequence", () => {
    const g = keyEvent("g");
    expect(seq.handleKey(g)).toBe(true);
    expect(g.preventDefault).toHaveBeenCalledTimes(1);
    expect(ran).toEqual([]);
    const i = keyEvent("i");
    expect(seq.handleKey(i)).toBe(true);
    expect(i.preventDefault).toHaveBeenCalledTimes(1);
    expect(ran).toEqual(["nav.home"]);
  });

  it("prevents the default and returns true for the Escape that ends a prefix", () => {
    seq.handleKey(keyEvent("g"));
    const esc = keyEvent("Escape");
    expect(seq.handleKey(esc)).toBe(true);
    expect(esc.preventDefault).toHaveBeenCalledTimes(1);
    expect(seq.handleKey(keyEvent("Escape"))).toBe(false);
  });

  it("resetKeys drops a pending prefix", () => {
    seq.handleKey(keyEvent("g"));
    seq.resetKeys();
    expect(seq.handleKey(keyEvent("i"))).toBe(false);
    expect(ran).toEqual([]);
  });

  it("with `only` a prefix is never started", () => {
    const g = keyEvent("g");
    expect(seq.handleKey(g, new Set<CommandId>(["app.undo"]))).toBe(false);
    expect(g.preventDefault).not.toHaveBeenCalled();
    expect(seq.handleKey(keyEvent("i"))).toBe(false);
    expect(ran).toEqual([]);
  });

  it("runs a symbol shortcut and a key that follows a dropped prefix", () => {
    expect(seq.handleKey(keyEvent("?", { shiftKey: true }))).toBe(true);
    seq.handleKey(keyEvent("g"));
    expect(seq.handleKey(keyEvent("c"))).toBe(true);
    expect(ran).toEqual(["calendar.today", "task.new"]);
  });
});

describe("commands runner: key bindings (ADR 0015)", () => {
  let kb: Commands;
  let subject: string | undefined;
  let ran: Array<[string, unknown]>;
  beforeEach(() => {
    subject = "t1";
    ran = [];
    const record = (id: string) => (_ctx: CommandContext, a: unknown) => {
      ran.push([id, a]);
      return { kind: "effect" } as const;
    };
    const onSubject = (priority: 0 | 1 | 2 | 3) => () => (subject === undefined ? undefined : { id: subject, priority });
    const defs = [
      {
        id: "task.setPriority",
        title: (_ctx: CommandContext, a: { priority: number }) => `Priority ${a.priority}`,
        // Priority 1 is unavailable, to tell a resolved title from the static one.
        when: (_ctx: CommandContext, a: { priority: number } | undefined) => a !== undefined && a.priority !== 1,
        keys: [
          { shortcut: "1", title: "Priority: High", args: onSubject(3) },
          { shortcut: "3", title: "Priority: Low", args: onSubject(1) },
        ],
        run: record("task.setPriority"),
      },
      { id: "task.new", title: "New task", shortcut: "c", run: record("task.new") },
      { id: "calendar.today", title: "Go to today", run: record("calendar.today") },
      { id: "app.undo", title: "Undo", shortcut: "mod+z", run: record("app.undo") },
    ] as unknown as AnyCommand[];
    kb = createCommands(fakeContext(fakeEngine()), createRegistry(defs), { apple: true });
  });
  afterEach(() => kb.dispose());

  it("runs the command with the binding's arguments and prevents the default", () => {
    const e = keyEvent("1");
    expect(kb.handleKey(e)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(ran).toEqual([["task.setPriority", { id: "t1", priority: 3 }]]);
  });

  it("a binding whose args are undefined is not handled: nothing runs, the default stays", () => {
    subject = undefined;
    const e = keyEvent("1");
    expect(kb.handleKey(e)).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(ran).toEqual([]);
  });

  it("a binding whose args the command refuses is left to the browser", () => {
    const e = keyEvent("3");
    expect(kb.handleKey(e)).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(ran).toEqual([]);
  });

  it("`only` leaves a binding of a command outside the set alone, before its args are read", () => {
    const args = vi.fn(() => ({ id: "t1", priority: 3 }));
    const lone = createCommands(
      fakeContext(fakeEngine()),
      createRegistry([{ id: "task.setPriority", title: "P", keys: [{ shortcut: "1", title: "P", args }], run: () => ({ kind: "effect" }) }] as unknown as AnyCommand[]),
      { apple: true },
    );
    const e = keyEvent("1");
    expect(lone.handleKey(e, new Set<CommandId>(["app.undo"]))).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(args).not.toHaveBeenCalled();
    lone.dispose();
    expect(kb.handleKey(keyEvent("1"), new Set<CommandId>(["task.setPriority"]))).toBe(true);
    expect(ran).toHaveLength(1);
  });

  describe("a key shared by commands (ADR 0039)", () => {
    let aArgs: { ids: string[] } | undefined;
    let bArgs: { ids: string[] } | undefined;
    let aAvailable: boolean;
    let shared: Commands;
    beforeEach(() => {
      aArgs = undefined;
      bArgs = { ids: ["l1"] };
      aAvailable = true;
      const def = (id: string, args: () => unknown, when: () => boolean) => ({
        id,
        title: id,
        when,
        keys: [{ shortcut: "Backspace", title: id, args }],
        run: (_ctx: CommandContext, a: unknown) => {
          ran.push([id, a]);
          return { kind: "effect" } as const;
        },
      });
      shared = createCommands(
        fakeContext(fakeEngine()),
        createRegistry([
          def("task.delete", () => aArgs, () => aAvailable),
          def("list.delete", () => bArgs, () => true),
        ] as unknown as AnyCommand[]),
        { apple: true },
      );
    });
    afterEach(() => shared.dispose());

    it("runs the first command whose args answer", () => {
      const e = keyEvent("Backspace");
      expect(shared.handleKey(e)).toBe(true);
      expect(e.preventDefault).toHaveBeenCalledTimes(1);
      expect(ran).toEqual([["list.delete", { ids: ["l1"] }]]);
    });

    it("the first answering command wins", () => {
      aArgs = { ids: ["t1"] };
      expect(shared.handleKey(keyEvent("Backspace"))).toBe(true);
      expect(ran).toEqual([["task.delete", { ids: ["t1"] }]]);
    });

    it("is not handled when no command answers: nothing runs, the default stays", () => {
      bArgs = undefined;
      const e = keyEvent("Backspace");
      expect(shared.handleKey(e)).toBe(false);
      expect(e.preventDefault).not.toHaveBeenCalled();
      expect(ran).toEqual([]);
    });

    it("is not handled when the first answering command is unavailable (the next is not tried)", () => {
      aArgs = { ids: ["t1"] };
      aAvailable = false;
      expect(shared.handleKey(keyEvent("Backspace"))).toBe(false);
      expect(ran).toEqual([]);
    });

    it("`only` skips the commands outside the set", () => {
      aArgs = { ids: ["t1"] };
      expect(shared.handleKey(keyEvent("Backspace"), new Set<CommandId>(["list.delete"]))).toBe(true);
      expect(ran).toEqual([["list.delete", { ids: ["l1"] }]]);
    });

    it("is not handled in a text field", () => {
      const e = { ...keyEvent("Backspace"), target: { tagName: "INPUT", type: "text" } };
      expect(shared.handleKey(e)).toBe(false);
      expect(e.preventDefault).not.toHaveBeenCalled();
      expect(ran).toEqual([]);
    });
  });

  it("a plain shortcut still runs its command with no arguments", () => {
    expect(kb.handleKey(keyEvent("c"))).toBe(true);
    expect(ran).toEqual([["task.new", undefined]]);
  });

  it("keyFor: the binding whose args shallow-equal the given ones, else the plain shortcut for none", () => {
    expect(kb.keyFor("task.setPriority", { id: "t1", priority: 3 })).toBe("1");
    expect(kb.keyFor("task.setPriority", { id: "t1", priority: 1 })).toBe("3");
    expect(kb.keyFor("task.setPriority", { id: "t1", priority: 2 })).toBeUndefined();
    expect(kb.keyFor("task.setPriority", { id: "t2", priority: 3 })).toBeUndefined();
    expect(kb.keyFor("task.setPriority", { id: "t1", priority: 3, extra: 1 })).toBeUndefined();
    expect(kb.keyFor("task.setPriority")).toBeUndefined();
    subject = undefined;
    expect(kb.keyFor("task.setPriority", { id: "t1", priority: 3 })).toBeUndefined();
    expect(kb.keyFor("task.new")).toBe("c");
    expect(kb.keyFor("task.new", { group: "x" })).toBeUndefined();
    expect(kb.keyFor("calendar.today")).toBeUndefined();
  });

  it("keyFor matches args whose items arrays hold shallow-equal subjects (ADR 0023: a set row's hint)", () => {
    const ctx = fakeContext(fakeEngine());
    const items = (c: CommandContext) => c.ui.selection()?.items.map((i) => (i.occurrence === undefined ? { id: i.id } : { id: i.id, occurrence: i.occurrence }));
    const set = createCommands(
      ctx,
      createRegistry([
        {
          id: "task.toggleDone",
          title: "Complete",
          keys: [{ shortcut: "x", title: "Complete", args: (c: CommandContext) => ({ items: items(c) }) }],
          run: () => ({ kind: "effect" }),
        },
        {
          id: "task.retag",
          title: "Retag",
          keys: [{ shortcut: "t", title: "Retag", args: () => ({ items: [{ id: "a", from: ["x"] }], to: null }) }],
          run: () => ({ kind: "effect" }),
        },
      ] as unknown as AnyCommand[]),
      { apple: true },
    );
    ctx.ui.setSelection({ id: "b", surface: "sidebar", items: [{ id: "a", surface: "sidebar" }, { id: "b", surface: "sidebar" }] });
    expect(set.keyFor("task.toggleDone", { items: [{ id: "a" }, { id: "b" }] })).toBe("x");
    expect(set.keyFor("task.toggleDone", { items: [{ id: "b" }, { id: "a" }] })).toBeUndefined();
    expect(set.keyFor("task.toggleDone", { items: [{ id: "a" }] })).toBeUndefined();
    expect(set.keyFor("task.toggleDone", { items: [{ id: "a" }, { id: "b", occurrence: "2026-11-23" }] })).toBeUndefined();
    expect(set.keyFor("task.toggleDone", { items: [{ id: "a" }, { id: "b" }], extra: 1 })).toBeUndefined();
    // One level only: an array inside an item is compared by reference.
    expect(set.keyFor("task.retag", { items: [{ id: "a", from: ["x"] }], to: null })).toBeUndefined();
    set.dispose();
  });

  it("bindings: each binding's key and static title, its arguments resolved on the context when asked", () => {
    const b = kb.bindings("task.setPriority");
    expect(b.map((x) => [x.shortcut, x.title])).toEqual([
      ["1", "Priority: High"],
      ["3", "Priority: Low"],
    ]);
    expect(b[0]!.args()).toEqual({ id: "t1", priority: 3 });
    subject = undefined;
    expect(b[0]!.args()).toBeUndefined();
    expect(kb.bindings("task.new")).toEqual([]);
  });
});
