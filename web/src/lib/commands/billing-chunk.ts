import { createLazyChunk } from "../core/lazy";

// The export's step (`billing-step.ts`, billing spec §5.4) is a lazy chunk, imported only here: `data.export` awaits
// it. Not preloaded: it is rare and starts with a pause of its own.

type Mod = typeof import("./billing-step");

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadBilling: () => Promise<Mod> = createLazyChunk(() => import("./billing-step")).load;
