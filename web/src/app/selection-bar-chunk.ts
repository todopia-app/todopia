import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("./SelectionBar.svelte"));

/**
 * The selection bar (`SelectionBar`, multi-selection spec §8, R13), a lazy chunk (the shell is at the
 * edge of its ADR 0019 budget): preloaded when the shell is idle and loaded at the first multi-set
 * otherwise (`Shell`), which mounts the bar once it has loaded.
 */
export const loadSelectionBar: () => Promise<typeof import("./SelectionBar.svelte")> = chunk.load;

/** The selection bar module once loaded, else `undefined`. */
export function loadedSelectionBar(): typeof import("./SelectionBar.svelte") | undefined {
  return chunk.loaded();
}
