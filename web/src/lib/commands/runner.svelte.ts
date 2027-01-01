import { clone } from "@bufbuild/protobuf";
import { t as tr } from "../core/i18n";
import { uuidv7 } from "../core/id";
import { EntityKind, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import { loadUuid5 } from "../core/uuid5-chunk";
import { UuidNotLoaded } from "../model/task-tag";
import type { Mutation, RejectInfo } from "../sync";
import { invertStep, type PreImage } from "./invert";
import { createKeymap, isApplePlatform, type KeyEventLike } from "./keymap";
import type { Registry } from "./registry";
import type { Args, CalendarView, CommandContext, CommandId, CommandResult, EffectOutcome, History, RunOutcome, SidebarView, UiPorts } from "./types";

// The command runner (spec M1c §2.3, ADRs 0004 and 0005): runs commands, applies data steps
// through `engine.mutate` and keeps the undo/redo stacks of one engine.

export interface Commands extends History {
  run<K extends CommandId>(id: K, ...args: Args<K>): RunOutcome;
  /**
   * `run` without the client's refusal (billing spec §5.4): an editor's save of text typed before the access ended,
   * so nothing typed is lost. The server holds the step (`PAYMENT_REQUIRED`) and it syncs once access returns.
   */
  runSaved<K extends CommandId>(id: K, ...args: Args<K>): RunOutcome;
  available<K extends CommandId>(id: K, ...args: Args<K>): boolean;
  title<K extends CommandId>(id: K, ...args: Args<K>): string;
  /** Read-only registry metadata for menus and the palette: the raw shortcut (`mod+z`), the danger, internal and search-only flags. */
  meta(id: CommandId): { shortcut?: string; danger?: boolean; internal?: boolean; searchOnly?: true };
  /** The search words of the command run with `args` (a function of them, or the command's list; none: empty). */
  keywords(id: CommandId, args?: unknown): readonly string[];
  /** Every registered id, in registration order (the palette's and the cheat sheet's order). */
  ids(): readonly CommandId[];
  /**
   * The command's `variants(ctx)` evaluated with the runner's context (ADR 0013), `undefined`
   * when it has none or the id is unknown. The caller filters each with `available(id, args)`
   * and titles it with `title(id, args)`.
   */
  variants(id: CommandId): readonly unknown[] | undefined;
  /**
   * The raw key (`x`, `mod+z`) that runs `id` with `args` now (ADR 0015, the palette's hint): the
   * first key binding whose `args(ctx)` shallow-equals `args` (same own keys, `===` values; an array
   * value, a set's `items`, element-wise by the same rule, ADR 0023), else,
   * for no `args`, the plain shortcut. Throws on an unknown id.
   */
  keyFor(id: CommandId, args?: unknown): string | undefined;
  /**
   * The key bindings of `id` (ADR 0015) as the cheat sheet reads them: each one's key, its static
   * title and `args()`, its arguments resolved on the context now (`undefined`: not handled now).
   * The titling is the sheet's (`features/palette/groups.ts`). Throws on an unknown id.
   */
  bindings(id: CommandId): readonly { shortcut: string; title: string; args(): unknown }[];
  /**
   * Spec §2.5: runs the matching, available command and prevents the default; true when one ran.
   * A key binding (ADR 0015) runs it with `binding.args(ctx)`; `undefined` args mean the key is not
   * handled (false, the default stays). The first key of a sequence (`g` of `g i`) and the `Escape`
   * that ends it also prevent the default and answer true (M4a §3.2). With `only`, a matched
   * command outside the set is left alone (false, its binding's args never read) and a sequence
   * prefix is never started: a widget that routes just some shortcuts itself (the task editor:
   * undo and redo).
   */
  handleKey(e: KeyEventLike & { preventDefault(): void }, only?: ReadonlySet<CommandId>): boolean;
  /** Drops a pending sequence prefix (`app` calls it on the window's `blur`). */
  resetKeys(): void;
  /**
   * Fires before the history changes: a command runs, an undo or redo executes (once, also for
   * `app.undo` calling `undo()`), or a reject drops an entry from a stack.
   */
  onHistoryChange(cb: () => void): () => void;
  /**
   * The account's access allows a data change now (billing spec §5.4, `ctx.access`; reactive). An entry point that
   * would open an input outside a command (a draft from a gesture, an editor's fields) checks it first and runs
   * `billing.open` instead, so nobody types into a dead end.
   */
  readonly canEdit: boolean;
  /** Unsubscribes from `engine.onReject`. */
  dispose(): void;
}

export interface CommandsOptions {
  /** `mod` is `metaKey` (default: `isApplePlatform()`). */
  apple?: boolean;
  /** Entries per stack (default 100). */
  depth?: number;
  /** The text of a reject's notice, `undefined` for none (the real one comes from `app`). */
  rejectMessage?: (r: RejectInfo) => string | undefined;
}

/**
 * A stack entry: the step that undoes (or redoes) one application, and the `clientMutId`s of that
 * application, whose reject makes the entry meaningless. A coalesced entry (ADR 0008) keeps the
 * inverse of its first run and the `clientMutId`s of every merged run (plan R4).
 */
interface Entry {
  mutations: Mutation[];
  sent: string[];
}

const DEFAULT_REJECT = tr("The server rejected a change.");

/**
 * The UI ports a command calls to act (not to read) while it builds its step. Without access (billing spec §5.4) they
 * are held until the step is known to pass, so a refused step shows nothing of its own ("Task deleted · Undo", the
 * completion moment, a selection of a copy that was never made). Order is kept: any other call on `ui`, `calendar` or
 * `view` (a scroll, a picker, a setter) plays the held calls first, as they would have run; a read (`READ_PORTS`, a
 * property) plays nothing, so a refused step's own reads never show its held calls (a refused `task.duplicate` reads
 * the editor after it selected its copy) and see the state before them.
 */
const ACTING_PORTS: ReadonlySet<PropertyKey> = new Set<keyof UiPorts>([
  "navigate",
  "back",
  "focus",
  "notify",
  "showPane",
  "openEditor",
  "closeEditor",
  "showOverlay",
  "openPaywall",
  "follow",
  "clearSelection",
  "select",
  "showPanel",
  "pickListCover",
  "openEvent",
  "completed",
  "attach",
]);

/** `calendar` and `view` hold nothing: every call on them but a read plays the held UI calls first. */
const NO_PORTS: ReadonlySet<PropertyKey> = new Set();

/** The ports that only read: calling one plays no held call. */
const READ_PORTS: ReadonlySet<PropertyKey> = new Set<keyof UiPorts | keyof CalendarView | keyof SidebarView>([
  "route",
  "layout",
  "editor",
  "overlay",
  "selection",
  "listSelection",
  "panel",
  "selectedImage",
  "selectedAttachment",
  "calendarsBeforeHideAll",
  "isCollapsed",
  "isDoneOpen",
]);

/** A step without access passes only when it changes nothing but preferences (billing spec §5.4). */
const settingsOnly = (muts: readonly Mutation[]) => muts.every((m) => m.entity === EntityKind.USER_SETTINGS);

/** The runtime of one signed-in session; `app` creates one per engine and disposes it. */
export function createCommands(
  base: Omit<CommandContext, "history" | "run">,
  reg: Registry,
  o: CommandsOptions = {},
): Commands {
  const depth = o.depth ?? 100;
  const rejectMessage = o.rejectMessage ?? (() => DEFAULT_REJECT);
  const keymap = createKeymap(reg, o.apple ?? isApplePlatform());
  const { engine } = base;
  const pre: PreImage = {
    task: (id) => engine.tasks.get(id),
    list: (id) => engine.lists.get(id),
    tag: (id) => engine.tags.get(id),
    taskTag: (id) => engine.taskTags.get(id),
    userSettings: (id) => engine.settings.get(id),
    goal: (id) => engine.goalRow(id),
    goalCheckin: (id) => engine.checkins.get(id),
    lifeRecord: (id) => engine.lifeRecords.get(id),
  };

  // The stacks are plain arrays; only the counters behind `canUndo` / `canRedo` are reactive.
  const undoStack: Entry[] = [];
  const redoStack: Entry[] = [];
  let undoCount = $state(0);
  let redoCount = $state(0);
  /** Forward `clientMutId` → the entry holding its inverse (on either stack). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const owner = new Map<string, Entry>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const runListeners = new Set<() => void>();
  let running = 0;
  /**
   * The entry the last data run pushed or merged into, and its key, while the next run may still
   * merge into it (ADR 0008). Any other data run, an undo or a redo ends it.
   */
  let open: { entry: Entry; key: string } | undefined;

  function refresh() {
    undoCount = undoStack.length;
    redoCount = redoStack.length;
  }
  function forget(e: Entry) {
    for (const id of e.sent) owner.delete(id);
  }
  function push(stack: Entry[], e: Entry) {
    stack.push(e);
    for (const id of e.sent) owner.set(id, e);
    if (stack.length > depth) forget(stack.shift()!);
  }
  function clear(stack: Entry[]) {
    stack.forEach(forget);
    stack.length = 0;
  }
  function emitChange() {
    for (const cb of runListeners) cb();
  }

  /** A clone of each mutation with a fresh `clientMutId` and, on a DELETE, a fresh `trashBatchId`. */
  function stamp(muts: readonly Mutation[]): Mutation[] {
    return muts.map((m) => {
      const c = clone(MutationSchema, m);
      c.clientMutId = uuidv7();
      if (c.op === Op.DELETE) c.trashBatchId = uuidv7();
      return c;
    });
  }

  /** Spec §2.3 "Applying a step": fresh identity, inverse from the pre-image, `engine.mutate`. */
  function apply(muts: readonly Mutation[], own?: readonly Mutation[]): Entry | undefined {
    const fresh = stamp(muts);
    const inverse = own ? own.map((m) => clone(MutationSchema, m)) : invertStep(fresh, pre);
    engine.mutate(fresh);
    return inverse.length > 0 ? { mutations: inverse, sent: fresh.map((m) => m.clientMutId) } : undefined;
  }

  /**
   * Rows a step outside the history took away for good (a PURGE of one row: an empty note, ADR 0102) leave the entries: there
   * is nothing of theirs to undo, and an entry with nothing else in it goes.
   */
  function forgetGone(muts: readonly Mutation[]) {
    const gone = muts.filter((m) => m.op === Op.PURGE && m.trashBatchId === "");
    if (gone.length === 0) return;
    const isGone = (m: Mutation) => gone.some((g) => g.entity === m.entity && g.id === m.id);
    for (const stack of [undoStack, redoStack]) {
      for (const e of stack.filter((one) => one.mutations.some(isGone))) {
        e.mutations = e.mutations.filter((m) => !isGone(m));
        if (e.mutations.length > 0) continue;
        forget(e);
        stack.splice(stack.indexOf(e), 1);
        if (open?.entry === e) open = undefined;
      }
    }
    refresh();
  }

  /**
   * ADR 0008: sends `muts` as part of `e`, the top undo entry. No inverse is computed: `e` keeps
   * the one of its first run; the new `clientMutId`s join its `sent` ids (R4).
   */
  function merge(e: Entry, muts: readonly Mutation[]) {
    const fresh = stamp(muts);
    engine.mutate(fresh);
    for (const m of fresh) {
      e.sent.push(m.clientMutId);
      owner.set(m.clientMutId, e);
    }
  }

  /**
   * The ADR 0008 contract: a merged run may only UPDATE fields the entry's (first) inverse
   * restores, or undo would leave part of it applied. A run outside that footprint is its own entry. What the entry
   * created goes whole with its undo (a PURGE of that row), so any change of it is inside.
   */
  function covers(e: Entry, muts: readonly Mutation[]): boolean {
    return muts.every((m) => {
      const paths = m.mask?.paths;
      if (m.op !== Op.UPDATE || paths === undefined) return false;
      return e.mutations.some(
        (i) =>
          i.entity === m.entity &&
          i.id === m.id &&
          ((i.op === Op.PURGE && i.trashBatchId === "") || (i.op === Op.UPDATE && paths.every((f) => i.mask?.paths.includes(f)))),
      );
    });
  }

  /**
   * Billing spec §5.4: the refusal of a step or an input command without access. Nothing was applied; `billing.open`
   * runs after the current run (ADR 0005: never nested), once for every refusal of one turn.
   */
  let paywallQueued = false;
  function paywall(): "paywall" {
    if (!paywallQueued) {
      paywallQueued = true;
      queueMicrotask(() => {
        paywallQueued = false;
        if (reg.get("billing.open") && available("billing.open", undefined)) run("billing.open", undefined);
      });
    }
    return "paywall";
  }

  /**
   * `ctx` with its acting UI ports held (`ACTING_PORTS`) while it builds a step: `release(true)` plays what is still
   * held, `release(false)` drops it. Any other call on `ui`, `calendar` or `view` but a read plays the held calls
   * first, so the order of a command's side effects never changes (an effect's navigate before its scroll, before its
   * picker); only the calls after a step's last such call can be dropped.
   */
  function holdUi(): { ctx: CommandContext; release(play: boolean): void } {
    const calls: (() => void)[] = [];
    let holding = true;
    const flush = () => {
      for (const call of calls.splice(0)) call();
    };
    function wrap<T extends object>(target: T, held: ReadonlySet<PropertyKey>): T {
      return new Proxy(target, {
        get(t, key) {
          const v: unknown = Reflect.get(t, key);
          const fn = typeof v === "function" ? (v as (...a: unknown[]) => unknown) : undefined;
          if (holding && fn && held.has(key)) {
            return (...args: unknown[]) => {
              const call = () => fn.apply(t, args);
              if (holding) calls.push(call);
              else call();
            };
          }
          if (!fn) return v;
          return (...args: unknown[]) => {
            if (holding && !READ_PORTS.has(key)) flush();
            return fn.apply(t, args);
          };
        },
      });
    }
    return {
      ctx: { ...ctx, ui: wrap(base.ui, ACTING_PORTS), calendar: wrap(base.calendar, NO_PORTS), view: wrap(base.view, NO_PORTS) },
      release(play) {
        holding = false;
        const queued = calls.splice(0);
        if (play) for (const call of queued) call();
      },
    };
  }

  function step(from: Entry[], to: Entry[]) {
    const e = from.at(-1);
    if (!e) return;
    // Billing spec §5.4: an undo or redo without access is refused like any data step; the entry stays.
    if (!base.access.current.canEdit && !settingsOnly(e.mutations)) {
      paywall();
      return;
    }
    if (running === 0) emitChange();
    open = undefined;
    const back = apply(e.mutations);
    from.pop();
    forget(e);
    if (back) push(to, back);
    refresh();
  }

  // The per-id argument types are checked at the public signatures; inside, one loose shape.
  type Loose = {
    id: CommandId;
    server?: true;
    input?: true;
    background?(a: unknown): boolean;
    when?(ctx: CommandContext, a: unknown): boolean;
    run(ctx: CommandContext, a: unknown): CommandResult;
    title: string | ((ctx: CommandContext, a: unknown) => string);
    shortcut?: string;
    danger?: boolean;
    internal?: boolean;
    searchOnly?: true;
    keywords?: readonly string[] | ((a: unknown) => readonly string[]);
    variants?: (ctx: CommandContext) => readonly unknown[];
    keys?: readonly { shortcut: string; title: string; args(ctx: CommandContext): unknown }[];
  };
  function command(id: CommandId): Loose {
    const c = reg.get(id);
    if (!c) throw new Error(`commands: unknown command "${id}"`);
    return c as unknown as Loose;
  }

  /**
   * `when`, with the tag links' lazy chunk in mind (shell budget): a task-tag link's id is a UUIDv5 from `core/uuid5-chunk`,
   * and a plan that builds one throws `UuidNotLoaded` until the chunk has landed. It builds a link after every refusal, so a
   * `when` that throws it is true (the run, after the chunk, asks again).
   */
  function holds(c: Loose, a: unknown): boolean {
    if (c.server && ctx.demo && !ctx.demoOffers?.includes(c.id)) return false;
    if (c.when === undefined) return true;
    try {
      return c.when(ctx, a);
    } catch (e) {
      if (e instanceof UuidNotLoaded) return true;
      throw e;
    }
  }

  function available(id: CommandId, a: unknown): boolean {
    return holds(command(id), a);
  }

  function titleOf(c: Loose, a: unknown): string {
    return typeof c.title === "string" ? c.title : c.title(ctx, a);
  }

  /**
   * Same own keys with `===` values (a binding's args against a palette variant's); an array value (a
   * set's `items`, ADR 0023) matches element-wise by the same rule, one level only (`inner`).
   */
  function shallowEqual(a: unknown, b: unknown, inner = false): boolean {
    if (a === b) return true;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => {
      if (!Object.hasOwn(b, k)) return false;
      const x = (a as Record<string, unknown>)[k];
      const y = (b as Record<string, unknown>)[k];
      return x === y || (!inner && Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => shallowEqual(v, y[i], true)));
    });
  }

  function afterUuid5(id: CommandId, a: unknown): Promise<EffectOutcome> {
    const cancelled: EffectOutcome = { ok: false, error: "cancelled" };
    return loadUuid5()
      .then(
        () => {
          const o = run(id, a);
          return o === "ran" ? { ok: true as const } : o === "unavailable" || o === "paywall" ? cancelled : o;
        },
        // A failed load: nothing was written, the next run retries.
        () => cancelled,
      )
      .catch((e: unknown) => {
        // Only the rerun can reject here (the load's failure is handled above): a genuine error is not swallowed.
        console.error(e);
        return cancelled;
      });
  }

  function run(id: CommandId, a: unknown, saved?: true): RunOutcome {
    // ADR 0005: no nested steps. An effect runs a data command only after its await.
    if (running > 0) throw new Error("commands: ctx.run inside a running command");
    const c = command(id);
    if (!holds(c, a)) return "unavailable";
    // Billing spec §5.4: without access, an input command is refused before it opens anything; any other command runs
    // with its acting UI held until its step is known to pass.
    const canEdit = saved || base.access.current.canEdit;
    if (!canEdit && c.input) return paywall();
    const hold = canEdit ? undefined : holdUi();
    if (!c.background?.(a)) emitChange();
    running++;
    try {
      let r: CommandResult;
      try {
        r = c.run(hold?.ctx ?? ctx, a);
      } catch (e) {
        if (!(e instanceof UuidNotLoaded)) throw e;
        // A step that links a tag before the lazy UUIDv5 chunk has landed (preloaded at idle): nothing is written, an effect
        // awaits the chunk and runs the command again (ADR 0005: after a real await, `when` re-checked), so it stays one
        // command and one undo step. A failed load resolves cancelled (callers drop the promise, so a rejection would
        // be unhandled).
        r = { kind: "effect", done: afterUuid5(id, a) };
      }
      // A refused step (billing spec §5.4): nothing applied, no undo entry, and none of its own UI shown.
      const refused = hold !== undefined && r !== null && r.kind === "data" && r.mutations.length > 0 && !settingsOnly(r.mutations);
      hold?.release(!refused);
      if (refused) return paywall();
      if (r === null) return "unavailable";
      if (r.kind === "effect") return r.done ?? "ran";
      if (r.mutations.length === 0) return "unavailable";
      if (r.undo === false) {
        // ADR 0011: sent like any step, but the history stays as it is: no entry, redo kept,
        // and an open coalescing run stays open. A reject has no entry to drop (`owner` has no
        // record of these ids); it only shows the usual notice.
        engine.mutate(stamp(r.mutations));
        forgetGone(r.mutations);
        return "ran";
      }
      const top = undoStack.at(-1);
      // ADR 0008: only a run straight after the one that opened the entry, with the same key and
      // within the entry's footprint.
      if (r.coalesce !== undefined && open?.key === r.coalesce && open.entry === top && covers(top, r.mutations)) {
        merge(top, r.mutations);
      } else {
        const e = apply(r.mutations, r.inverse);
        if (e) push(undoStack, e);
        open = e && r.coalesce !== undefined ? { entry: e, key: r.coalesce } : undefined;
      }
      clear(redoStack);
      refresh();
      return "ran";
    } finally {
      running--;
    }
  }

  const offReject = engine.onReject((r: RejectInfo) => {
    const e = owner.get(r.mutation.clientMutId);
    if (e) {
      // The step a notice action (e.g. "Undo") was shown for is gone: listeners drop it.
      emitChange();
      forget(e);
      for (const stack of [undoStack, redoStack]) {
        const i = stack.indexOf(e);
        if (i >= 0) stack.splice(i, 1);
      }
      refresh();
    }
    const message = rejectMessage(r);
    if (message !== undefined) base.ui.notify({ tone: "error", message });
  });

  const ids = reg.all().map((c) => c.id);
  const commands: Commands = {
    undo: () => step(undoStack, redoStack),
    redo: () => step(redoStack, undoStack),
    get canUndo() {
      return undoCount > 0;
    },
    get canRedo() {
      return redoCount > 0;
    },
    creationOf: (id) => undoStack.find((e) => e.mutations.some((m) => m.op === Op.PURGE && m.trashBatchId === "" && m.id === id))?.mutations,
    run: (id, ...args) => run(id, args[0]),
    runSaved: (id, ...args) => run(id, args[0], true),
    available: (id, ...args) => available(id, args[0]),
    title: (id, ...args) => titleOf(command(id), args[0]),
    meta: (id) => {
      const { shortcut, danger, internal, searchOnly } = command(id);
      return { shortcut, danger, internal, searchOnly };
    },
    keywords: (id, args) => {
      const k = command(id).keywords;
      return typeof k === "function" ? k(args) : (k ?? []);
    },
    ids: () => ids,
    variants: (id) => reg.get(id)?.variants?.(ctx),
    keyFor(id, args) {
      const c = command(id);
      for (const k of c.keys ?? []) {
        const a = k.args(ctx);
        if (a !== undefined && shallowEqual(a, args)) return k.shortcut;
      }
      return args === undefined ? c.shortcut : undefined;
    },
    bindings: (id) => (command(id).keys ?? []).map((k) => ({ shortcut: k.shortcut, title: k.title, args: () => k.args(ctx) })),
    handleKey(e, only) {
      const m = keymap.match(e);
      if (m === undefined) return false;
      if (m === "pending" || m === "consumed") {
        // A widget that routes just some keys itself (`only`) never starts a prefix.
        if (only) {
          keymap.reset();
          return false;
        }
        e.preventDefault();
        return true;
      }
      // A shared key (ADR 0039) goes to the first command whose binding answers now; when that command
      // is not available the key is not handled (the next one is not tried).
      for (const c of [m, ...(m.also ?? [])]) {
        if (only && !only.has(c.id)) continue;
        const a = c.binding === undefined ? undefined : command(c.id).keys![c.binding]!.args(ctx);
        // A key binding runs the command with its arguments of now (ADR 0015); none: not handled.
        if (c.binding !== undefined && a === undefined) continue;
        if (!available(c.id, a)) return false;
        e.preventDefault();
        run(c.id, a);
        return true;
      }
      return false;
    },
    resetKeys: () => keymap.reset(),
    get canEdit() {
      return base.access.current.canEdit;
    },
    onHistoryChange(cb) {
      runListeners.add(cb);
      return () => runListeners.delete(cb);
    },
    dispose: offReject,
  };
  // Commands reach undo/redo (`app.undo`, `app.redo`) through `ctx.history`, and effects start a
  // data command after their await through `ctx.run` (ADR 0005).
  const ctx: CommandContext = { ...base, history: commands, run: commands.run };
  return commands;
}
