import { createLazyChunk } from "../core/lazy";

// The questions of the commands that always ask first (`questions.ts`: Delete forever, Empty trash, Delete list,
// Delete tag, Unlink, Sign out of all devices) are a lazy chunk, imported only here (as duplicate tasks' O1 = B):
// those commands' effects await it before they ask, and `app` preloads it at idle.

type Mod = typeof import("./questions");

const chunk = createLazyChunk(() => import("./questions"));

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadQuestions: () => Promise<Mod> = chunk.load;
