import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("../lib/features/auth"));

/**
 * The signed-out screens' chunk (`AuthScreens`, M5a R1): loaded by `App` when the status becomes
 * `signedOut`, so a signed-in start never fetches it.
 */
export const loadAuth: () => Promise<typeof import("../lib/features/auth")> = chunk.load;

/** The auth module once loaded, else `undefined`. */
export function loadedAuth(): typeof import("../lib/features/auth") | undefined {
  return chunk.loaded();
}
