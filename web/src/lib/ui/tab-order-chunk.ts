import { createLazyChunk } from "../core/lazy";

// `Popover`'s Tab order is a lazy chunk (`tab-order.ts`, `assets/tab-order-[hash].js`), imported only here:
// `app` preloads it when idle (`loadTabOrder`), a popover asks for it on open and uses it once it has landed.

const chunk = createLazyChunk(() => import("./tab-order"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadTabOrder: () => Promise<typeof import("./tab-order")> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedTabOrder: () => typeof import("./tab-order") | undefined = chunk.loaded;
