import type * as TaskEditorModule from "../lib/widgets/task-editor";
import { createLazyChunk } from "./editor-chunk";

type TaskEditorChunk = typeof TaskEditorModule;

const chunk = createLazyChunk<TaskEditorChunk>(() => import("../lib/widgets/task-editor"));

/**
 * The task editor's chunk (M5b R1: `TaskEditor` with its date panel, subtask list, tag field and the
 * month grid and time field only they use; the description's TipTap is a further chunk, `editor-chunk.ts`),
 * preloaded when the page is idle (`main.ts`) and loaded by `TaskEditorHost` at the first open otherwise.
 */
export const loadTaskEditor: () => Promise<TaskEditorChunk> = chunk.load;

/** The task editor module once loaded, else `undefined`. */
export const loadedTaskEditor: () => TaskEditorChunk | undefined = chunk.loaded;
