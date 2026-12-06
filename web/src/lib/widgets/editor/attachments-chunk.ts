import type * as AttachmentsModule from "./attachments";
import { lazy } from "./lazy";

// The loader of the lazy `attachments` chunk (`attachments/index.ts`, M5d spec A28), inside the editor
// chunk. The editor never parses markdown that holds a reference without it: @tiptap/markdown would
// drop an image it has no node for, so the text would lose it on the next save.

export type Attachments = typeof AttachmentsModule;

/** A reference (`att:` + a canonical lowercase UUID, `model/attachment`'s `attachmentRefs`) anywhere; code included (a false positive only loads the chunk). */
const REF = /att:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

/** The markdown holds a reference. */
export const hasAttachment = (md: string): boolean => REF.test(md);

const chunk = lazy(() => import("./attachments"));

/** The attachments chunk once `loadAttachments()` has resolved, else `undefined`. */
export const loadedAttachments: () => Attachments | undefined = chunk.loaded;

/** Loads the attachments chunk once (memoised; a failed import is retried by the next call). */
export const loadAttachments: () => Promise<Attachments> = chunk.load;
