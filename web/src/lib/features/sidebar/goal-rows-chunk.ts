import { createLazyChunk } from "../../core/lazy";

// The Goals section's rows (`GoalRows.svelte`: the rows, the "Reached" fold, the row menu, the reorder drag) are a lazy
// chunk (ADR 0070: room in the shell budget), imported only here. `GoalsSection` loads it once there is a goal to show
// and holds the rows' room meanwhile; `app` preloads it at idle, so the first goal finds it.

type Mod = typeof import("./GoalRows.svelte");

const chunk = createLazyChunk(() => import("./GoalRows.svelte"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadGoalRows: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedGoalRows: () => Mod | undefined = chunk.loaded;
