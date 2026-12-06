import { createLazyChunk } from "../../core/lazy";
import type SearchResults from "./SearchResults.svelte";

// The search results are a lazy chunk (M4b spec A22, plan R12): `assets/sidebar-search-[hash].js`,
// imported only here. `app` preloads it at idle (`preloadSearch`); the sidebar takes it at once
// when it has landed (`loadedSearch()`), else asks for it and shows "Searching…" meanwhile.

const chunk = createLazyChunk(() => import("./SearchResults.svelte").then((m) => m.default));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const preloadSearch: () => Promise<typeof SearchResults> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedSearch: () => typeof SearchResults | undefined = chunk.loaded;
