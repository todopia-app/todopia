import { loadGoalStep } from "../lib/commands";
import { createLazyChunk } from "./editor-chunk";

// The page's chunk loads the goal commands' step with it (goals spec §8), as the trash panel's loads the rare steps: the
// page acts on what a command ran at once (a log's travel and celebration follow `goal.log` returning "ran"), so its
// commands are synchronous from its first frame. Both are preloaded at idle anyway.
const chunk = createLazyChunk(() => Promise.all([import("../lib/features/goals"), loadGoalStep()]).then(([m]) => m));

/**
 * The goal page's chunk (`features/goals`, goals spec §8), preloaded when the shell is idle (`Shell`) and loaded by
 * `GoalHost` at the first open otherwise.
 */
export const loadGoals: () => Promise<typeof import("../lib/features/goals")> = chunk.load;

/** The goals module once loaded (with the goal commands' step), else `undefined`. */
export function loadedGoals(): typeof import("../lib/features/goals") | undefined {
  return chunk.loaded();
}
