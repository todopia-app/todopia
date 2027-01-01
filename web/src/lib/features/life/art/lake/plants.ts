import { isDone } from '../../../../life/domain/habits';
import type { Habit } from '../../../../life/domain/types';

export interface Plant {
  habit: Habit;
  x: number;
  y: number;
  scale: number;
  isBack: boolean;
  isOpen: boolean;
  /** 0 to 1, for `Flower`. */
  growth: number;
  delay: number;
}
export interface Spot {
  id: string;
  x: number;
  y: number;
}

/** More would be too small to see, and slow to draw. */
export const MOST_PLANTS = 40;
const FIRST_X = 74;
const SHORE = 1290;
/** Up to this many stand at full size. */
const ROOMY = 13;
const FLOWER_HEIGHT = 92;

/** Where every habit stands in the valley: in turn on the far bank and in the grass in front. */
export function plantHabits(habits: Habit[]): Plant[] {
  const shown = habits.slice(0, MOST_PLANTS);
  const gap = SHORE / Math.max(1, shown.length - 1);
  const crowding = Math.min(1, ROOMY / shown.length);
  return shown.map((habit, i) => {
    const isBack = i % 2 === 0;
    const isOpen = isDone(habit);
    // The odd numbers only keep neighbours from being equally tall.
    const height = isOpen ? 0.94 + ((i * 37) % 16) / 100 : 0.32 + ((i * 53) % 18) / 100 + 0.2 * Math.min(1, habit.val / habit.goal);
    return {
      habit,
      x: FIRST_X + i * gap,
      y: isBack ? 446 + (i % 4) * 3 : 494,
      scale: (isBack ? 1.06 : 1.28) * crowding,
      isBack,
      isOpen,
      growth: height,
      delay: 0.35 + i * 0.07
    };
  });
}

/** The middles of the open flowers: where a butterfly can sit. */
export const landingSpots = (plants: Plant[]): Spot[] =>
  plants.filter(({ isOpen }) => isOpen).map(({ habit, x, y, scale, growth }) => ({ id: habit.id, x, y: y - growth * FLOWER_HEIGHT * scale - 9 }));
