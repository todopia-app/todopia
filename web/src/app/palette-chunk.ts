import type * as PaletteModule from "../lib/features/palette";
import { createLazyChunk } from "./editor-chunk";

type Palette = typeof PaletteModule;

const chunk = createLazyChunk<Palette>(() => import("../lib/features/palette"));

/**
 * The palette's chunk (`⌘K`, the `?` cheat sheet and the fuzzy matcher, M4c R14), preloaded when
 * the shell is idle (`Shell`) and loaded by `OverlayHost` at the first open otherwise.
 */
export const loadPalette: () => Promise<Palette> = chunk.load;

/** The palette module once loaded, else `undefined`. */
export const loadedPalette: () => Palette | undefined = chunk.loaded;
