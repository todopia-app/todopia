import type * as ListPickerModule from "../lib/widgets/list-picker";
import { createLazyChunk } from "./editor-chunk";

type ListPickerChunk = typeof ListPickerModule;

const chunk = createLazyChunk<ListPickerChunk>(() => import("../lib/widgets/list-picker"));

/**
 * The list picker's chunk (M5b R1), preloaded when the page is idle (`main.ts`) and loaded by
 * `ListPickerHost` at the first request otherwise.
 */
export const loadListPicker: () => Promise<ListPickerChunk> = chunk.load;

/** The list picker module once loaded, else `undefined`. */
export const loadedListPicker: () => ListPickerChunk | undefined = chunk.loaded;
