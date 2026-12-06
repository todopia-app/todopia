import { createLazyChunk } from "../../core/lazy";

// The event popover (spec 2026-11-27 §5.4) is a lazy chunk: the app's host (`EventPopoverHost`) loads it on the first
// event click, so the shell carries none of it.

type Mod = typeof import("./EventPopover.svelte");

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadEventPopover: () => Promise<Mod> = createLazyChunk(() => import("./EventPopover.svelte")).load;
