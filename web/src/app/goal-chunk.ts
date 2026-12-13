import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("../lib/features/goals"));

/**
 * The goal page's chunk (`features/goals`, goals spec §8), preloaded when the shell is idle (`Shell`) and loaded by
 * `GoalHost` at the first open otherwise.
 */
export const loadGoals: () => Promise<typeof import("../lib/features/goals")> = chunk.load;

/** The goals module once loaded, else `undefined`. */
export function loadedGoals(): typeof import("../lib/features/goals") | undefined {
  return chunk.loaded();
}
