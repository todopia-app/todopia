import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("./SidebarResizer.svelte"));

/**
 * The sidebar's resize handle (`SidebarResizer`), a lazy chunk (the shell is at its 150 KB gz budget):
 * preloaded when the shell is idle (`Shell`), which mounts the handle once it has loaded. Until then the
 * sidebar shows at its stored width, without the handle.
 */
export const loadResizer: () => Promise<typeof import("./SidebarResizer.svelte")> = chunk.load;
