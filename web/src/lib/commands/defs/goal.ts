import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
import { deviceZone, isoOfEpochDay, wallClock } from "../../core/time";
import {
  createCheckin,
  createGoal,
  goalsInOrder,
  liveGoal,
  purgeCheckin,
  trashGoal,
  updateCheckin,
  updateGoal,
} from "../../model/goal";
import { readRows } from "../../model/goal-math";
import { setPinnedGoal } from "../../model/settings";
import { endSortKey } from "../../model/task";
import type { Command, CommandContext } from "../types";
import { row } from "./settings";

// Goal commands (goals spec §6.8): data commands only describe mutations (the check-in rows are the
// goal's numbers, so every log goes through `goal.log`); the effects reach the goal page and its dialogs
// through `UiPorts`. `goal.delete` is a pure DELETE: the app's goal host closes the page when its goal
// is no longer live.

const done = { kind: "effect" } as const;

/** Today's `YYYY-MM-DD` on the device's clock, the way the calendar's today is (a check-in dates by it). */
const today = (ctx: CommandContext): string => isoOfEpochDay(wallClock(ctx.now().getTime(), deviceZone()).day);

/** The goal's live check-ins of one date, as the read rule ranks them: the row that is read first. */
const readRow = (ctx: CommandContext, goalId: string, date: string) =>
  readRows(ctx.engine.checkinsOf(goalId).filter((c) => c.date === date))[0];

/** The goal page's closing is the shell's: the views and Today leave it (`calendar.view`, `calendar.today`, `nav.calendar`). */
export function leaveGoal(ctx: CommandContext): void {
  if (ctx.ui.goal() !== undefined) ctx.ui.closeGoal();
}

/** A live check-in with its live goal: the day it belongs to. */
function dayOf(ctx: CommandContext, id: string) {
  const c = ctx.engine.checkins.get(id);
  if (c === undefined || c.deletedAt || liveGoal(ctx.engine, c.goalId) === undefined) return undefined;
  return { goalId: c.goalId, date: c.date };
}

export const newGoal: Command<"goal.new"> = {
  id: "goal.new",
  input: true,
  title: "New goal…",
  keywords: ["target", "progress", "track"],
  run: (ctx) => {
    ctx.ui.goalDialog({});
    return done;
  },
};

export const create: Command<"goal.create"> = {
  id: "goal.create",
  title: "Create goal",
  internal: true,
  when: (_ctx, a) => a.fields.title.trim() !== "" && (a.firstCheckin === undefined || Number.isFinite(a.firstCheckin.value)),
  run: (ctx, a) => {
    const g = createGoal({ ...a.fields, title: a.fields.title.trim(), sortKey: endSortKey(goalsInOrder(ctx.engine)) });
    const mutations = [g];
    if (a.firstCheckin !== undefined) mutations.push(createCheckin({ goalId: g.id, ...a.firstCheckin }));
    return { kind: "data", mutations };
  },
};

export const edit: Command<"goal.edit"> = {
  id: "goal.edit",
  title: "Edit goal",
  internal: true,
  when: (ctx, a) => liveGoal(ctx.engine, a.id) !== undefined && Object.keys(a.fields).length > 0,
  run: (ctx, a) => {
    const g = liveGoal(ctx.engine, a.id);
    return g === undefined ? null : { kind: "data", mutations: [updateGoal(g, a.fields)] };
  },
};

export const editDialog: Command<"goal.editDialog"> = {
  id: "goal.editDialog",
  input: true,
  title: "Edit goal…",
  when: (ctx, a) => liveGoal(ctx.engine, a.id) !== undefined,
  run: (ctx, a) => {
    ctx.ui.goalDialog({ id: a.id });
    return done;
  },
};

const openTitle = (ctx: CommandContext, a: { id: string }) => `Open goal: ${liveGoal(ctx.engine, a.id)?.title ?? ""}`.trimEnd();

export const open: Command<"goal.open"> = {
  id: "goal.open",
  title: openTitle,
  keywords: ["goal", "progress", "target"],
  variants: (ctx) => goalsInOrder(ctx.engine).map((g) => ({ id: g.id })),
  when: (ctx, a) => liveGoal(ctx.engine, a.id) !== undefined,
  run: (ctx, a) => {
    if (ctx.ui.route().name !== "home") ctx.ui.navigate({ name: "home" });
    if (ctx.ui.layout().narrow) ctx.ui.showPane("calendar");
    ctx.ui.openGoal(a.id);
    return done;
  },
};

export const close: Command<"goal.close"> = {
  id: "goal.close",
  title: "Close goal",
  when: (ctx) => ctx.ui.goal() !== undefined,
  run: (ctx) => {
    ctx.ui.closeGoal();
    return done;
  },
};

export const remove: Command<"goal.delete"> = {
  id: "goal.delete",
  title: "Delete goal",
  danger: true,
  when: (ctx, a) => liveGoal(ctx.engine, a.id) !== undefined,
  run: (ctx, a) => {
    const g = liveGoal(ctx.engine, a.id);
    return g === undefined ? null : { kind: "data", mutations: [trashGoal(g)] };
  },
};

export const reorder: Command<"goal.reorder"> = {
  id: "goal.reorder",
  title: "Reorder goal",
  internal: true,
  when: (ctx, a) => liveGoal(ctx.engine, a.id) !== undefined && a.sortKey !== "",
  run: (ctx, a) => {
    const g = liveGoal(ctx.engine, a.id);
    return g === undefined ? null : { kind: "data", mutations: [updateGoal(g, { sortKey: a.sortKey })] };
  },
};

/** The goal `l` and the palette act on: the one named, else the open page's. */
const logTarget = (ctx: CommandContext, a: { id?: string } | undefined): Goal | undefined => liveGoal(ctx.engine, a?.id ?? ctx.ui.goal());

export const startLog: Command<"goal.startLog"> = {
  id: "goal.startLog",
  input: true,
  title: "Log progress",
  keywords: ["goal", "check-in", "value"],
  // `l` is a goal-page key: with no page open the binding answers nothing and the key falls through.
  keys: [{ shortcut: "l", title: "Log progress", args: (ctx) => (ctx.ui.goal() === undefined ? undefined : {}) }],
  when: (ctx, a) => logTarget(ctx, a) !== undefined,
  run: (ctx, a) => {
    const g = logTarget(ctx, a);
    if (g === undefined) return null;
    ctx.ui.logProgress(g.id);
    return done;
  },
};

export const log: Command<"goal.log"> = {
  id: "goal.log",
  title: "Log progress",
  internal: true,
  when: (ctx, a) => Number.isFinite(a.value) && liveGoal(ctx.engine, a.goalId) !== undefined,
  run: (ctx, a) => {
    if (!Number.isFinite(a.value) || liveGoal(ctx.engine, a.goalId) === undefined) return null;
    // A goal that starts after this device's today (another zone made it) is logged on its start date.
    const g = liveGoal(ctx.engine, a.goalId)!;
    const t = today(ctx);
    const date = g.startDate > t ? g.startDate : t;
    const existing = readRow(ctx, a.goalId, date);
    const m = existing !== undefined ? updateCheckin(existing, a.value) : createCheckin({ goalId: a.goalId, date, value: a.value });
    return { kind: "data", mutations: [m] };
  },
};

export const editCheckin: Command<"goal.editCheckin"> = {
  id: "goal.editCheckin",
  title: "Edit check-in",
  internal: true,
  when: (ctx, a) => Number.isFinite(a.value) && dayOf(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    const day = Number.isFinite(a.value) ? dayOf(ctx, a.id) : undefined;
    // The row that is read for the day takes the value: `id` may be a hidden duplicate of it.
    const target = day === undefined ? undefined : readRow(ctx, day.goalId, day.date);
    return target === undefined ? null : { kind: "data", mutations: [updateCheckin(target, a.value)] };
  },
};

export const deleteCheckin: Command<"goal.deleteCheckin"> = {
  id: "goal.deleteCheckin",
  title: "Delete check-in",
  internal: true,
  danger: true,
  when: (ctx, a) => dayOf(ctx, a.id) !== undefined,
  run: (ctx, a) => {
    const day = dayOf(ctx, a.id);
    if (day === undefined) return null;
    // The whole day goes (a hidden duplicate would otherwise show through). Undo re-creates only the row that was
    // read: rows of one push share the server's `created_at`, so re-creating several would let the id order pick the
    // value. The hidden duplicates never showed and stay deleted.
    const rows = ctx.engine.checkinsOf(day.goalId).filter((c) => c.date === day.date);
    const shown = readRows(rows)[0];
    return {
      kind: "data",
      mutations: rows.map(purgeCheckin),
      ...(shown === undefined ? {} : { inverse: [createCheckin({ id: shown.id, goalId: shown.goalId, date: shown.date, value: shown.value })] }),
    };
  },
};

export const pin: Command<"goal.pin"> = {
  id: "goal.pin",
  title: (ctx, a) => (a.id === "" ? "Unpin goal" : `Pin goal: ${liveGoal(ctx.engine, a.id)?.title ?? ""}`.trimEnd()),
  keywords: ["top bar", "goal"],
  variants: (ctx) => [...goalsInOrder(ctx.engine).map((g) => ({ id: g.id })), { id: "" }],
  when: (ctx, a) => {
    const s = row(ctx);
    return s !== undefined && s.pinnedGoalId !== a.id && (a.id === "" || liveGoal(ctx.engine, a.id) !== undefined);
  },
  // A preference (ADR 0011): no undo step.
  run: (ctx, a) => {
    const s = row(ctx);
    if (s === undefined || (a.id !== "" && liveGoal(ctx.engine, a.id) === undefined) || s.pinnedGoalId === a.id) return null;
    return { kind: "data", mutations: [setPinnedGoal(s, a.id)], undo: false };
  },
};
