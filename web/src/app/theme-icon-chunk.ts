import { createChunkLoader } from "./editor-chunk";

/**
 * The app icon's applier (`ui/theme-icon`, app icons spec 2026-11-29), a lazy chunk (the shell is at its budget):
 * `Shell` loads it when it mounts and sets the tab icon and the touch icon on every change of the style or the
 * theme choice; until then `index.html`'s Plastic Default links stand.
 */
export const loadAppIcon: () => Promise<typeof import("../lib/ui/theme-icon")> = createChunkLoader(() => import("../lib/ui/theme-icon"));
