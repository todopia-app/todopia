import { createLazyChunk } from "../../core/lazy";

// The Calendars window (spec 2026-11-27 §5.2) is a lazy chunk: the toolbar loads it when it opens, so the shell
// carries only its button.

type Mod = typeof import("./CalendarsWindow.svelte");

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadCalendarsWindow: () => Promise<Mod> = createLazyChunk(() => import("./CalendarsWindow.svelte")).load;
