import { createLazyChunk } from "./editor-chunk";

// The life pages (ADR 0096, 0097): their session, overlays and page host. Never loaded by a calendar start; a pointer on
// the side menu, a start on a page and quick add load it. Pages, scenes, looks and languages are chunks of their own.
const chunk = createLazyChunk(() => import("../lib/features/life"));

export const loadLife: () => Promise<typeof import("../lib/features/life")> = chunk.load;
