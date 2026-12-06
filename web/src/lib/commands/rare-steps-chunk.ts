import { createLazyChunk } from "../core/lazy";

// The rare command steps (`rare-steps.ts`: the trash commands' steps with `model/trash`, and `task.deleteRepeat`'s)
// are one lazy chunk, imported only here (shell cuts 2026-11-23, as convert's step): `trash.restore` /
// `trash.purgeNow` / `trash.emptyNow` run them once they have loaded and otherwise await the chunk first, the
// questions of Delete forever / Empty trash and the delete question of a repeating task load it before they
// ask, the trash panel's chunk loads it with it, and `app` preloads it at idle, so a run made after that is synchronous.

type Mod = typeof import("./rare-steps");

const chunk = createLazyChunk(() => import("./rare-steps"));

export type RareSteps = Mod;

/** Loads the module once; a failed import is not kept, so the next call retries. */
export const loadRareSteps: () => Promise<Mod> = chunk.load;

/** The module if its chunk has loaded, synchronously. */
export const loadedRareSteps: () => Mod | undefined = chunk.loaded;
