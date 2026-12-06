import { createLazyChunk } from "./editor-chunk";

// Settings → Plan's chunk (`features/billing/index.ts`, the paywall's too, billing spec §5.4), loaded when the section
// shows. Imported by `SettingsHost` alone, so it lives in the hosts chunk, not the shell.
export const loadBillingUi: () => Promise<typeof import("../lib/features/billing")> = createLazyChunk(() => import("../lib/features/billing")).load;
