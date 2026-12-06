import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("./ThemeWindow.svelte"));

/**
 * The top bar's theme window (`ThemeWindow`, themes spec), a lazy chunk with the picker: `Shell` preloads it when
 * the shell is idle and renders it while `ui.overlay()` is `"themes"` once it has loaded.
 */
export const loadThemeWindow: () => Promise<typeof import("./ThemeWindow.svelte")> = chunk.load;

/** The theme window's module once loaded, else `undefined`. */
export function loadedThemeWindow(): typeof import("./ThemeWindow.svelte") | undefined {
  return chunk.loaded();
}
