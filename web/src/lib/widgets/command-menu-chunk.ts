import { createLazyChunk } from "../core/lazy";

// The menu (`CommandMenuView` with `ui/Menu` and the actions' icons) is a lazy chunk, imported only here: preloaded when
// the shell is idle (`app`'s list, right after Floating UI, which places it), loaded at the first menu otherwise.

type Mod = typeof import("./CommandMenuView.svelte");

const chunk = createLazyChunk(() => import("./CommandMenuView.svelte"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadCommandMenu: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedCommandMenu: () => Mod | undefined = chunk.loaded;
