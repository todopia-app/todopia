import { createLazyChunk } from "../lib/core/lazy";
import type * as EditorModule from "../lib/widgets/editor";

// `core`'s lazy chunk loader, re-exported for `app`'s chunks.
export { createLazyChunk };

/** A memoising loader for a lazy chunk: `createLazyChunk`'s `load` alone. */
export const createChunkLoader = <T>(importer: () => Promise<T>): (() => Promise<T>) => createLazyChunk(importer).load;

/**
 * The task editor's chunk (TipTap, spec M2c §6.5). `main.ts`'s idle preload and the editor host
 * share it, so once the preload has run, opening the editor mounts the description's TipTap field
 * in the same frame as the popover (spec §10.2: click → paint ≤ 16 ms with the chunk loaded).
 */
export const loadEditor: () => Promise<typeof EditorModule> = createChunkLoader(() => import("../lib/widgets/editor"));
