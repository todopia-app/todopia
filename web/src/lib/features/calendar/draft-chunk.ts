import { createLazyChunk } from "../../core/lazy";

// The draft is a lazy chunk (M5c R1), imported only here: it exists only after an empty-slot click
// or a hold. `app` preloads it at idle; the calendar shows it once it is there.

type Mod = typeof import("./Draft.svelte");

const chunk = createLazyChunk(() => import("./Draft.svelte"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadDraft: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedDraft: () => Mod | undefined = chunk.loaded;
