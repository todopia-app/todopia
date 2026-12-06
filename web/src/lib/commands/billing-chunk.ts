import { createLazyChunk } from "../core/lazy";

// The billing commands' steps (`billing-step.ts`, billing spec §5.4) are a lazy chunk, imported only here:
// `billing.manage` and `data.export` await it. Not preloaded: both are rare and start with a pause of their own.

type Mod = typeof import("./billing-step");

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadBilling: () => Promise<Mod> = createLazyChunk(() => import("./billing-step")).load;
