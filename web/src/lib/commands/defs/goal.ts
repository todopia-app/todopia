import { t, tk } from "../../core/i18n";
import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
import { checkinDay, goalsInOrder, isBySteps, liveGoal, pinnedGoals } from "../../model/goal";
import { PINNED_GOALS_MAX, setPinnedGoals } from "../../model/settings";
import { loadedGoalStep, loadGoalStep } from "../goal-chunk";
import type { GoalStepId } from "../goal-step";
import type { Args, Command, CommandArgs, CommandContext, CommandResult, EffectOutcome, RunOutcome } from "../types";
import { row } from "./settings";

// Goal commands (goals spec §6.8): data commands only describe mutations (the check-in rows are the
// goal's numbers, so every log goes through `goal.log`); the effects reach the goal page and its dialogs
// through `UiPorts`. `goal.delete` is a pure DELETE: the app's goal host closes the page when its goal
// is no longer live. The data commands' steps are the lazy `goal-step` chunk's (`goal-step.ts` with
// `model/goal-edit`, preloaded at idle, goals spec §8): the shell keeps their titles, `when` and the lookups
// `when` makes.

const done = { kind: "effect" } as const;

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

/**
 * The run of a data command whose step is the lazy `goal-step` chunk's (`goal-step.ts` `steps`): once it has loaded, the
 * step; before, an effect that loads it and runs the command again (ADR 0005: after a real await, `when` re-checked), so
 * it stays one command and one undo step. A failed load writes nothing and resolves cancelled, and so does a run that
 * throws after it, reported to the console (callers drop the promise: a rejection would be unhandled).
 */
export function viaGoalStep<K extends GoalStepId>(id: K): (ctx: CommandContext, a: CommandArgs[K]) => CommandResult | null {
  return (ctx, a) => {
    const m = loadedGoalStep();
    if (m !== undefined) return m.steps[id](ctx, a);
    const outcome = (o: RunOutcome): EffectOutcome | Promise<EffectOutcome> => (o === "ran" ? { ok: true } : o === "unavailable" || o === "paywall" ? cancelled : o);
    const again = () => ctx.run(id as GoalStepId, ...([a] as Args<GoalStepId>));
    const ran = loadGoalStep()
      .then(() => outcome(again()), () => cancelled)
      .catch((e: unknown) => {
        // Only the rerun can reject here (a failed load is handled above): a genuine error is reported, not swallowed.
        console.error(e);
        return cancelled;
      });
    return { kind: "effect", done: ran };
  };
}

/** The goal page's closing is the shell's: the views and Today leave it (`calendar.view`, `calendar.today`, `nav.calendar`). */
export function leaveGoal(ctx: CommandContext): void {
  // A goal's own page is a route (ADR 0100): leaving it is going elsewhere, which its caller does.
  if (ctx.ui.goal() !== undefined && ctx.ui.route().name !== "page") ctx.ui.closeGoal();
}

export const newGoal: Command<"goal.new"> = {
  id: "goal.new",
  input: true,
  title: t("New goal…"),
  keywords: tk("target, progress, track"),
  run: (ctx, a) => {
    ctx.ui.goalDialog({ ...(a?.area && { area: a.area }) });
    return done;
  },
};

export const create: Command<"goal.create"> = {
  id: "goal.create",
  title: t("Create goal"),
  internal: true,
  // A client-made id must be new (as `task.create`'s): a trashed goal keeps its row.
  when: (ctx, a) =>
    a.fields.title.trim() !== "" && (a.id === undefined || ctx.engine.goalRow(a.id) === undefined) && (a.firstCheckin === undefined || Number.isFinite(a.firstCheckin.value)),
  run: viaGoalStep("goal.create"),
};

export const edit: Command<"goal.edit"> = {
  id: "goal.edit",
  title: t("Edit goal"),
  internal: true,
  when: (ctx, a) => liveGoal(ctx.engine, a.id) !== undefined && Object.keys(a.fields).length > 0,
  run: viaGoalStep("goal.edit"),
};

/**
 * The goal a page command acts on: the one named (a row's menu), else the open page's (`l`, ⌘K, which calls a command
 * without variants with no arguments).
 */
const targetGoal = (ctx: CommandContext, a: { id?: string } | undefined): Goal | undefined => liveGoal(ctx.engine, a?.id ?? ctx.ui.goal());

/** A number is logged on it; a goal by steps moves with its tasks (the server refuses a check-in there, ADR 0100). */
const isNumber = (g: Goal | undefined): boolean => g !== undefined && !isBySteps(g);

/** A row's menu names its goal already; ⌘K names the open page's: "Edit goal: Weight…". */
const pageTitle = (plain: string, named: (title: string) => string) => (ctx: CommandContext, a: { id?: string } | undefined) =>
  a?.id !== undefined ? plain : named(targetGoal(ctx, a)?.title ?? "");

export const editDialog: Command<"goal.editDialog"> = {
  id: "goal.editDialog",
  input: true,
  title: pageTitle(t("Edit goal…"), (title) => t("Edit goal: {title}…", { title })),
  when: (ctx, a) => targetGoal(ctx, a) !== undefined,
  run: (ctx, a) => {
    const g = targetGoal(ctx, a);
    if (g === undefined) return null;
    ctx.ui.goalDialog({ id: g.id });
    return done;
  },
};

const openTitle = (ctx: CommandContext, a: { id: string }) => t("Open goal: {title}", { title: liveGoal(ctx.engine, a.id)?.title ?? "" }).trimEnd();

export const open: Command<"goal.open"> = {
  id: "goal.open",
  title: openTitle,
  keywords: tk("goal, progress, target"),
  variants: (ctx) => goalsInOrder(ctx.engine).map((g) => ({ id: g.id })),
  when: (ctx, a) => liveGoal(ctx.engine, a.id) !== undefined,
  run: (ctx, a) => {
    // Beside the pages a goal has a page of its own; from the calendar it opens beside the sidebar (ADR 0100).
    if (ctx.ui.route().name === "page") {
      ctx.ui.navigate({ name: "page", page: "goals", goal: a.id });
      return done;
    }
    if (ctx.ui.route().name !== "home") ctx.ui.navigate({ name: "home" });
    if (ctx.ui.layout().narrow) ctx.ui.showPane("calendar");
    ctx.ui.openGoal(a.id);
    return done;
  },
};

export const close: Command<"goal.close"> = {
  id: "goal.close",
  title: t("Close goal"),
  when: (ctx) => ctx.ui.goal() !== undefined,
  run: (ctx) => {
    ctx.ui.closeGoal();
    return done;
  },
};

export const remove: Command<"goal.delete"> = {
  id: "goal.delete",
  title: pageTitle(t("Delete goal"), (title) => t("Delete goal: {title}", { title })),
  danger: true,
  when: (ctx, a) => targetGoal(ctx, a) !== undefined,
  run: viaGoalStep("goal.delete"),
};

export const reorder: Command<"goal.reorder"> = {
  id: "goal.reorder",
  title: t("Reorder goal"),
  internal: true,
  when: (ctx, a) => liveGoal(ctx.engine, a.id) !== undefined && a.sortKey !== "",
  run: viaGoalStep("goal.reorder"),
};

export const startLog: Command<"goal.startLog"> = {
  id: "goal.startLog",
  input: true,
  title: t("Log progress"),
  keywords: tk("goal, check-in, value"),
  // `l` is a goal-page key: with no page open the binding answers nothing and the key falls through.
  keys: [{ shortcut: "l", title: t("Log progress"), args: (ctx) => (isNumber(targetGoal(ctx, undefined)) ? {} : undefined) }],
  when: (ctx, a) => isNumber(targetGoal(ctx, a)),
  run: (ctx, a) => {
    const g = targetGoal(ctx, a);
    if (g === undefined) return null;
    ctx.ui.logProgress(g.id);
    return done;
  },
};

export const log: Command<"goal.log"> = {
  id: "goal.log",
  title: t("Log progress"),
  internal: true,
  when: (ctx, a) => Number.isFinite(a.value) && isNumber(liveGoal(ctx.engine, a.goalId)),
  run: viaGoalStep("goal.log"),
};

export const press: Command<"goal.press"> = {
  id: "goal.press",
  title: t("Log progress"),
  internal: true,
  when: (ctx, a) => isNumber(liveGoal(ctx.engine, a.goalId)),
  run: viaGoalStep("goal.press"),
};

export const editCheckin: Command<"goal.editCheckin"> = {
  id: "goal.editCheckin",
  title: t("Edit check-in"),
  internal: true,
  when: (ctx, a) => Number.isFinite(a.value) && checkinDay(ctx.engine, a.id) !== undefined,
  run: viaGoalStep("goal.editCheckin"),
};

export const deleteCheckin: Command<"goal.deleteCheckin"> = {
  id: "goal.deleteCheckin",
  title: t("Delete check-in"),
  internal: true,
  danger: true,
  when: (ctx, a) => checkinDay(ctx.engine, a.id) !== undefined,
  run: viaGoalStep("goal.deleteCheckin"),
};

const pinnedIds = (ctx: CommandContext) => pinnedGoals(ctx.engine, row(ctx)).map((g) => g.id);

/** The pinned goals with `id` at its new place; undefined when nothing would change or the goal is not live. */
function repinned(ctx: CommandContext, { id, at }: CommandArgs["goal.pin"]): string[] | undefined {
  const now = pinnedIds(ctx);
  if (row(ctx) === undefined || liveGoal(ctx.engine, id) === undefined || (at === undefined && now.includes(id))) return undefined;
  const next = now.filter((g) => g !== id);
  next.splice(at ?? next.length, 0, id);
  return next.join() === now.join() ? undefined : next;
}

export const pin: Command<"goal.pin"> = {
  id: "goal.pin",
  searchOnly: true,
  title: (ctx, a) => t("Pin goal: {title}", { title: liveGoal(ctx.engine, a.id)?.title ?? "" }),
  keywords: tk("top bar, goal"),
  variants: (ctx) => goalsInOrder(ctx.engine).map((g) => ({ id: g.id })),
  when: (ctx, a) => repinned(ctx, a) !== undefined,
  // A preference (ADR 0011): no undo step. A full bar says so rather than dropping a goal the person put there.
  run: (ctx, a) => {
    const next = repinned(ctx, a)!; // `when` holds: the runner asked
    if (next.length > PINNED_GOALS_MAX) {
      ctx.ui.notify({ message: t("The top bar holds {n} goals. Unpin one first.", { n: PINNED_GOALS_MAX }) });
      return done;
    }
    return { kind: "data", mutations: [setPinnedGoals(row(ctx)!, next)], undo: false };
  },
};

export const unpin: Command<"goal.unpin"> = {
  id: "goal.unpin",
  searchOnly: true,
  title: (ctx, a) => t("Unpin goal: {title}", { title: liveGoal(ctx.engine, a.id)?.title ?? "" }),
  keywords: tk("top bar, goal"),
  variants: (ctx) => pinnedIds(ctx).map((id) => ({ id })),
  when: (ctx, a) => pinnedIds(ctx).includes(a.id),
  run: (ctx, a) => ({ kind: "data", mutations: [setPinnedGoals(row(ctx)!, pinnedIds(ctx).filter((g) => g !== a.id))], undo: false }),
};
