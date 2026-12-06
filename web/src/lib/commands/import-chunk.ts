import { createLazyChunk } from "../core/lazy";

// The undo step of an import (`import-step.ts` with `lib/imports`, TickTick import spec §10) is a lazy chunk, imported
// only here: `import.undo` awaits it before it asks. Not preloaded: the person reaches it from Settings → Import,
// which loads the same client, and the confirm it opens is a pause of its own.

type Mod = typeof import("./import-step");

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadImport: () => Promise<Mod> = createLazyChunk(() => import("./import-step")).load;
