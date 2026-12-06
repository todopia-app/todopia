import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("../lib/features/account/settings-screen"));

/**
 * The settings screen's chunk (`SettingsScreen` and its sections, M5a R1), preloaded when the shell
 * is idle (`Shell`) and loaded by `SettingsHost` at the first visit otherwise.
 */
export const loadSettings: () => Promise<typeof import("../lib/features/account/settings-screen")> = chunk.load;

/** The settings module once loaded, else `undefined`. */
export function loadedSettings(): typeof import("../lib/features/account/settings-screen") | undefined {
  return chunk.loaded();
}
