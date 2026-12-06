import { createLazyChunk } from "../../core/lazy";

// The rubber band (multi-selection §6.2) is a lazy chunk, imported only here: it is needed only from
// a Shift press on empty calendar space. `app` preloads it at idle.

type Mod = typeof import("./band");

const chunk = createLazyChunk(() => import("./band"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadBand: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedBand: () => Mod | undefined = chunk.loaded;
