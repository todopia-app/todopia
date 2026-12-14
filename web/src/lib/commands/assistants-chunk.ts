import { createLazyChunk } from "../core/lazy";

// The AI assistants' steps (`assistants-step.ts` with `lib/assistants`' client, AI assistants spec §6) are a lazy chunk,
// imported only here: `assistants.disconnect` and `assistants.undo` await it. Not preloaded: the person reaches both
// from Settings → AI assistants, which loads the same client.

type Mod = typeof import("./assistants-step");

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadAssistants: () => Promise<Mod> = createLazyChunk(() => import("./assistants-step")).load;
