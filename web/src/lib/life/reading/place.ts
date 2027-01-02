import type { Spot } from "./types";

// Where a place is in the whole book, as a share of it and as a page of the shelf.

export interface Measure {
  /** The share of the book before each section, and 1 at the end. */
  readonly starts: readonly number[];
}

export function measureOf(weights: readonly number[]): Measure {
  const whole = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  const starts = [0];
  let at = 0;
  for (const weight of weights) starts.push((at += weight) / whole);
  return { starts };
}

/** `inside`: how far into the section, 0 to 1. */
export function shareOf({ starts }: Measure, s: number, inside: number): number {
  const [from = 1, to = 1] = [starts[s], starts[s + 1]];
  return from + (to - from) * Math.min(1, Math.max(0, inside));
}

/** The section with a share of the book in it, and how far into it that is. */
export function sectionAt({ starts }: Measure, share: number): { s: number; share: number } {
  const last = starts.length - 2;
  let s = 0;
  while (s < last && starts[s + 1]! <= share) s++;
  const [from, to] = [starts[s]!, starts[s + 1]!];
  return { s, share: to > from ? Math.min(1, Math.max(0, (share - from) / (to - from))) : 0 };
}

/** The shelf's page of a share. The last one is for a finished book, which nobody becomes by looking at its end. */
export const pageOfShare = (share: number, pages: number): number => Math.min(Math.max(0, pages - 1), Math.floor(share * pages + 1e-6));

/** What a book on the shelf opens at: its place, unless its page was turned elsewhere since. */
export function opensAt(book: { page: number; pages: number; shelf: string; spot?: Spot & { p: number } }): Spot | { share: number } {
  const { spot, page, pages, shelf } = book;
  if (spot && (shelf === "done" || spot.p === page)) return { s: spot.s, o: spot.o };
  return { share: shelf === "done" ? 0 : page / pages };
}
