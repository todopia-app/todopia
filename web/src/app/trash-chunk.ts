import { loadRareSteps } from "../lib/commands";
import { createLazyChunk } from "./editor-chunk";

// The panel's chunk loads the trash commands' steps with it (shell cuts 2026-11-23): the panel is the one caller
// that passes a root, so its Restore / Delete forever buttons ask `when` of the exact check, never the shell's
// cheap predicate (a nested entry's Restore is disabled from the first frame). Both are preloaded at idle anyway.
const chunk = createLazyChunk(() => Promise.all([import("../lib/features/trash"), loadRareSteps()]).then(([m]) => m));

/**
 * The trash panel's chunk (`features/trash`, M5a R1, A30), preloaded when the shell is idle (`Shell`)
 * and loaded by `TrashHost` at the first open otherwise.
 */
export const loadTrash: () => Promise<typeof import("../lib/features/trash")> = chunk.load;

/** The trash module once loaded (with the trash commands' steps), else `undefined`. */
export function loadedTrash(): typeof import("../lib/features/trash") | undefined {
  return chunk.loaded();
}
