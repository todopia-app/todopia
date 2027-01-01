import type { Editor, JSONContent } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { t } from "../../../core/i18n";
import { usage } from "../../../model/attachment";
import type { IngestResult } from "../../../model/attachments.svelte";
import { readRef } from "./markdown";
import type { AttachmentsPort, IngestExtra, Where } from "./port";
import { formatSize } from "./view";

// Files into the description (M5d spec §7.1, A26): pasted or dropped (handed over by `TaskEditor`'s
// capture handler), picked (`/image`, `/file`) or recorded. Each file is ingested (the CREATE at once,
// the upload queued) and its block inserted, all of them in one transaction, in order: one step of the
// field's undo history; at the caret, at a drop point, or at the end of the description. A refused
// file inserts nothing and says why (once per reason).

type Refusal = Extract<IngestResult, { ok: false }>["reason"];

/** The notice for a refused file; undefined for none (attachments off: no way in was offered). */
export function refusal(reason: Refusal, port: AttachmentsPort): string | undefined {
  switch (reason) {
    case "empty":
      return t("Empty files can't be attached");
    case "too-large":
      return t("This file is too large to attach");
    case "unavailable":
      return t("This task can't take attachments right now");
    case "quota":
      return t("Not enough space — {size} of {total} used", { size: formatSize(usage({ attachments: () => port.rows() }, Date.now())), total: formatSize(port.quota()) });
    default:
      return undefined;
  }
}

/** Ingests `files` and inserts their blocks `at` (resolves once inserted, or refused); `extra`: a recorded voice note's. */
export async function insertFiles(editor: Editor, port: AttachmentsPort, files: readonly File[], at: Where, extra?: IngestExtra): Promise<void> {
  if (files.length === 0 || !port.enabled()) return;
  if (!(await port.load())) {
    port.notify(t("Attachments could not load. Check your connection and try again."));
    return;
  }
  if (editor.isDestroyed) return;
  const nodes: JSONContent[] = [];
  const told = new Set<Refusal>();
  for (const file of files) {
    const r = port.ingest(file, extra);
    if (r.ok) {
      const ref = readRef(r.markdown)!;
      nodes.push({ type: ref.image ? "attachmentImage" : "attachmentFile", attrs: { id: ref.id, name: ref.name, width: null, src: ref.src } });
    } else if (!told.has(r.reason)) {
      told.add(r.reason);
      const m = refusal(r.reason, port);
      if (m) port.notify(m);
    }
  }
  if (nodes.length > 0) insert(editor, nodes, at);
}

function insert(editor: Editor, nodes: JSONContent[], at: Where): void {
  const { doc } = editor.state;
  const end = doc.content.size;
  const last = doc.lastChild;
  let chain = editor.chain();
  if (at === "caret") chain = chain.focus().insertContent(nodes);
  else if (at === "end") {
    // An empty last paragraph (an empty description) is replaced, not kept above the blocks.
    const from = last?.type.name === "paragraph" && last.content.size === 0 ? end - last.nodeSize : end;
    chain = chain.insertContentAt({ from, to: end }, nodes);
  } else if ("pos" in at) {
    // An empty paragraph at the position (the caret's, where `/voice` was typed) is replaced, not kept above the block.
    const n = doc.nodeAt(at.pos);
    const to = n?.type.name === "paragraph" && n.content.size === 0 ? at.pos + n.nodeSize : at.pos;
    chain = chain.focus().insertContentAt({ from: at.pos, to }, nodes);
  } else {
    const pos = editor.view.posAtCoords({ left: at.x, top: at.y })?.pos ?? end;
    chain = chain.focus().insertContentAt(pos, nodes);
  }
  // A block that ends the document gets an empty paragraph after it, somewhere to keep typing (an
  // empty last paragraph is not written, `getMarkdown`); the caret goes after the blocks, never onto
  // the last one (a second paste would replace it).
  chain
    .command(({ tr }) => {
      if (tr.doc.lastChild?.type.name.startsWith("attachment")) tr.insert(tr.doc.content.size, tr.doc.type.schema.nodes.paragraph!.create());
      if (tr.selection instanceof NodeSelection) tr.setSelection(TextSelection.near(tr.doc.resolve(tr.selection.to)));
      return true;
    })
    .run();
}
