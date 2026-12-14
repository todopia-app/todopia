import { roundValue } from "../../model/goal-edit";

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
export const droppedNote = (n: number): string => `${n} milestone${n === 1 ? " no longer fits" : "s no longer fit"} and will be removed`;

/** `iso` (`YYYY-MM-DD`) moved by `months`, the day clamped to the target month's last (Jan 31 + 1 month = Feb 28). */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** A typed unit: a leading `$` is the number's prefix ("$ per hour" → `$` and "per hour"), the rest the unit. */
export function splitUnit(text: string): { prefix: string; unit: string } {
  const m = /^\s*\$\s*/.exec(text);
  return m ? { prefix: "$", unit: text.slice(m[0].length) } : { prefix: "", unit: text };
}
