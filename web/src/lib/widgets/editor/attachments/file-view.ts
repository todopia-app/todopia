import { t } from "../../../core/i18n";
import type { Attachment } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { KIND_AUDIO, KIND_IMAGE } from "../../../model/attachment";
import { createVoice, updateVoice } from "./audio-view";
import { openAttachment } from "./open";
import type { Player } from "./player";
import { AttachmentView, el, formatSize, plainButton, stateText, svg, type IconName, type Shown, type ViewProps } from "./view";

// The block of a reference written as a link, `[name](att:<id>)` (M5d spec §8.2): a voice note
// (`audio-view.ts`) or a file card — a Feather icon by type, the name, the size and the type, one
// button named "invoice.pdf, 1.2 MB, PDF" that opens it. The kind comes from the row (A4), so a block
// whose row has not arrived is a neutral card until it does. The voice note's player is made once and
// kept across redraws (a note keeps playing while its upload state changes); `Space` and `Enter` on the
// selected block reach it as an `att-toggle` event on the block.

/** The icon of a file card by its type. */
export function fileIcon(mime: string): IconName {
  if (mime.startsWith("video/")) return "film";
  if (mime.startsWith("audio/")) return "music";
  if (mime.startsWith("text/") || /pdf|document|msword|rtf/.test(mime)) return "file-text";
  if (/zip|tar|rar|7z|compress/.test(mime)) return "archive";
  return "file";
}

/** The type a card names: the name's extension, else the mime's subtype, upper case. */
export function typeLabel(name: string, mime: string): string {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1];
  return (ext ?? /\/([a-z0-9]{1,8})(?:[;+]|$)/i.exec(mime)?.[1] ?? "file").toUpperCase();
}

/** A file card: one button named "invoice.pdf, 1.2 MB, PDF" with the type's icon; `open` on click. */
export function fileCard(name: string, row: Attachment | undefined, open: () => void): HTMLButtonElement {
  const card = plainButton("att-card");
  const meta = row ? `${formatSize(Number(row.sizeBytes))}, ${typeLabel(row.name, row.mime)}` : t("Attachment");
  card.setAttribute("aria-label", `${name}, ${meta}`);
  card.innerHTML = svg(row?.kind === KIND_IMAGE ? "image" : fileIcon(row?.mime ?? ""));
  card.append(el("span", "att-name", name), el("span", "att-meta", meta.replace(", ", " · ")));
  card.addEventListener("click", (e) => {
    e.preventDefault();
    open();
  });
  return card;
}

export class FileView extends AttachmentView {
  private readonly body = el("span", "att-body");
  private readonly note = el("p", "att-note");
  private voice: Player | undefined;

  constructor(p: ViewProps) {
    super(p, "div", "att-file");
    this.dom.append(this.body, this.note);
    this.controls.push(this.body);
    this.dom.addEventListener("att-toggle", () => this.voice?.toggle());
    this.start();
  }

  protected render(row: Attachment | undefined, s: Shown): void {
    const audio = row?.kind === KIND_AUDIO;
    this.dom.classList.toggle("att-audio", audio);
    if (row && audio) {
      if (this.voice) updateVoice(this.voice, this.id, this.port, row);
      else this.body.replaceChildren((this.voice = createVoice(this.id, this.port, row)).dom);
    } else {
      this.voice?.destroy();
      this.voice = undefined;
      this.body.replaceChildren(fileCard(this.name, row, () => this.port && openAttachment(this.editor, this.port, this.id)));
    }
    this.note.textContent = stateText(s);
    this.note.hidden = this.note.textContent === "";
  }

  destroy(): void {
    this.voice?.destroy();
    super.destroy();
  }
}
