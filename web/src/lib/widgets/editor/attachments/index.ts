import type { Editor } from "@tiptap/core";
import "./attachments.css";
import { AttachmentBlocks, AttachmentFile, AttachmentImage, AttachmentInline } from "./nodes";
import { insertFiles } from "./paste";
import type { AttachmentsPort } from "./port";
import { record } from "./record";

// The lazy `attachments` chunk (`assets/attachments-[hash].js`, M5d spec A28): the description's
// attachment nodes and their views, paste and drop, the image sizes. Loaded only through
// `../attachments-chunk.ts` — before a description holding a reference is parsed (a reference
// without the nodes would be lost on save), on the first paste, drop or `/` item — and preloaded when
// the page is idle after the editor chunk. Its styles (`attachments.css`) load with it.

export { insertFiles };

/** The extensions of an editor with attachments; `port` null: the nodes render and round-trip, nothing else. */
export function attachmentExtensions(port: AttachmentsPort | null) {
  return [AttachmentBlocks, AttachmentImage, AttachmentFile, AttachmentInline].map((e) => e.configure({ port }));
}

/** A `/` item or a command: `image` and `file` pick files into the caret, `voice` starts the recorder at it. */
export function attach(editor: Editor, port: AttachmentsPort, kind: "image" | "file" | "voice"): void {
  if (kind === "voice") return void record(editor, port);
  void port.pickFiles(kind === "image" ? "image" : "any").then((files) => insertFiles(editor, port, files, "caret"));
}
