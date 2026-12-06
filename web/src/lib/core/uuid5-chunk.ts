import { createLazyChunk } from "./lazy";

// UUIDv5 and its SHA-1 (`uuid5.ts`) are a lazy chunk, imported only here (shell budget): its only user is the task-tag
// link id (`model/task-tag`), so a command that links a tag awaits it before it builds the link and `app` preloads it at
// idle, so a link made after that is synchronous.

type Mod = typeof import("./uuid5");

const chunk = createLazyChunk(() => import("./uuid5"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadUuid5: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedUuid5: () => Mod | undefined = chunk.loaded;
