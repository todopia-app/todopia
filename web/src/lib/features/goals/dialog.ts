import { tn } from "../../core/i18n";
import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
import { roundValue } from "../../model/goal-edit";
import { HUES, type Hue } from "../../model/list";

// The create / edit dialog's rules (goals spec §4.1, §6.4) on values rounded to 2 decimals, as the goal step stores them.

export const MAX_MILESTONES = 10;

/** The milestones that still fall strictly between start and target once rounded, unique, sorted from start toward target. */
export function fitMilestones(ms: readonly number[], start: number, target: number): number[] {
  const s = roundValue(start);
  const t = roundValue(target);
  if (!Number.isFinite(s) || !Number.isFinite(t) || s === t) return [];
  const dir = Math.sign(t - s);
  const inside = [...new Set(ms.map(roundValue))].filter((m) => dir * (m - s) > 0 && dir * (t - m) > 0);
  return inside.sort((a, b) => dir * (a - b));
}

/** `ms` with `v` added in order; undefined when `v` is no number, is out of range, repeats one, or the list is full. */
export function addMilestone(ms: readonly number[], v: number | undefined, start: number, target: number): number[] | undefined {
  if (v === undefined || ms.length >= MAX_MILESTONES) return undefined;
  const next = fitMilestones([...ms, v], start, target);
  return next.length === ms.length + 1 ? next : undefined;
}

/** What the dialog says when a change of start or target leaves `n` milestones outside. */
export const droppedNote = (n: number): string => tn(n, "{n} milestone no longer fits and will be removed", "{n} milestones no longer fit and will be removed");

/** The hue after the newest goal's (a goal without a life area has no colour of its own to take); blue for the first. */
export function hueAfterNewest(goals: Iterable<Goal>): Hue {
  const at = (g: Goal) => (g.createdAt === undefined ? Infinity : Number(g.createdAt.seconds));
  let newest: Goal | undefined;
  for (const g of goals) if (newest === undefined || at(g) > at(newest) || (at(g) === at(newest) && g.id > newest.id)) newest = g;
  const i = newest === undefined ? -1 : (HUES as readonly string[]).indexOf(newest.color);
  return HUES[(i + 1) % HUES.length]!;
}

/** A typed unit: a leading `$` is the number's prefix ("$ per hour" → `$` and "per hour"), the rest the unit. */
export function splitUnit(text: string): { prefix: string; unit: string } {
  const m = /^\s*\$\s*/.exec(text);
  return m ? { prefix: "$", unit: text.slice(m[0].length) } : { prefix: "", unit: text };
}
