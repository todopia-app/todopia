import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("../lib/features/onboarding"));

/**
 * The welcome tour (`features/onboarding`, onboarding spec), a lazy chunk: `Shell` loads it when the overlay
 * `onboarding` opens (by itself after a new account's first sign-in, or `onboarding.open`) and renders it once loaded.
 */
export const loadOnboarding: () => Promise<typeof import("../lib/features/onboarding")> = chunk.load;

/** The tour's module once loaded, else `undefined`. */
export function loadedOnboarding(): typeof import("../lib/features/onboarding") | undefined {
  return chunk.loaded();
}
