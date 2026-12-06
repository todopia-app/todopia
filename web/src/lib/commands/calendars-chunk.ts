import { createLazyChunk } from "../core/lazy";

// The server calls of external calendars (`calendars-step.ts`: Refresh and the Disconnect question, spec 2026-11-27
// §5.2, §5.8) are a lazy chunk, imported only here: `calendars.refresh` and `calendars.disconnect` await it. Not
// preloaded: both are rare, and the question is a pause of its own.

type Mod = typeof import("./calendars-step");

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadCalendars: () => Promise<Mod> = createLazyChunk(() => import("./calendars-step")).load;
