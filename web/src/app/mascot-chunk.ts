import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("./AppMascot.svelte"));

/**
 * The top bar's 3D mascot (`AppMascot`, app mascot spec), a lazy chunk: `MascotSlot` loads it at idle while Mascot is
 * on (the shell keeps only the logo); `mascot.play` awaits it. The component then imports `lib/mascot` (its own
 * `mascot-core` chunk).
 */
export const loadMascot: () => Promise<typeof import("./AppMascot.svelte")> = chunk.load;
