import { createLazyChunk } from "../../core/lazy";

// The sidebar's inline drafts (`drafts.ts`: `TaskDraft`, M4b §8.3, and `ListDraft`, M2b) are one lazy chunk
// (Motto 2026-11-20: room in the shell budget), imported only here. The sidebar loads it at mount, so the
// first `c`, "+ Add task" or "New list" finds it; one that comes first opens the draft once it has landed.

type Mod = typeof import("./drafts");

const chunk = createLazyChunk(() => import("./drafts"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadDrafts: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedDrafts: () => Mod | undefined = chunk.loaded;
