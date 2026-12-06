import { createLazyChunk } from "./editor-chunk";

const chunk = createLazyChunk(() => import("./hosts"));

/**
 * The secondary dialog and panel hosts (`ConfirmHost`, `ListPickerHost`, `SettingsHost`,
 * `TrashHost`) in one lazy chunk, preloaded when the shell is idle (`Shell`). Requests arriving
 * before the preload finishes await this import (and retry on failure).
 */
export const loadHosts: () => Promise<typeof import("./hosts")> = chunk.load;
