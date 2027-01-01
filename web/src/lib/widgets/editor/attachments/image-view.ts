import { t } from "../../../core/i18n";
import type { Attachment } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { fileCard } from "./file-view";
import { downloadOriginal, markUnpainted, openAttachment, previewless } from "./open";
import { handles, sizeMenu } from "./resize";
import { AttachmentView, button, el, stateText, type Shown, type ViewProps } from "./view";

// The image block (M5d spec §8.2, A27, A39): the picture in a rounded box at the text width, its
// height capped (`--att-max-h`: 320 px compact, 560 px in the full editor, set by `TaskEditor`), or
// at its set width (`?w=`, then only 80 vh caps it). The box is reserved from the picture's size —
// the row's, else the local probe's (`local.width`, the preview's, orientation applied), else the
// pasted file's decoded size — as `aspect-ratio`, and at the default size never wider than the
// picture (no upscaling), so the block keeps one size from the paste to `ready` and after (A27); a
// pending image without dimensions shows a 16 : 9 box. Painted from the pasted file's object URL, else from
// `url(id, "p")` (the device store, or the network once ready). A double-click on it opens the viewer. Selected: a focus ring, the handles
// and a toolbar (Open, Download, "⋯" sizes, Remove; Retry when failed). `alt` is the name. An image
// with no preview (`previewless`: undecodable here, a decode failure, > 100 MP; K7, A14) is drawn as a
// file card instead — on the adding device as soon as its picture fails to paint or the device decides
// there is no preview, on every other device once the row is ready without one — and never asks for a
// preview; its toolbar has no sizes.

export class ImageView extends AttachmentView {
  private readonly box = el("div", "att-box");
  private readonly img = el("img", "att-img");
  private readonly note = el("p", "att-note");
  private readonly bar = el("div", "att-bar");
  private readonly progress = el("div", "att-progress");
  private readonly fill = el("span", "");
  /** The state in which the preview was last asked for (asked again on a change, e.g. pending → ready). */
  private asked: string | undefined;
  private barFor: string | undefined;
  private gone = false;
  /** The decoded size of the picture shown, the last resort for the box. */
  private natural: [number, number] | undefined;
  /** The file card drawn instead of the picture when there is no preview. */
  private card: HTMLButtonElement | undefined;

  constructor(p: ViewProps) {
    super(p, "div", "att-image");
    this.img.decoding = "async";
    this.img.draggable = false;
    this.img.addEventListener("error", () => {
      if (this.img.getAttribute("src") === null) return;
      markUnpainted(this.id);
      this.draw();
    });
    this.img.addEventListener("load", () => {
      if (this.natural || !this.img.naturalWidth) return;
      this.natural = [this.img.naturalWidth, this.img.naturalHeight];
      this.draw();
    });
    this.progress.append(this.fill);
    this.box.append(this.img, this.note, this.progress);
    this.box.addEventListener("dblclick", (e) => {
      // A file card (no preview) has its own click.
      if (this.port === null || previewless(this.port, this.id)) return;
      e.preventDefault();
      openAttachment(this.editor, this.port, this.id);
    });
    const hs = handles(this.dom, this.editor, this.getPos, () => this.draw());
    this.dom.append(this.box, ...hs, this.bar);
    this.controls.push(this.bar, ...hs);
    this.start();
  }

  protected render(row: Attachment | undefined, s: Shown): void {
    const flat = this.port !== null && previewless(this.port, this.id);
    this.dom.classList.toggle("att-flat", flat);
    if (flat) {
      this.card?.remove();
      this.card = fileCard(this.name, row, () => this.port && openAttachment(this.editor, this.port, this.id));
      this.box.prepend(this.card);
      this.img.hidden = true;
      this.dom.style.width = this.dom.style.maxWidth = this.box.style.aspectRatio = "";
      this.box.classList.remove("att-fit");
      this.notes(s, true);
      return;
    }
    const width = this.node.attrs.width as number | null;
    const local = this.port?.local(this.id);
    const [w, h] = row && row.width > 0 && row.height > 0 ? [row.width, row.height] : local?.width && local.height ? [local.width, local.height] : (this.natural ?? [0, 0]);
    this.dom.classList.toggle("att-sized", width !== null);
    this.dom.style.width = width === null ? "" : `${width}%`;
    this.dom.style.maxWidth = width === null && w > 0 ? `${w}px` : "";
    this.img.alt = this.name;
    const src = this.img.getAttribute("src");
    if (!src && s.objectUrl) this.img.src = s.objectUrl;
    else if (!src && s.state !== "unavailable" && this.asked !== s.state && this.port) {
      this.asked = s.state;
      void this.port.url(this.id, "p").then((u) => {
        if (u && !this.gone) {
          this.img.src = u;
          this.draw();
        }
      });
    }
    const painted = this.img.getAttribute("src") !== null;
    this.img.hidden = !painted;
    const ratio = w > 0 && h > 0 ? `${w} / ${h}` : painted ? "" : "16 / 9";
    this.box.style.aspectRatio = ratio;
    this.box.classList.toggle("att-fit", ratio !== "");
    this.notes(s, false);
  }

  /** The state's note, the progress bar and the toolbar. */
  private notes(s: Shown, flat: boolean): void {
    this.note.textContent = stateText(s);
    this.note.hidden = this.note.textContent === "";
    this.progress.hidden = s.state !== "uploading";
    this.fill.style.width = `${Math.round((s.progress ?? 0) * 100)}%`;
    this.toolbar(s.state === "failed", flat);
  }

  private toolbar(failed: boolean, flat: boolean): void {
    const key = failed ? "failed" : flat ? "flat" : "ok";
    if (this.barFor === key) return;
    this.barFor = key;
    const port = this.port;
    this.bar.replaceChildren(
      ...(failed
        ? [button(t("Retry upload"), "refresh-cw", () => port?.retry(this.id))]
        : [
            button(t("Open"), "maximize-2", () => port && openAttachment(this.editor, port, this.id)),
            button(t("Download"), "download", () => port && downloadOriginal(port, this.id)),
            ...(flat ? [] : [sizeMenu(this.editor, this.getPos)]),
          ]),
      button(t("Remove"), "trash-2", () => this.remove()),
    );
  }

  private remove(): void {
    const pos = this.getPos();
    if (pos !== undefined) this.editor.chain().focus().deleteRange({ from: pos, to: pos + this.node.nodeSize }).run();
  }

  destroy(): void {
    this.gone = true;
    super.destroy();
  }
}
