import { createLazyChunk } from "../../core/lazy";

// The outside drop zone is a lazy chunk (notes 2026-11-21 shell cut): `assets/outside-zone-[hash].js`,
// imported only here. `app` preloads it at idle; the sidebar registers the zone when it has landed.

type Mod = typeof import("./outside-zone");

const chunk = createLazyChunk(() => import("./outside-zone"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadOutsideZone: () => Promise<Mod> = chunk.load;
