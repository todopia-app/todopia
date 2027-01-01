import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import { t, tn } from "../../../core/i18n";
import type { Attachment } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { UPLOAD_READY } from "../../../model/attachment";
import type { FailReason, LocalAttachment } from "../../../model/attachments.svelte";
import type { AttachmentsPort } from "./port";

// What the attachment node views share (M5d spec §8.2): the state a block shows, sizes and
// durations as text, the Feather icons, and the base view (plain DOM, like the table node view; its
// styles are `attachments.css`, loaded with the chunk). A view re-renders when its row or its local
// state changes (`port.watch`); without a port (an editor with no app around it) it shows the
// neutral "Attachment" form.

/** What a block shows: from this device's upload (`local` / `uploading` / `failed`), else from the row. */
export type State = "local" | "uploading" | "pending" | "failed" | "unavailable" | "ready";

export interface Shown {
  state: State;
  reason?: FailReason;
  progress?: number;
  objectUrl?: string;
}

export function stateOf(row: Attachment | undefined, local: LocalAttachment | undefined): Shown {
  const objectUrl = local?.objectUrl;
  if (local?.state === "failed") return { state: "failed", reason: local.reason, objectUrl };
  if (local?.state === "uploading") return { state: "uploading", progress: local.progress ?? 0, objectUrl };
  if (local?.state === "preparing") return { state: "local", objectUrl };
  if (!row) return { state: "unavailable" };
  return { state: row.uploadState === UPLOAD_READY ? "ready" : "pending", objectUrl };
}

/** The text a block shows for a state, empty for none. */
export function stateText(s: Shown): string {
  if (s.state === "pending") return t("Uploading on another device…");
  if (s.state === "unavailable") return t("Attachment unavailable");
  if (s.state !== "failed") return "";
  if (s.reason === "quota") return t("Not enough space");
  if (s.reason === "device-full") return t("Not enough space on this device to keep the file until you are online");
  return t("Upload failed");
}

export { formatSize } from "../../../model/attachment";

/** A duration as a clock, "0:42", "12:05". */
export function clock(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A duration in words, "42 seconds", "1 minute 5 seconds". */
export function spoken(ms: number): string {
  const s = Math.round(ms / 1000);
  const seconds = (n: number) => tn(n, "{n} second", "{n} seconds");
  const minutes = (n: number) => tn(n, "{n} minute", "{n} minutes");
  const m = Math.floor(s / 60);
  return m === 0 ? seconds(s) : s % 60 === 0 ? minutes(m) : `${minutes(m)} ${seconds(s % 60)}`;
}

// Feather icons (https://feathericons.com, MIT), the inner markup copied verbatim. Not `ui/icons.ts`
// (that map ships in the app shell); these load only with the attachments chunk.
export const ICONS = {
  file: '<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline>',
  "file-text":
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline>',
  film: '<rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"></rect><line x1="7" y1="2" x2="7" y2="22"></line><line x1="17" y1="2" x2="17" y2="22"></line><line x1="2" y1="12" x2="22" y2="12"></line><line x1="2" y1="7" x2="7" y2="7"></line><line x1="2" y1="17" x2="7" y2="17"></line><line x1="17" y1="17" x2="22" y2="17"></line><line x1="17" y1="7" x2="22" y2="7"></line>',
  music: '<path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle>',
  archive: '<polyline points="21 8 21 21 3 21 3 8"></polyline><rect x="1" y="3" width="22" height="5"></rect><line x1="10" y1="12" x2="14" y2="12"></line>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline>',
  play: '<polygon points="5 3 19 12 5 21 5 3"></polygon>',
  pause: '<rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect>',
  square: '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>',
  x: '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>',
  "external-link": '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>',
  "maximize-2":
    '<polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line>',
  "more-horizontal": '<circle cx="12" cy="12" r="1"></circle><circle cx="19" cy="12" r="1"></circle><circle cx="5" cy="12" r="1"></circle>',
  "refresh-cw":
    '<polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>',
  "trash-2":
    '<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line>',
};
export type IconName = keyof typeof ICONS;

export const svg = (name: IconName, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

/** An element with a class (and text). */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A button of a view's own (the caret stays in the field: a press does not take the focus). */
export function plainButton(className: string, text?: string): HTMLButtonElement {
  const b = el("button", className, text);
  b.type = "button";
  b.tabIndex = -1;
  b.addEventListener("mousedown", (e) => e.preventDefault());
  return b;
}

/** A toolbar button with an icon and an accessible name; `run` on click. */
export function button(label: string, icon: IconName, run: () => void): HTMLButtonElement {
  const b = plainButton("att-btn");
  b.setAttribute("aria-label", label);
  b.title = label;
  b.innerHTML = svg(icon);
  b.addEventListener("click", (e) => {
    e.preventDefault();
    run();
  });
  return b;
}

export interface ViewProps {
  node: PMNode;
  editor: Editor;
  getPos: () => number | undefined;
  port: AttachmentsPort | null;
}

/**
 * The base of the attachment node views: the root (`contenteditable=false`, `data-state`), the
 * subscription to the row and the local state, `update` (an attrs change re-renders; another id is
 * refused, so ProseMirror builds a fresh view and no picture or state carries over) and events inside `controls` kept from ProseMirror (the toolbar, the handles).
 */
export abstract class AttachmentView implements NodeView {
  readonly dom: HTMLElement;
  protected node: PMNode;
  protected readonly editor: Editor;
  protected readonly getPos: () => number | undefined;
  protected readonly port: AttachmentsPort | null;
  /** Elements whose events are the view's own, not ProseMirror's. */
  protected readonly controls: HTMLElement[] = [];
  private off: (() => void) | undefined;

  constructor(p: ViewProps, tag: "div" | "span", className: string) {
    this.node = p.node;
    this.editor = p.editor;
    this.getPos = p.getPos;
    this.port = p.port;
    this.dom = el(tag, `att ${className}`);
    this.dom.contentEditable = "false";
  }

  get id(): string {
    return this.node.attrs.id as string;
  }

  get name(): string {
    return this.node.attrs.name as string;
  }

  /** Starts the subscription and draws the first state (subclasses call it last in their constructor). */
  protected start(): void {
    this.off = this.port?.watch(this.id, () => this.draw());
    this.draw();
  }

  /** The row and what a block shows now. */
  protected shown(): { row: Attachment | undefined; s: Shown } {
    const row = this.port?.row(this.id);
    return { row, s: stateOf(row, this.port?.local(this.id)) };
  }

  protected draw(): void {
    const { row, s } = this.shown();
    this.dom.dataset.state = s.state;
    this.render(row, s);
  }

  protected abstract render(row: Attachment | undefined, s: Shown): void;

  /** Another attachment (a re-target, an undo swapping blocks) gets a view of its own: false. */
  update(node: PMNode): boolean {
    if (node.type !== this.node.type || node.attrs.id !== this.node.attrs.id) return false;
    this.node = node;
    this.draw();
    return true;
  }

  stopEvent(e: Event): boolean {
    return this.controls.some((c) => c.contains(e.target as Node));
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.off?.();
  }
}
