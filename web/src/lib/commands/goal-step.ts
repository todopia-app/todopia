import { t as tr, tn } from "../core/i18n";
import type { Goal } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { deviceZone, isoOfEpochDay, wallClock } from "../core/time";
import { checkinDay, goalsInOrder, latestValue, liveGoal, type GoalFields } from "../model/goal";
import { createCheckin, createGoal, pressed, listGoalTasks, openSteps, purgeCheckin, readRows, roundValue, setListGoal, setStepKey, setTaskGoal, stepDropKeys, trashGoal, updateCheckin, updateGoal } from "../model/goal-edit";
import { endSortKey } from "../model/task";
import type { CommandArgs, CommandContext, CommandResult, EffectOutcome } from "./types";

// The goal commands' steps (goals spec §6.8, §8), a lazy chunk of their own (`assets/goal-step-[hash].js`, with
// `model/goal-edit`, as the list set step): the shell keeps the commands' ids, titles, `when` and keys, and loads this
// module through `goal-chunk.ts` (preloaded at idle) before a run builds anything (`defs/goal.ts` `viaGoalStep`). The
// runner has checked `when` (after the chunk's await too, ADR 0005); a step re-reads what it acts on, returns null when
// it is gone, and otherwise one data result: one undo step. Values keep at most 2 decimals (spec §5, `roundValue`). It
// imports nothing of `defs/` (which loads it: a cycle), only `core`, `model` and `./types` (types).

/** The commands whose run is a step of this chunk. */
export type GoalStepId = "goal.create" | "goal.edit" | "goal.delete" | "goal.reorder" | "goal.log" | "goal.press" | "goal.editCheckin" | "goal.deleteCheckin" | "task.setGoal" | "task.orderStep" | "list.setGoal" | "list.applyGoal";

/** Today's `YYYY-MM-DD` on the device's clock, the way the calendar's today is (a check-in dates by it). */
const today = (ctx: CommandContext): string => isoOfEpochDay(wallClock(ctx.now().getTime(), deviceZone()).day);

/** The goal's live check-ins of one date, as the read rule ranks them: the row that is read first. */
const readRow = (ctx: CommandContext, goalId: string, date: string) => readRows(ctx.engine.checkinsOf(goalId).filter((c) => c.date === date))[0];

/** The fields with their numbers rounded (start, target, milestones); the others as given. */
function rounded<F extends Partial<GoalFields>>(f: F): F {
  const r = { ...f };
  if (r.startValue !== undefined) r.startValue = roundValue(r.startValue);
  if (r.targetValue !== undefined) r.targetValue = roundValue(r.targetValue);
  if (r.milestones !== undefined) r.milestones = r.milestones.map(roundValue);
  return r;
}

const data = (...mutations: Mutation[]): CommandResult => ({ kind: "data", mutations });

/** `list.setGoal`'s question's two answers (ADR 0076): act on the tasks, or only on the list; Cancel is the dialog's. */
const choices = (act: string, keep: string) => [
  { value: "link", label: act },
  { value: "new", label: keep },
];

/**
 * The open tasks a change of list `listId`'s goal from `old` (its live goal's id, if any) to `next` acts on: with an old
 * goal, its open steps under the list (unlinked or moved); else, with a new one, the open tasks without a goal (linked).
 */
const listGoalAffects = (ctx: CommandContext, listId: string, old: string | undefined, next: Goal | undefined) =>
  old !== undefined ? listGoalTasks(ctx.engine, listId, old) : next !== undefined ? listGoalTasks(ctx.engine, listId) : [];

/** `value` as the goal's number of today: an UPDATE of the day's read row, or a CREATE. A goal that starts after this device's
 * today (another zone made it) is logged on its start date (R11). */
function logToday(ctx: CommandContext, g: Goal, value: number): Mutation {
  const t = today(ctx);
  const date = g.startDate > t ? g.startDate : t;
  const existing = readRow(ctx, g.id, date);
  return existing !== undefined ? updateCheckin(existing, value) : createCheckin({ goalId: g.id, date, value });
}

/** Each command's step, by its id. */
export const steps: { [K in GoalStepId]: (ctx: CommandContext, a: CommandArgs[K]) => CommandResult | null } = {
  // The goal at the end of the order, then its first check-in when given.
  "goal.create": (ctx, a) => {
    const g = createGoal({ ...rounded(a.fields), id: a.id, title: a.fields.title.trim(), sortKey: endSortKey(goalsInOrder(ctx.engine)) });
    const first = a.firstCheckin;
    return first === undefined ? data(g) : data(g, createCheckin({ goalId: g.id, date: first.date, value: roundValue(first.value) }));
  },

  "goal.edit": (ctx, a) => {
    const g = liveGoal(ctx.engine, a.id);
    if (g === undefined) return null;
    const first = a.firstCheckin;
    return data(updateGoal(g, rounded(a.fields)), ...(first === undefined ? [] : [createCheckin({ goalId: g.id, date: first.date, value: roundValue(first.value) })]));
  },

  // A pure DELETE: the app's goal host closes the page when its goal is no longer live. No id: the open page's (⌘K).
  "goal.delete": (ctx, a) => {
    const g = liveGoal(ctx.engine, a?.id ?? ctx.ui.goal());
    return g === undefined ? null : data(trashGoal(g));
  },

  "goal.reorder": (ctx, a) => {
    const g = liveGoal(ctx.engine, a.id);
    if (g === undefined) return null;
    // A rebalance (ADR 0006): the moved goal and the renumbered neighbours are one result, one undo step (as `list.move`).
    const moved = (a.changed ?? []).flatMap((c) => {
      const n = liveGoal(ctx.engine, c.id);
      return n === undefined ? [] : [updateGoal(n, { sortKey: c.sortKey })];
    });
    return data(updateGoal(g, { sortKey: a.sortKey }), ...moved);
  },

  "goal.log": (ctx, a) => {
    const g = liveGoal(ctx.engine, a.goalId);
    return g === undefined ? null : data(logToday(ctx, g, roundValue(a.value)));
  },

  // The day is in the key: a press after midnight begins a check-in, and an undo step, of its own.
  "goal.press": (ctx, a) => {
    const g = liveGoal(ctx.engine, a.goalId);
    if (g === undefined) return null;
    const now = latestValue(ctx.engine, g.id) ?? g.startValue;
    const value = pressed(g, now, a.by);
    return value === now ? null : { kind: "data", mutations: [logToday(ctx, g, value)], coalesce: `goal-press:${g.id}:${today(ctx)}` };
  },

  // The row that is read for the day takes the value: `id` may be a hidden duplicate of it.
  "goal.editCheckin": (ctx, a) => {
    const day = checkinDay(ctx.engine, a.id);
    const target = day === undefined ? undefined : readRow(ctx, day.goalId, day.date);
    return target === undefined ? null : data(updateCheckin(target, roundValue(a.value)));
  },

  // The whole day goes (a hidden duplicate would otherwise show through). Undo re-creates only the row that was read
  // (R10): rows of one push share the server's `created_at`, so re-creating several would let the id order pick the
  // value. The hidden duplicates never showed and stay deleted.
  "goal.deleteCheckin": (ctx, a) => {
    const day = checkinDay(ctx.engine, a.id);
    if (day === undefined) return null;
    const rows = ctx.engine.checkinsOf(day.goalId).filter((c) => c.date === day.date);
    const shown = readRows(rows)[0];
    return {
      kind: "data",
      mutations: rows.map(purgeCheckin),
      ...(shown === undefined ? {} : { inverse: [createCheckin({ id: shown.id, goalId: shown.goalId, date: shown.date, value: shown.value })] }),
    };
  },

  // One UPDATE per live task not linked to the goal yet; null when none.
  "task.setGoal": (ctx, a) => {
    if (a.goalId !== "" && liveGoal(ctx.engine, a.goalId) === undefined) return null;
    const mutations = a.taskIds.flatMap((id) => {
      const t = ctx.engine.tasks.get(id);
      return t !== undefined && !t.deletedAt && t.goalId !== a.goalId ? [setTaskGoal(t, a.goalId)] : [];
    });
    return mutations.length === 0 ? null : data(...mutations);
  },

  // Setting a live goal on a list whose open tasks (its own and its inheriting sublists') have none asks whether to link
  // them, then runs `list.applyGoal` (one undo step); nothing to link, or clearing, applies at once (ADR 0076).
  "list.setGoal": (ctx, a) => {
    const l = ctx.engine.lists.get(a.id);
    if (l === undefined || l.goalId === a.goalId) return null;
    const g = liveGoal(ctx.engine, a.goalId);
    const old = liveGoal(ctx.engine, l.goalId);
    const n = listGoalAffects(ctx, a.id, old?.id, g).length;
    if (n === 0) return steps["list.applyGoal"](ctx, { ...a, link: false });
    const list = l.name;
    // Set: link the open tasks without a goal. Cleared: unlink its open steps. Changed: move them to the new goal.
    const question =
      old === undefined
        ? { title: tn(n, "Link {n} open task of “{list}” to “{goal}”?", "Link {n} open tasks of “{list}” to “{goal}”?", { list, goal: g!.title }), body: tr("New tasks in “{list}” become its steps either way.", { list }), choices: choices(tr("Link tasks"), tr("Only new tasks")) }
        : g === undefined
          ? { title: tn(n, "Unlink {n} open task of “{list}” from “{goal}”?", "Unlink {n} open tasks of “{list}” from “{goal}”?", { list, goal: old.title }), body: tr("Done tasks stay its steps."), choices: choices(tr("Unlink tasks"), tr("Keep links")) }
          : { title: tn(n, "Move {n} open task of “{list}” from “{from}” to “{to}”?", "Move {n} open tasks of “{list}” from “{from}” to “{to}”?", { list, from: old.title, to: g.title }), body: tr("Done tasks stay steps of “{goal}”.", { goal: old.title }), choices: choices(tr("Move tasks"), tr("Only new tasks")) };
    const done = (async (): Promise<EffectOutcome> => {
      const answer = await ctx.ui.ask(question);
      if (answer !== "link" && answer !== "new") return { ok: false, error: "cancelled" };
      return ctx.run("list.applyGoal", { ...a, link: answer === "link" }) === "ran" ? { ok: true } : { ok: false, error: "cancelled" };
    })();
    return { kind: "effect", done };
  },

  // The list's goal (ADR 0076), and with `link` the open tasks the change acts on (`listGoalAffects`), each set to the new
  // goal ("" unlinks) in the same step. They are read before the list changes.
  "list.applyGoal": (ctx, a) => {
    const l = ctx.engine.lists.get(a.id);
    if (l === undefined || l.deletedAt || l.goalId === a.goalId || (a.goalId !== "" && liveGoal(ctx.engine, a.goalId) === undefined)) return null;
    const acted = a.link ? listGoalAffects(ctx, a.id, liveGoal(ctx.engine, l.goalId)?.id, liveGoal(ctx.engine, a.goalId)) : [];
    return data(setListGoal(l, a.goalId), ...acted.map((t) => setTaskGoal(t, a.goalId)));
  },

  // The keys `stepDropKeys` writes over the goal's open steps in the page's order (the device's zone, as the page's):
  // the moved step's, and on a first reorder those of the never-ordered steps above it; one undo step.
  "task.orderStep": (ctx, a) => {
    const open = openSteps(ctx.engine.tasks.values(), a.goalId, deviceZone());
    const keys = stepDropKeys(open, a.id, a.after);
    if (keys === null) return null;
    return data(...[...keys].map(([id, key]) => setStepKey(ctx.engine.tasks.get(id)!, key)));
  },
};
