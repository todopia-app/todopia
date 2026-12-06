import { createLazyChunk } from "../../core/lazy";

// The night strip's UI ("Hide the night", spec 2026-11-30 §2, §10) is a lazy chunk, imported only here: the strips and
// the open night's wash (`NightStrip`), the per-day chips (`NightChips`) and the gutter's label, Collapse and handles
// (`NightGutter`) exist only while the night is hidden. The calendar loads it when the preference is on; until it lands
// the grid is already right (the axis, the hour lines and the hidden items are the shell's), only these wait.

type Mod = typeof import("./night/night");

const chunk = createLazyChunk(() => import("./night/night"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadNight: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedNight: () => Mod | undefined = chunk.loaded;
