import { createLazyChunk } from "../core/lazy";

// Convert's step (`convert-step.ts` with `model/note`) is a lazy chunk, imported only here (notes, as duplicate
// tasks' O1 = B): `task.toNote` / `task.toTask` run it once it has loaded and otherwise await it first, and
// `app` preloads it at idle, so a conversion made after that is synchronous.

type Mod = typeof import("./convert-step");

const chunk = createLazyChunk(() => import("./convert-step"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadConvert: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedConvert: () => Mod | undefined = chunk.loaded;
