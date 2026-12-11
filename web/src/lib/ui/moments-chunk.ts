import { createLazyChunk } from "../core/lazy";

// A theme's completion moment (`moments.ts`, `assets/moments-[hash].js`) is a lazy chunk, imported only here: `app`
// preloads it when idle (`loadMoments`), and `Checkbox` plays a moment from `loadedMoments()` in the flush that checks the
// box. A fresh `import()` of the loaded module answers about a frame late, and that frame showed the box's own fill before
// the moment drew over it: the box seen completing twice (owner 2026-12-11).

const chunk = createLazyChunk(() => import("./moments"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadMoments: () => Promise<typeof import("./moments")> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedMoments: () => typeof import("./moments") | undefined = chunk.loaded;
