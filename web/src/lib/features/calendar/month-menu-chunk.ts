import { createLazyChunk } from "../../core/lazy";

// The month label's dropdown (UX polish 4) is a lazy chunk, imported only here: it exists only after
// a click on the month. The calendar shows it once it is there.

type Mod = typeof import("./MonthMenu.svelte");

const chunk = createLazyChunk(() => import("./MonthMenu.svelte"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadMonthMenu: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedMonthMenu: () => Mod | undefined = chunk.loaded;
