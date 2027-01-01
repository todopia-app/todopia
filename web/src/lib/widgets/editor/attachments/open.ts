import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { mount, unmount } from "svelte";
import { t } from "../../../core/i18n";
import { KIND_AUDIO, KIND_IMAGE, UPLOAD_READY } from "../../../model/attachment";
import type { AttachmentsPort } from "./port";
import Viewer from "./Viewer.svelte";

// What "open" and "download" do for an attachment (M5d spec §8.2, §8.3, A16, A33), for the block's
// buttons, a double-click on a picture, `Enter`, `Space` and the `attachment.*` commands: an image opens the viewer, a voice note
// plays or pauses, a file opens in a new tab when the browser shows its type, else downloads; an
// image with no preview (`previewless`) downloads. The original is `/api/attachments/{id}/original`
// (a 302 to a five-minute link; `?download=1` forces a download). A file that has not finished
// uploading is never asked for: the user is told instead.

export const STILL_UPLOADING = t("This file is still uploading");

/** The original's URL (a 302 to a short-lived link). */
export const originalUrl = (id: string): string => `/api/attachments/${id}/original`;

const ready = (port: AttachmentsPort, id: string) => port.row(id)?.uploadState === UPLOAD_READY;

/** Saves the original under its name. */
export function downloadOriginal(port: AttachmentsPort, id: string): void {
  if (!ready(port, id)) return port.notify(STILL_UPLOADING);
  const a = document.createElement("a");
  a.href = `${originalUrl(id)}?download=1`;
  a.click();
}

/** The types a browser shows by itself (A16: `inline` for these); never SVG or another `+xml` type,
 * which can carry script (A14) and which the server always sends as a download. */
const INLINE = /^(image|audio|video)\/|^application\/pdf(;|$)/i;
const XML = /^[^;]*\+xml\s*(;|$)/i;

/** The original in a new tab when the browser shows its type, else a download. */
export function openOriginal(port: AttachmentsPort, id: string): void {
  if (!ready(port, id)) return port.notify(STILL_UPLOADING);
  const mime = port.row(id)?.mime ?? "";
  if (INLINE.test(mime) && !XML.test(mime)) window.open(originalUrl(id), "_blank", "noopener");
  else downloadOriginal(port, id);
}

/** The position of the block of attachment `id`, if the description holds one. */
function blockPos(editor: Editor, id: string): number | undefined {
  let at: number | undefined;
  editor.state.doc.descendants((n, pos) => {
    if (at !== undefined) return false;
    if ((n.type.name === "attachmentImage" || n.type.name === "attachmentFile") && n.attrs.id === id) at = pos;
    return at === undefined;
  });
  return at;
}

/** Plays or pauses the voice note of `id` (its player listens on the block). */
export function toggleVoice(editor: Editor, id: string): void {
  const pos = blockPos(editor, id);
  if (pos !== undefined) editor.view.nodeDOM(pos)?.dispatchEvent(new CustomEvent("att-toggle"));
}

/** Images this page could not paint (the `img` failed to decode): file cards from then on. */
const unpainted = new Set<string>();
export const markUnpainted = (id: string): void => void unpainted.add(id);

/**
 * An image with no preview to show (K7, A14: undecodable here, a decode failure, > 100 MP): a ready
 * row without a preview, this device's own "no preview" decision, or a picture that failed to paint.
 * Its block is a file card and "open" downloads it; the viewer skips it.
 */
export function previewless(port: AttachmentsPort, id: string): boolean {
  const row = port.row(id);
  return unpainted.has(id) || port.local(id)?.noPreview === true || (row?.uploadState === UPLOAD_READY && row.previewMime === "");
}

/** Opens an attachment the way its kind says. */
export function openAttachment(editor: Editor, port: AttachmentsPort, id: string): void {
  const kind = port.row(id)?.kind;
  if (kind === KIND_IMAGE && previewless(port, id)) downloadOriginal(port, id);
  else if (kind === KIND_IMAGE) openViewer(editor, port, id);
  else if (kind === KIND_AUDIO) toggleVoice(editor, id);
  else if (kind !== undefined) openOriginal(port, id);
}

let viewing = false;

/** The viewer on the images of the description that have a preview, in order, starting at `id`. */
export function openViewer(editor: Editor, port: AttachmentsPort, id: string): void {
  if (viewing) return;
  const items: { id: string; name: string }[] = [];
  editor.state.doc.descendants((n) => {
    if (n.type.name === "attachmentImage" && !previewless(port, n.attrs.id as string) && !items.some((i) => i.id === n.attrs.id)) items.push({ id: n.attrs.id as string, name: n.attrs.name as string });
  });
  let start = items.findIndex((i) => i.id === id);
  if (start < 0) start = items.push({ id, name: port.row(id)?.name ?? t("Image") }) - 1;
  let at = start;
  viewing = true;
  const app = mount(Viewer, {
    target: document.body,
    props: {
      items,
      start,
      // The pasted file itself while this device holds it, else the stored or fetched preview.
      preview: async (i: string) => port.local(i)?.objectUrl ?? (await port.url(i, "p")),
      original: (i: string) => (ready(port, i) ? originalUrl(i) : undefined),
      download: (i: string) => downloadOriginal(port, i),
      openTab: (i: string) => openOriginal(port, i),
      onindex: (i: number) => (at = i),
      onclose() {
        void unmount(app);
        viewing = false;
        // Focus goes back to the block last viewed, selected.
        const pos = editor.isDestroyed ? undefined : blockPos(editor, items[at]!.id);
        if (pos === undefined) return;
        editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
        editor.view.focus();
        (editor.view.nodeDOM(pos) as HTMLElement | null)?.scrollIntoView?.({ block: "nearest" });
      },
    },
  });
}
