import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("./Motto.svelte"));

/**
 * The motto line (`Motto`, Motto 2026-11-20), a lazy chunk (the shell is at its budget): `Shell` loads it
 * right after it mounts on a wide screen (not at idle: Safari's idle fallback waits 2 s) and renders it in
 * the calendar toolbar's centre once it has loaded; `motto.edit` awaits it.
 */
export const loadMotto: () => Promise<typeof import("./Motto.svelte")> = chunk.load;

/** The motto module once loaded, else `undefined`. */
export function loadedMotto(): typeof import("./Motto.svelte") | undefined {
  return chunk.loaded();
}
