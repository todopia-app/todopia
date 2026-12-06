import { createLazyChunk } from "../core/lazy";

// The copy step of duplicate tasks (`duplicate-step.ts` with `model/duplicate`) is a lazy chunk, imported
// only here (O1 = B, pre-flight F1): `task.duplicate` awaits it before its internal `task.copy` runs, and
// `app` preloads it at idle, so a copy made after that waits one microtask.

type Mod = typeof import("./duplicate-step");

const chunk = createLazyChunk(() => import("./duplicate-step"));

/** Loads the module once; a failed import is not kept, so the next call retries (F4). */
export const loadDuplicate: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedDuplicate: () => Mod | undefined = chunk.loaded;
