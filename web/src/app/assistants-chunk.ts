import { createLazyChunk } from "./editor-chunk";

// Settings → AI assistants' chunk (`features/assistants/index.ts`, AI assistants spec §6), loaded when the section shows.
// Imported by `SettingsHost` alone, so it lives in the hosts chunk, not the shell.
export const loadAssistantsUi: () => Promise<typeof import("../lib/features/assistants")> = createLazyChunk(() => import("../lib/features/assistants")).load;
