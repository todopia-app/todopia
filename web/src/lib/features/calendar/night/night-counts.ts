import { hiddenWhole, isIdentity, type TimeAxis } from "../../../model/time-axis";

// The night strip's counts ("Hide the night", spec 2026-11-30 §2): per day and per collapsed piece, the items of the
// day's grid wholly inside the piece (`hiddenWhole`, by their real minutes: a zero-length or short item too). Whatever
// the grid lists is counted alike: tasks open, done or won't do, virtual occurrences, external events (notes are never
// on the calendar; an item over midnight is a header bar, never in the grid). Pure; the strip's chips and the gutter
// label's name read it.

/** What a count needs of a grid item (`model/calendar` `GridItem`). */
export interface Timed {
  readonly startMin: number;
  readonly endMin: number;
}

/** The day's hidden items per collapsed piece (the axis's order), or null when none is hidden (or nothing is collapsed). */
export function dayHidden(items: readonly Timed[], axis: TimeAxis): number[] | null {
  if (isIdentity(axis)) return null;
  let counts: number[] | null = null;
  for (const it of items) {
    const piece = hiddenWhole(axis, it.startMin, it.endMin);
    if (piece === null) continue;
    counts ??= axis.pieces.map(() => 0);
    counts[piece]! += 1;
  }
  return counts;
}

/** Each day that has hidden items, with its counts per piece (`dayHidden`); days without any are left out. */
export function hiddenCounts(days: Iterable<readonly [number, readonly Timed[]]>, axis: TimeAxis): Map<number, number[]> {
  const out = new Map<number, number[]>();
  if (isIdentity(axis)) return out;
  for (const [day, items] of days) {
    const counts = dayHidden(items, axis);
    if (counts) out.set(day, counts);
  }
  return out;
}

/** Every hidden item of the counted days. */
export function totalHidden(counts: ReadonlyMap<number, readonly number[]>): number {
  let n = 0;
  for (const c of counts.values()) for (const k of c) n += k;
  return n;
}
