import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("../lib/ui/sound"));

/**
 * The completion sound (`ui/sound.ts` with its streak, `assets/sound-[hash].js`): a lazy chunk, kept out of
 * the shell (its gz budget, `.size-limit.json`). `loadedSound()` answers the module once `load()` resolved, `undefined` before: a completion before
 * that plays only if the chunk arrives within 150 ms (`completion-cue.ts`), else it is silent rather than late.
 */
export const loadSound: () => Promise<typeof import("../lib/ui/sound")> = chunk.load;
export const loadedSound: () => typeof import("../lib/ui/sound") | undefined = chunk.loaded;
