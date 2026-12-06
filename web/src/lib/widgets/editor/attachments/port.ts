import type { ImageSize } from "../../../commands";
import type { Attachment } from "../../../core/pb/todopia/sync/v1/entities_pb";
import type { IngestResult, LocalAttachment, Rendition } from "../../../model/attachments.svelte";

// The attachments port (M5d spec A28): what the description's attachment nodes, paste and drop and
// the `/` items need from the app, built by `app/TaskEditorHost.svelte` from `ctx.attachments`, the
// engine and the open editor's task, and handed `TaskEditor` → `MarkdownEditor` → the extensions.
// Types only: the editor chunk imports this file with `import type`.

export type { ImageSize };

/**
 * Where dropped or pasted files go (A26): the caret, the end of the description, a drop point, or a
 * document position (the recorder's: an empty paragraph there is replaced by the block).
 */
export type Where = "caret" | "end" | { x: number; y: number } | { pos: number };

/** What `ingest` takes besides the file: a voice note's length and peaks, and the task (default: the open editor's). */
export interface IngestExtra {
  durationMs: number;
  waveform: Uint8Array;
  taskId?: string;
}

export interface AttachmentsPort {
  /** The server stores attachments (A35); off, no way in is offered, existing references still render. */
  enabled(): boolean;
  /** Reactive (through `watch`): the row, a local CREATE included. */
  row(id: string): Attachment | undefined;
  /** What this device knows of its own upload; undefined until `load()` has resolved. */
  local(id: string): LocalAttachment | undefined;
  /** Every row (the quota notice's estimate). */
  rows(): Iterable<Attachment>;
  /** The user's quota in bytes. */
  quota(): number;
  /** Loads the controller's effects (`local`, `ingest`): false when they did not load. */
  load(): Promise<boolean>;
  /**
   * Calls `cb` whenever the row or the local state of `id` changes (also once soon after the call,
   * and again once the effects have loaded); returns the unsubscribe.
   */
  watch(id: string, cb: () => void): () => void;
  /** An object URL of a stored or fetched rendition. */
  url(id: string, r: Rendition): Promise<string | undefined>;
  /** The CREATE and the upload of a file for the open editor's task (or `extra.taskId`); needs `load()` first. */
  ingest(file: File, extra?: IngestExtra): IngestResult;
  /** The open editor's task, undefined while none is open (the recorder remembers it: the editor may close first). */
  task(): string | undefined;
  /**
   * Appends a reference to a task's description (a voice note kept after its editor closed); false
   * when it could not (the task gone or trashed, its description full): the recorder says so.
   */
  append(taskId: string, markdown: string): boolean;
  /** An error notice (the app's toast). */
  notify(message: string): void;
  /** The system file picker; `[]` when cancelled. */
  pickFiles(accept: "image" | "any"): Promise<File[]>;
  /** Retries a failed upload. */
  retry(id: string): void;
  /** The editor's selected image block changed (`null`: none): `attachment.setSize` acts on it. */
  selectImage(image: { setSize(size: ImageSize): void } | null): void;
  /** The editor's selected attachment block (an image, a voice note or a file; `null`: none): `attachment.open` and `.download` act on it. */
  selectAttachment(a: { id: string; open(): void; download(): void } | null): void;
}
