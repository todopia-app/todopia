import { snapMinute, type CreatePress, type Point } from "./calendar-gesture";

// Its own module, outside `calendar-gesture` (the shell's): only the calendar's lazy draft chunk imports it.

const END_OF_DAY = 1440;
const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), hi);

/**
 * Space held mid-create (owner 2026-11-30, as macOS's screenshot rectangle): the drawn task moves with the pointer, its
 * size kept. `base` is the press and `from` the pointer when Space went down; the pointer is at `to` now. Returns the
 * press and the pointer to propose from: both shifted by the pointer's way, in whole snap steps (so the snapped size
 * never flickers), a slot's held within its day (it stops at 00:00 / 24:00 rather than shrink). A slot moves days
 * by the pointer's day and minutes only while both points are in the grid; a header create moves days. When Space
 * goes up the shifted press stays: the drawing goes on from it.
 */
export function spaceMove(base: CreatePress, from: Point, to: Point, snap: boolean): { press: CreatePress; pointer: Point } {
  const days = to.day - from.day;
  if (base.kind === "headerCell") return { press: { kind: "headerCell", at: { area: "header", day: base.at.day + days } }, pointer: to };
  const a = clamp(base.at.minute, 0, END_OF_DAY);
  const e = clamp(from.area === "grid" ? from.minute : base.at.minute, 0, END_OF_DAY);
  const way = from.area === "grid" && to.area === "grid" ? snapMinute(to.minute - from.minute, snap, "round") : 0;
  const by = clamp(way, -Math.min(a, e), END_OF_DAY - Math.max(a, e));
  const day = base.at.day + days;
  return {
    press: { kind: "slot", at: { area: "grid", day, minute: a + by } },
    pointer: { area: "grid", day, minute: e + by },
  };
}
