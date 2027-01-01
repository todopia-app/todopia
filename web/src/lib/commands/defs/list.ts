import { t, tk, tn } from "../../core/i18n";
import { CoverSource, ListKind, type List } from "../../core/pb/todopia/sync/v1/entities_pb";
import {
  HUES,
  hueTitle,
  MAX_LIST_NAME,
  canMoveList,
  cleanName,
  createList,
  listDepth,
  liveLists,
  listTreeOrder,
  moveList,
  nextHue,
  renameList,
  setListColor,
  setListCover,
  topmostLists,
  trashCounts,
  trashList,
} from "../../model/list";
import { coversEqual } from "../../model/cover";
import { goalsInOrder, liveGoal } from "../../model/goal";
import { keyForDrop } from "../../model/order";
import { endSortKey } from "../../model/task";
import { loadListSet, loadedListSet } from "../list-set-chunk";
import { loadQuestions } from "../questions-chunk";
import type { Command, CommandArgs, CommandContext, CommandResult, EffectOutcome, ListSet, RunOutcome } from "../types";
import { revealList } from "./app";
import { viaGoalStep } from "./goal";

// List commands (M2b spec §5.1). Data commands only describe mutations; the runner applies them.
// The tree rules (`canMoveList`, depth) mirror the server's, which stays the authority.

const MAX_DEPTH = 10;

/** The live (not trashed) list, if any. */
function liveList(ctx: CommandContext, id: string): List | undefined {
  const l = ctx.engine.lists.get(id);
  return l !== undefined && !l.deletedAt ? l : undefined;
}

/** A live list other than the Inbox (which cannot be renamed, moved or deleted). */
function customList(ctx: CommandContext, id: string): List | undefined {
  const l = liveList(ctx, id);
  return l !== undefined && l.kind !== ListKind.INBOX ? l : undefined;
}

/** Whether `a` is a list command's set form (its wording counts: "Delete 3 lists"); the single form keeps today's. */
const isListSet = (a: object): a is ListSet => "ids" in a;

/** The selected lists a set form counts in its wording: the live custom ones, else what was given. */
const countOf = (ctx: CommandContext, a: ListSet) => listTreeOrder(ctx.engine, a.ids).length || a.ids.length;

/**
 * The argument of a list command for the selected lists: `{ids}` from two on, the single form `{id}` with one (the
 * single list's wording and menu, spec §4.2), none without a list set.
 */
function listSubject(ctx: CommandContext): { id: string } | ListSet | undefined {
  const ids = ctx.ui.listSelection();
  if (ids === null) return undefined;
  return ids.length === 1 ? { id: ids[0]! } : { ids };
}

/** `variants` of `list.pickParent` and `list.delete`: the list set while there is one, else none (a single list's menu names its own). */
const forListSet = (ctx: CommandContext): ({ id: string } | ListSet)[] => {
  const a = listSubject(ctx);
  return a === undefined ? [] : [a];
};

/**
 * `variants` of the list cover commands (list covers spec §4.4): the one selected list; none for a list set (the cover
 * commands have no set form) or without a list selection.
 */
const forOneList = (ctx: CommandContext): { id: string }[] => {
  const a = listSubject(ctx);
  return a !== undefined && !isListSet(a) ? [a] : [];
};

/** A key binding's `args` for the list set; none, the key is not handled. */
const onListSet = listSubject;

const tooLong = (name: string) => [...name].length > MAX_LIST_NAME;

/** Whether a new list fits under the parent (`undefined` = top level): a live, non-Inbox parent above depth 10. */
function canNestUnder(ctx: CommandContext, parentId: string | undefined): boolean {
  if (parentId === undefined) return true;
  return customList(ctx, parentId) !== undefined && listDepth(ctx.engine, parentId) < MAX_DEPTH;
}

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

export const newList: Command<"list.new"> = {
  id: "list.new",
  input: true,
  title: (_ctx, a) => (a.parentId === undefined ? t("New list") : t("New sublist")),
  when: (ctx, a) => ctx.ui.route().name === "home" && canNestUnder(ctx, a.parentId),
  run: (ctx, a) => {
    if (a.parentId !== undefined) ctx.view.expand(a.parentId);
    ctx.ui.focus({ kind: "newList", parentId: a.parentId ?? null });
    return { kind: "effect" };
  },
};

export const create: Command<"list.create"> = {
  id: "list.create",
  title: t("Create list"),
  when: (ctx, a) => {
    const name = cleanName(a.name);
    return name !== "" && !tooLong(name) && canNestUnder(ctx, a.parentId);
  },
  run: (ctx, a) => {
    const name = cleanName(a.name);
    if (name === "" || tooLong(name) || !canNestUnder(ctx, a.parentId)) return null;
    const parentId = a.parentId ?? null;
    // The whole index (trashed rows and, at the top level, the Inbox included): a key taken from
    // the live lists only could repeat the key of a trashed last row.
    const sortKey = endSortKey(ctx.engine.listsIn(parentId));
    const color = nextHue(ctx.engine.lists.values());
    return { kind: "data", mutations: [createList({ name, parentId, color, sortKey })] };
  },
};

export const startRename: Command<"list.startRename"> = {
  id: "list.startRename",
  input: true,
  title: t("Rename"),
  when: (ctx, a) => customList(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    ctx.ui.focus({ kind: "listName", id: a.id });
    return { kind: "effect" };
  },
};

export const rename: Command<"list.rename"> = {
  id: "list.rename",
  title: t("Rename list"),
  when: (ctx, a) => {
    const l = customList(ctx, a.id);
    const name = cleanName(a.name);
    return l !== undefined && name !== "" && !tooLong(name) && name !== l.name;
  },
  run: (ctx, a) => {
    const l = customList(ctx, a.id);
    const name = cleanName(a.name);
    if (l === undefined || name === "" || tooLong(name) || name === l.name) return null;
    return { kind: "data", mutations: [renameList(l, name)] };
  },
};

export const setColor: Command<"list.setColor"> = {
  id: "list.setColor",
  title: (_ctx, a) => hueTitle(a.color),
  // Allowed on the Inbox.
  when: (ctx, a) => {
    const l = liveList(ctx, a.id);
    // Available for the current hue too (R1): the Colour menu shows all eight, the current one checked.
    return l !== undefined && (HUES as readonly string[]).includes(a.color);
  },
  run: (ctx, a) => {
    const l = liveList(ctx, a.id);
    if (l === undefined || l.color === a.color) return null;
    return { kind: "data", mutations: [setListColor(l, a.color)] };
  },
};

export const pickCover: Command<"list.pickCover"> = {
  id: "list.pickCover",
  input: true,
  server: true,
  title: (ctx, a) => (liveList(ctx, a.id)?.cover === undefined ? t("Set cover…") : t("Change cover…")),
  // Allowed on the Inbox, like the colour.
  when: (ctx, a) => liveList(ctx, a.id) !== undefined,
  variants: forOneList,
  run: (ctx, a) => {
    revealList(ctx, a.id);
    if (ctx.ui.panel() !== "lists") ctx.ui.showPanel("lists");
    ctx.ui.pickListCover(a.id);
    return { kind: "effect" };
  },
};

export const setCoverCmd: Command<"list.setCover"> = {
  id: "list.setCover",
  server: true,
  title: t("Set cover"),
  internal: true,
  when: (ctx, a) => liveList(ctx, a.id) !== undefined && a.cover.source !== CoverSource.NONE,
  run: (ctx, a) => {
    const l = liveList(ctx, a.id);
    if (l === undefined || a.cover.source === CoverSource.NONE || coversEqual(l.cover, a.cover)) return null;
    return { kind: "data", mutations: [setListCover(l, a.cover)] };
  },
};

const applyGoal = viaGoalStep("list.applyGoal");

/**
 * A list's goal, the default goal of the tasks put in it (ADR 0076); "" clears. Setting a live goal while the list (and
 * its sublists that would take it) holds open tasks without a goal asks whether to link them; the answer runs
 * `list.applyGoal`, one undo step. Clearing or a list with nothing to link asks nothing; the list's own goal writes
 * nothing. ⌘K: one variant per live goal but the selected list's own, and "Clear list goal" when it has one.
 */
export const setGoal: Command<"list.setGoal"> = {
  id: "list.setGoal",
  title: (ctx, a) => (a.goalId === "" ? t("Clear list goal") : t("Set list goal: {title}", { title: liveGoal(ctx.engine, a.goalId)?.title ?? "" }).trimEnd()),
  keywords: tk("goal, step, default"),
  // The list's own goal (and None while it has none) stays available: the menu's checked row, a run that changes nothing.
  when: (ctx, a) => liveList(ctx, a.id) !== undefined && (a.goalId === "" || liveGoal(ctx.engine, a.goalId) !== undefined),
  variants: (ctx) =>
    forOneList(ctx).flatMap(({ id }) => {
      const own = liveGoal(ctx.engine, liveList(ctx, id)?.goalId)?.id;
      return [...goalsInOrder(ctx.engine).filter((g) => g.id !== own).map((g) => ({ id, goalId: g.id })), ...(own === undefined ? [] : [{ id, goalId: "" }])];
    }),
  // The question and the step are the lazy goal chunk's.
  run: viaGoalStep("list.setGoal"),
};

export const applyGoalCmd: Command<"list.applyGoal"> = {
  id: "list.applyGoal",
  title: t("Set list goal"),
  internal: true,
  when: (ctx, a) => {
    const l = liveList(ctx, a.id);
    return l !== undefined && l.goalId !== a.goalId && (a.goalId === "" || liveGoal(ctx.engine, a.goalId) !== undefined);
  },
  run: applyGoal,
};

export const removeCover: Command<"list.removeCover"> = {
  id: "list.removeCover",
  title: t("Remove cover"),
  when: (ctx, a) => liveList(ctx, a.id)?.cover !== undefined,
  variants: forOneList,
  run: (ctx, a) => {
    const l = liveList(ctx, a.id);
    return l?.cover === undefined ? null : { kind: "data", mutations: [setListCover(l, undefined)] };
  },
};

const validIndex = (n: number) => Number.isFinite(n) && n >= 0;

/** `list.move`'s set form's lists (the topmost, in tree order) when each may go under `a.parentId` (`canMoveList`: depth ≤ 10, no cycle, none into itself). */
function movingSet(ctx: CommandContext, a: ListSet & { parentId: string | null; index: number }): List[] | undefined {
  if (!validIndex(a.index)) return undefined;
  const top = topmostLists(ctx.engine, a.ids);
  return top.length > 0 && top.every((l) => canMoveList(ctx.engine, l.id, a.parentId)) ? top : undefined;
}

type ListSetStep = typeof import("../list-set-step");

/**
 * A set form's run (list multi-selection, ADR 0039): its arguments, titles and `when` are the shell's; the step is
 * the lazy `list-set` chunk (`list-set-step.ts`, preloaded at idle). Loaded, the run is that step (a data step: one
 * undo step; or `list.delete`'s question); before, an effect that awaits the chunk and runs the command again
 * (ADR 0005: after a real await, `when` re-checked) — a drop stays one command and one undo step. A failed load
 * writes nothing and resolves cancelled (callers drop the promise, so a rejection would be unhandled).
 */
function viaListSetStep<I extends "list.move" | "list.delete" | "list.trash">(
  ctx: CommandContext,
  id: I,
  a: CommandArgs[I],
  step: (m: ListSetStep) => CommandResult | null,
): CommandResult | null {
  const m = loadedListSet();
  if (m !== undefined) return step(m);
  const outcome = (o: RunOutcome): EffectOutcome | Promise<EffectOutcome> => (o === "ran" ? { ok: true } : o === "unavailable" || o === "paywall" ? cancelled : o);
  return {
    kind: "effect",
    // The three commands take `{ids}` here: `I` only narrows the id.
    done: loadListSet().then(
      () => outcome(ctx.run(id as "list.move", a as CommandArgs["list.move"])),
      () => cancelled,
    ).catch(() => cancelled),
  };
}

export const move: Command<"list.move"> = {
  id: "list.move",
  title: (ctx, a) => (isListSet(a) ? tn(countOf(ctx, a), "Move {n} list", "Move {n} lists") : t("Move list")),
  // No `variants`: a drop names its target.
  when: (ctx, a) => (isListSet(a) ? movingSet(ctx, a) !== undefined : validIndex(a.index) && canMoveList(ctx.engine, a.id, a.parentId)),
  run: (ctx, a) => {
    if (isListSet(a)) {
      const top = movingSet(ctx, a);
      return top === undefined ? null : viaListSetStep(ctx, "list.move", a, (m) => m.moveSet(ctx, top, a.parentId, a.index));
    }
    const l = customList(ctx, a.id);
    if (l === undefined || !validIndex(a.index) || !canMoveList(ctx.engine, a.id, a.parentId)) return null;
    // R3: `index` counts the new parent's live lists without the Inbox and the moved list.
    const siblings = liveLists(ctx.engine, a.parentId);
    // Already there (same parent, same neighbours): nothing to write, nothing to undo.
    const at = Math.min(a.index, siblings.length - (siblings.some((s) => s.id === l.id) ? 1 : 0));
    if ((l.parentId || null) === a.parentId && siblings.findIndex((s) => s.id === l.id) === at) return null;
    const drop = keyForDrop(siblings, a.id, a.index);
    const mutations = [moveList(l, a.parentId, drop.sortKey)];
    if (drop.kind === "rebalance") {
      const byId = new Map(siblings.map((s) => [s.id, s]));
      for (const c of drop.changed) {
        const s = byId.get(c.id);
        if (s !== undefined) mutations.push(moveList(s, s.parentId || null, c.sortKey));
      }
    }
    return { kind: "data", mutations };
  },
};

const pickParentTitle = (ctx: CommandContext, a: CommandArgs["list.pickParent"]) => (isListSet(a) ? tn(countOf(ctx, a), "Move {n} list to…", "Move {n} lists to…") : t("Move list to…"));

export const pickParent: Command<"list.pickParent"> = {
  id: "list.pickParent",
  input: true,
  title: pickParentTitle,
  variants: forListSet,
  when: (ctx, a) => (isListSet(a) ? topmostLists(ctx.engine, a.ids).length > 0 : customList(ctx, a.id) !== undefined),
  // The picker question is the lazy `questions` chunk's (preloaded at idle).
  run: (ctx, a) => ({
    kind: "effect",
    done: loadQuestions().then((m) => (isListSet(a) ? m.pickParents(ctx, a.ids, pickParentTitle(ctx, a)) : m.pickParent(ctx, a.id)), () => cancelled),
  }),
};

function trashed(ctx: CommandContext, l: List) {
  ctx.ui.notify({ message: t("List deleted"), action: { label: t("Undo"), command: "app.undo" } });
  return { kind: "data" as const, mutations: [trashList(l)] };
}

const deleteTitle = (ctx: CommandContext, a: CommandArgs["list.delete"]) => (isListSet(a) ? tn(countOf(ctx, a), "Delete {n} list", "Delete {n} lists") : t("Delete list"));

export const remove: Command<"list.delete"> = {
  id: "list.delete",
  input: true,
  server: true,
  title: deleteTitle,
  danger: true,
  variants: forListSet,
  keys: [
    { shortcut: "Backspace", title: t("Delete lists"), args: onListSet },
    { shortcut: "Delete", title: t("Delete lists"), args: onListSet },
  ],
  when: (ctx, a) => (isListSet(a) ? topmostLists(ctx.engine, a.ids).length > 0 : customList(ctx, a.id) !== undefined),
  run: (ctx, a) => {
    if (isListSet(a)) {
      const top = topmostLists(ctx.engine, a.ids);
      // The step asks first unless nothing but the selected lists goes.
      return top.length === 0 ? null : viaListSetStep(ctx, "list.delete", a, (m) => m.deleteSet(ctx, a.ids, top));
    }
    const l = customList(ctx, a.id);
    if (l === undefined) return null;
    const { lists: sub, tasks } = trashCounts(ctx.engine, a.id);
    // Nothing to lose: no question, so no effect (ADR 0005 allows `ctx.run` only after an await).
    if (sub === 0 && tasks === 0) return trashed(ctx, l);
    // The question is the lazy `questions` chunk's (preloaded at idle); a failed load asks nothing and is cancelled.
    return { kind: "effect", done: loadQuestions().then((m) => m.deleteList(ctx, l, sub, tasks), () => cancelled) };
  },
};

export const trash: Command<"list.trash"> = {
  id: "list.trash",
  server: true,
  title: deleteTitle,
  danger: true,
  internal: true,
  when: (ctx, a) => (isListSet(a) ? topmostLists(ctx.engine, a.ids).length > 0 : customList(ctx, a.id) !== undefined),
  run: (ctx, a) => {
    if (isListSet(a)) {
      const top = topmostLists(ctx.engine, a.ids);
      return top.length === 0 ? null : viaListSetStep(ctx, "list.trash", a, (m) => m.trashSet(ctx, top, countOf(ctx, a)));
    }
    const l = customList(ctx, a.id);
    return l === undefined ? null : trashed(ctx, l);
  },
};

export const reveal: Command<"list.reveal"> = {
  id: "list.reveal",
  title: t("Go to list"),
  // No `variants`: lists have their own palette section (ADR 0013).
  when: (ctx, a) => liveList(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    if (liveList(ctx, a.id) === undefined) return null;
    revealList(ctx, a.id);
    return { kind: "effect" };
  },
};
