import type { Habit } from "../../../../life/domain/types";
import { KINDS, LANES, type Lane } from "./buildings";

export interface Site {
  habit: Habit;
  x: number;
  y: number;
  scale: number;
  lane: Lane;
  /** From its foot down to the water in front. */
  toWater: number;
  delay: number;
}
export const MOST_BUILDINGS = 40;
export const WATERLINE = 452;
const [FIRST, LAST] = [82, 1352];
/** Where the rows of each lane stand, from the one used first. */
const ROWS: Readonly<Record<Lane, readonly number[]>> = { water: [479, 494], edge: [WATERLINE, WATERLINE - 3], snow: [428, 410, 438] };

/** Nobody builds in a straight row: how far each stands off its even place, in hundredths of the gap. */
const SHIFTS = [0, 6, -14, 10, -4, 15, -12, -2, 12, -15, 4];

/** Every habit has its place along the shore, in its order; what it is says how near to the water. */
export function buildVillage(habits: readonly Habit[]): Site[] {
  const shown = habits.slice(0, MOST_BUILDINGS);
  const gap = Math.min(168, (LAST - FIRST) / Math.max(1, shown.length - 1));
  // A small village lies together in the middle.
  const first = (FIRST + LAST) / 2 - (gap * (shown.length - 1)) / 2;
  const size = shown.length <= 9 ? 1.36 : shown.length <= 14 ? 1.24 : shown.length <= 24 ? 0.94 : 0.7;
  const used: Record<Lane, number> = { water: 0, edge: 0, snow: 0 };
  return shown
    .map((habit, i): Site => {
      const lane = LANES[KINDS[habit.flower]];
      const row = used[lane]++ % ROWS[lane].length;
      const y = ROWS[lane][row]!;
      const near = lane === "snow" ? [0.94, 0.84, 1][row]! : 1;
      return { habit, lane, y, x: Math.round(first + i * gap + (SHIFTS[i % SHIFTS.length]! * gap) / 100), scale: Math.round(size * near * 100) / 100, toWater: Math.max(0, WATERLINE - y), delay: 0.15 + i * 0.04 };
    })
    .toSorted((a, b) => a.y - b.y);
}
