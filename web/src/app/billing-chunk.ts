import { createLazyChunk } from "./editor-chunk";

// The billing bar's chunk (`features/billing/bar.ts`, billing spec §5.4: the trial chip, the expired banner and the
// paywall's host, which loads the paywall's own chunk), loaded once the account's access says billing is on
// (`access.current.billing`), so self-host and the demo never fetch it. Settings → Plan loads the paywall's chunk on
// its own (`plan-chunk.ts`, imported by the hosts chunk only: the shell keeps one dynamic import for billing).
export const loadBillingBar: () => Promise<typeof import("../lib/features/billing/bar")> = createLazyChunk(() => import("../lib/features/billing/bar")).load;
