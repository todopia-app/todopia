import { createLazyChunk } from "../../core/lazy";

// The task menu of a calendar card or bar (owner 2026-11-22) is a lazy chunk, imported only here: preloaded when the
// shell is idle (`app`'s list), loaded at the first menu otherwise. The calendar shows it once it is there.

type Mod = typeof import("./TaskMenu.svelte");

const chunk = createLazyChunk(() => import("./TaskMenu.svelte"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadTaskMenu: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedTaskMenu: () => Mod | undefined = chunk.loaded;
