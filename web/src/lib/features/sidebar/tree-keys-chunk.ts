import { createLazyChunk } from "../../core/lazy";

// The tree-key handler is a lazy chunk (M5c R1): `assets/tree-keys-[hash].js`, imported only
// here. `app` preloads it at idle; the sidebar applies a key at once when it has landed
// (`loadedTreeKeys()`), else asks for it and applies the key to the same row when it does.

type Mod = typeof import("./tree-keys");

const chunk = createLazyChunk(() => import("./tree-keys"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadTreeKeys: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedTreeKeys: () => Mod | undefined = chunk.loaded;
