import { createLazyChunk } from "../../core/lazy";

// `TagGroupRow` is a lazy chunk (M5c R1), imported only here: the Tag grouping is a choice, not the
// default. `app` preloads it at idle; the sidebar renders the group rows once it is there.

type Mod = typeof import("../../widgets/TagGroupRow.svelte");

const chunk = createLazyChunk(() => import("../../widgets/TagGroupRow.svelte"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadTagGroupRow: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedTagGroupRow: () => Mod | undefined = chunk.loaded;
