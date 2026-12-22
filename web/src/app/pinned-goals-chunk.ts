import { createLazyChunk } from "../lib/core/lazy";

// The top bar's goals (`PinnedGoals.svelte`, ADR 0090), a lazy chunk (the shell is at its budget): the first frame waits
// for it with the goal rows' (`first-data.ts`), and `Shell` asks for it once there is a goal.

type Mod = typeof import("./PinnedGoals.svelte");

const chunk = createLazyChunk(() => import("./PinnedGoals.svelte"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadPinnedGoals: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedPinnedGoals: () => Mod | undefined = chunk.loaded;
