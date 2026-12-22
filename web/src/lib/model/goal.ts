import { TaskStatus, type Goal, type GoalCheckin, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { compareOrder } from "../core/order";
import type { SyncEngine } from "../sync";
import type { Hue } from "./list";
import { pinnedGoalIds } from "./settings";

// A goal's fields and the reads the shell's commands make (goals spec §4, ADR 0069). The builders and the read rule
// are `goal-edit.ts`'s: the lazy goal step's and the goal page's, never the shell's. The shell's own reads of the sidebar
// section and the top bar pill (the current value, the progress, the compact form) live here too. The engine's `goals` holds live
// goals only.

/** A goal's editable fields (spec §4.1); the bounds are the server's (`planner/goal`) and the dialog's. */
export interface GoalFields {
  title: string;
  color: Hue;
  unit: string;
  prefix: string;
  startValue: number;
  startDate: string;
  targetValue: number;
  deadline: string;
  milestones: number[];
}

/** The live goals in their sidebar order: by sort key, then id. */
export function goalsInOrder(engine: Pick<SyncEngine, "goals">): Goal[] {
  return [...engine.goals.values()].sort(compareOrder);
}

/** The live goal of an id; undefined for "", a trashed or a missing goal (a dangling link reads as none). */
export function liveGoal(engine: Pick<SyncEngine, "goals">, id: string | undefined): Goal | undefined {
  return id ? engine.goals.get(id) : undefined;
}

/** The live goals pinned to the top bar, in their order there (ADR 0090). */
export function pinnedGoals(engine: Pick<SyncEngine, "goals">, s: Parameters<typeof pinnedGoalIds>[0]): Goal[] {
  return pinnedGoalIds(s).flatMap((id) => liveGoal(engine, id) ?? []);
}

/**
 * The default goal of the tasks put in a list (ADR 0076): the list's own live goal, else the nearest ancestor list's;
 * "" for none. A trashed or missing list reads as none; the walk stops after the tree's 10 levels.
 */
export function listGoal(e: Pick<SyncEngine, "lists" | "goals">, listId: string): string {
  let id = listId;
  for (let depth = 0; depth < 10 && id !== ""; depth++) {
    const l = e.lists.get(id);
    if (l === undefined || l.deletedAt) return "";
    if (liveGoal(e, l.goalId) !== undefined) return l.goalId;
    id = l.parentId;
  }
  return "";
}

/**
 * The goal a task moved into `listId` is linked to in the same mutation (ADR 0076): its new list's goal when it changes
 * list and has no live goal of its own; undefined when nothing is written (a task keeps a goal it has, a note takes none).
 */
export function stampedGoal(e: Pick<SyncEngine, "lists" | "goals">, t: Task, listId: string): string | undefined {
  // A note is never a step (no checkbox): it takes no goal.
  if (t.listId === listId || t.status === TaskStatus.NOTE || liveGoal(e, t.goalId) !== undefined) return undefined;
  return listGoal(e, listId) || undefined;
}

/** A live check-in of a live goal: its goal and date (a check-in's day); undefined otherwise. */
export function checkinDay(engine: Pick<SyncEngine, "goals" | "checkins">, id: string): { goalId: string; date: string } | undefined {
  const c = engine.checkins.get(id);
  return c === undefined || c.deletedAt || liveGoal(engine, c.goalId) === undefined ? undefined : { goalId: c.goalId, date: c.date };
}

const createdMillis = (c: GoalCheckin): number | undefined => (c.createdAt === undefined ? undefined : Number(c.createdAt.seconds) * 1000 + c.createdAt.nanos / 1e6);

/** Whether `a` outranks `b` for the same date (spec §4.2 read rule, R8a): a row not yet confirmed by the server (no
 * `createdAt`, a pending local one) is the latest; among confirmed rows the later `createdAt`; a tie by id. */
export function outranks(a: GoalCheckin, b: GoalCheckin): boolean {
  const ta = createdMillis(a);
  const tb = createdMillis(b);
  if (ta !== tb) return ta === undefined || (tb !== undefined && ta > tb);
  return a.id > b.id;
}

/** The goal's current value: its check-in of the latest date as read (spec §4.2); undefined with no check-in. */
export function latestValue(engine: Pick<SyncEngine, "checkinsOf">, goalId: string): number | undefined {
  let best: GoalCheckin | undefined;
  for (const c of engine.checkinsOf(goalId)) if (best === undefined || c.date > best.date || (c.date === best.date && outranks(c, best))) best = c;
  return best?.value;
}

/** A goal's progress for the shell's ring and pill: its current value (the start with no check-in) and how far it is from
 * start to target, 0 to 1 (a goal that goes down too). */
export function goalProgress(engine: Pick<SyncEngine, "checkinsOf">, g: Goal): { current: number; progress: number } {
  const current = latestValue(engine, g.id) ?? g.startValue;
  return { current, progress: progress(g, current) };
}

/** How far from the start to the target `value` is, clamped to 0..1, in either direction (0 for a goal with no span).
 * The corpus binds it through `goal-math`, which re-exports it. */
export function progress(g: Goal, value: number): number {
  const span = g.targetValue - g.startValue;
  if (span === 0) return 0;
  return Math.min(1, Math.max(0, (value - g.startValue) / span));
}

const SUFFIXES = ["", "k", "M", "B"];


const MINUS = "−";

// One formatter per locale, digits and grouping: a card's mark formats on every store change of its goal.
const formatters = new Map<string, Intl.NumberFormat>();
function formatter(locale: string, digits: number, grouping: boolean): Intl.NumberFormat {
  const key = `${locale}|${digits}|${grouping}`;
  let f = formatters.get(key);
  if (f === undefined) formatters.set(key, (f = new Intl.NumberFormat(locale, { maximumFractionDigits: digits, useGrouping: grouping })));
  return f;
}

/** `prefix` and a sign on a formatted body (the page's full form shares it). */
export function withSign(negative: boolean, prefix: string, body: string): string {
  return `${negative ? MINUS : ""}${prefix}${body}`;
}

/** A short form for the road, the sidebar and the pill: "23.4k", "$1.2k", "50k", "1.2M", "−3". */
export function formatCompact(v: number, prefix: string, locale: string): string {
  const abs = Math.abs(v);
  let tier = 0;
  // Round at the tier's own precision first, so 999 950 reads "1M" and not "1,000k".
  const digits = (t: number) => (t === 0 ? 2 : 1);
  const rounded = (t: number) => Math.round((abs / 1000 ** t) * 10 ** digits(t)) / 10 ** digits(t);
  while (tier < SUFFIXES.length - 1 && rounded(tier) >= 1000) tier++;
  const n = abs / 1000 ** tier;
  const fmt = formatter(locale, digits(tier), tier === SUFFIXES.length - 1);
  const body = fmt.format(n);
  return withSign(v < 0 && rounded(tier) !== 0, prefix, `${body}${SUFFIXES[tier]!}`);
}

