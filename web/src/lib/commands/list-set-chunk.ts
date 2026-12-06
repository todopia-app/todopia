import { createLazyChunk } from "../core/lazy";

// The list set forms' step (`list-set-step.ts` with `model/list-set`) is a lazy chunk, imported only here (list
// multi-selection, as convert's step): `list.move {ids}` / `list.delete {ids}` / `list.trash {ids}` run it once it
// has loaded and otherwise await it first, and `app` preloads it at idle, so a set drop or delete made after that is
// synchronous.

type Mod = typeof import("./list-set-step");

const chunk = createLazyChunk(() => import("./list-set-step"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadListSet: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedListSet: () => Mod | undefined = chunk.loaded;
