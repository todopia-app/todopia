import { t as tr } from "../core/i18n";
import { epochDayOfIso } from "../core/time";
import type { Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { project, type Projection } from "../model/projection";
import { currentOccurrence, endBefore, skipOccurrence } from "../model/repeat";
import type { Mutation } from "../sync";
import type { CommandArgs, CommandContext, Subject } from "./types";

// `task.deleteRepeat`'s step (A18; spec §5.1, D14), part of the lazy `rare-steps` chunk
// (`assets/rare-steps-[hash].js`, `rare-steps.ts`; shell cuts 2026-11-23): the shell keeps the command's title, `when`, the delete question and the
// helpers it shares with the other occurrence commands (passed in as `DeleteDeps`), and loads this module through
// `rare-steps-chunk.ts` (preloaded at idle) before the question's answer builds the step. It imports nothing of
// `defs/` (which loads it: a cycle), only `core`, `model` and `./types` (types). Not in the `questions`
// chunk: that one holds the texts of questions asked before a `ctx.run`; this is the data half.

type DeleteScope = CommandArgs["task.deleteRepeat"]["scope"];

/** An item as `defs/task.ts`'s `OccurrenceItem`: the live task and, for a series, the occurrence it acts at. */
export type DeleteItem = { t: Task; occurrence?: string };

/** The selection's move, as `defs/task.ts`'s `Follow` (A21). */
export type DeleteFollow = { from: Subject; to: Subject };

/** What the step reads of `defs/task.ts`'s helpers, the ones the other occurrence commands share. */
export interface DeleteDeps {
  /** The topmost items per task (D4, a series' occurrences latest first); `covers`: whether an item's action takes its subtree along. */
  groups(covers: (i: DeleteItem) => boolean): DeleteItem[][];
  /** A21 per item: each selected item naming the occurrence `date` of `t` moves to `to`. */
  follows(t: Task, date: string, to: Subject): DeleteFollow[];
  /** A series' "today" for its steps (A9). */
  seriesDay(t: Task): number;
  /** "Mon 23 Nov": the occurrence of series `t` on epoch day `day`. */
  chip(t: Task, day: number): string;
  /** Where a selection on a removed occurrence goes (C9): the series' current card, WITH its occurrence in due mode. */
  seriesItem(t: Task, current: string | undefined): Subject;
  /** `t` to the trash with its subtree, read from `p` (the demo trashes the subtasks itself, ADR 0042). */
  trash(p: Projection, t: Task): Mutation[];
}

/**
 * A18 per series, on a projection: the step of a delete scope at its items' occurrences. Only this:
 * each occurrence skipped (an exdate, or the advance of the current one), the trash at the last one;
 * All future: the rule ends the day before the earliest item's occurrence, or the trash when that is
 * the current one; All unfinished: the trash. `message` is the single form's notice; `follow`
 * whether the series stays (a selection on a removed occurrence then moves to its current card, A21).
 */
function deleteSeries(ctx: CommandContext, p: Projection, group: readonly DeleteItem[], scope: DeleteScope, d: DeleteDeps): { message: string; follow: boolean } | undefined {
  const base = group[0]!.t;
  const trash = () => (p.add(d.trash(p, base)), { message: tr("Task deleted"), follow: false });
  if (scope === "unfinished") return trash();
  if (scope === "future") {
    // Latest first, so the earliest is the last.
    const earliest = group.at(-1)!.occurrence!;
    if (earliest === currentOccurrence(base)) return trash();
    const m = endBefore(base, earliest);
    if (m === null) return undefined;
    p.add([m]);
    return { message: tr("Repeat ends before {date}", { date: d.chip(base, epochDayOfIso(earliest)!) }), follow: true };
  }
  for (const i of group) {
    const t = p.tasks.get(base.id)!;
    const r = skipOccurrence(p, t, { date: i.occurrence, today: d.seriesDay(t) });
    if (r === null) return trash();
    p.add(r.mutations);
  }
  return { message: tr("Occurrence deleted"), follow: true };
}

/**
 * The step over the command's occurrence items (`d.groups`, the topmost ones only, D4): every repeating item by
 * its scope (`deleteSeries`), every other item to the trash (a set only: the single form names a series).
 * Undefined when nothing would change. `message` is the single form's notice; a set's is the shell's count.
 */
export function deleteRepeatStep(ctx: CommandContext, scope: DeleteScope, d: DeleteDeps): { mutations: readonly Mutation[]; moves: DeleteFollow[]; message: string } | undefined {
  const p = project(ctx.engine);
  const moves: DeleteFollow[] = [];
  let message = tr("Task deleted");
  // Only "All unfinished" trashes a series with its subtree; the other scopes leave its subtasks, so a
  // selected one is trashed on its own (I1).
  const covers = (i: DeleteItem) => i.occurrence === undefined || scope === "unfinished";
  for (const group of d.groups(covers)) {
    const base = group[0]!.t;
    if (group[0]!.occurrence === undefined) {
      p.add(d.trash(p, base));
      continue;
    }
    const s = deleteSeries(ctx, p, group, scope, d);
    if (s === undefined) continue;
    message = s.message;
    if (!s.follow) continue;
    const after = p.tasks.get(base.id)!;
    const to = d.seriesItem(after, currentOccurrence(after));
    for (const i of group) moves.push(...d.follows(base, i.occurrence!, to));
  }
  if (p.mutations.length === 0) return undefined;
  return { mutations: p.mutations, moves, message };
}
