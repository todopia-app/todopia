import type * as CoverPickerModule from "../lib/widgets/cover-picker";
import { createLazyChunk } from "./editor-chunk";

type CoverPickerChunk = typeof CoverPickerModule;

const chunk = createLazyChunk<CoverPickerChunk>(() => import("../lib/widgets/cover-picker"));

/**
 * The cover picker's chunk (task cover A29: the picker, the strip's credit, Change and Reposition, and
 * the photos client). Not preloaded at start: the task editor loads it when it opens on a covered
 * task, when its `⋯` menu opens and at a "Set cover…" request (`TaskEditorHost` passes this loader).
 */
export const loadCoverPicker: () => Promise<CoverPickerChunk> = chunk.load;

/** The cover picker module once loaded, else `undefined`. */
export const loadedCoverPicker: () => CoverPickerChunk | undefined = chunk.loaded;
