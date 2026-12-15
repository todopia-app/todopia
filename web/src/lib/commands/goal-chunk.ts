import { createLazyChunk } from "../core/lazy";

// The goal commands' step (`goal-step.ts` with `model/goal-edit`, goals spec §8) is a lazy chunk, imported only here (as
// the list set step): `goal.create` / `goal.edit` / `goal.delete` / `goal.reorder` / `goal.log` / `goal.editCheckin` /
// `goal.deleteCheckin` and `task.setGoal` run it once it has loaded and otherwise await it first, and `app` preloads it
// at idle, so a goal edit made after that is synchronous.

type Mod = typeof import("./goal-step");

const chunk = createLazyChunk(() => import("./goal-step"));

export type GoalStep = Mod;

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadGoalStep: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedGoalStep: () => Mod | undefined = chunk.loaded;
