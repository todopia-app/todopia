// The attachments controller behind `ctx.attachments` (M5d spec §6.3, §7.1-§7.4, A17-A21, R-S1).
// This file is the shell part: `enabled`, `quota`, thin delegates and a lazy loader. Everything else
// (the reactive local state, ingest, the upload queue, prefetch, `classify`, `markdownFor`, `fits`,
// the CREATE builder, the device store, the HTTP client, the preview maker) is
// `attachments-effects.ts` with `lib/blob`, one lazy chunk, `attachments-effects` (the shell rule).
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import type { NewAttachment } from "./attachment-create";
import type {
  AttachmentsEngine,
  AttachmentsEnv,
  Effects,
  EffectsOptions,
  FailReason,
  IngestResult,
  LocalAttachment,
  Rendition,
} from "./attachments-effects";

export type { AttachmentsEngine, AttachmentsEnv, FailReason, IngestResult, LocalAttachment, Rendition };
export type AttachmentsOptions = EffectsOptions;

export interface Attachments {
  /** The server stores attachments (`Me.attachments`, cached for offline starts; A35). */
  readonly enabled: boolean;
  /** The user's storage quota in bytes (`Me.storageQuota`, cached). */
  readonly quota: number;
  /**
   * Files on this device that have not uploaded yet (sign-out warns, A17), once the device store has
   * been read: loads the effects first (0 when they cannot load).
   */
  pendingUploads(): Promise<number>;
  /** Reactive once the effects are loaded (undefined before): what a block shows of an attachment this device uploads; `ready` once its row is. */
  local(id: string): LocalAttachment | undefined;
  /** An object URL of a stored rendition (a ready preview is fetched and stored first); LRU of 200. Loads the effects. */
  url(id: string, r: Rendition): Promise<string | undefined>;
  /**
   * A pasted, dropped, picked or recorded file: the CREATE at once (`attachment.create`), the
   * original stored, the upload queued. Synchronous; needs the effects loaded (`load()`): throws before.
   */
  ingest(o: { taskId: string; file: File; durationMs?: number; waveform?: Uint8Array }): IngestResult;
  /**
   * The CREATE mutation of a new attachment, for `attachment.create`'s run (built in the lazy chunk,
   * R-S1); needs the effects loaded, which `ingest`, the command's only caller, guarantees.
   */
  mutation(n: NewAttachment): Mutation;
  /** Retries a failed upload that can be retried (`device-full`, `network`), or wakes the queue. Loads the effects. */
  retry(id: string): void;
  /** Loads the effects (once; false when the chunk did not load: the next call retries). */
  load(): Promise<boolean>;
  /**
   * Runs the queue and the prefetch once attachments are on (`Shell`, when idle): at once, or when
   * `enabled` turns true later (a cache from before M5d reads false until the deferred `me()`
   * answers, often after idle; the server turning them on mid-session). Off, the chunk is not loaded.
   */
  start(): void;
  /** The page or the session goes: uploads in flight stop (another tab with the lock resumes them). */
  dispose(): void;
}

/**
 * The controller behind `ctx.attachments` (`Shell` creates one per engine). Kept small, it is in the
 * shell: no state of its own (the reactive local state lives in the effects, so this file imports
 * nothing new from the shell's shared chunk); before the effects load, `local` is undefined (`start`
 * loads them when idle; a caller that renders `local` loads first, and `pendingUploads` loads them).
 */
export function createAttachments(options: AttachmentsOptions): Attachments {
  let fx: Effects | undefined;
  let loading: Promise<boolean> | undefined;
  let gone = false;
  let stopWatch: (() => void) | undefined;
  const load = () =>
    (loading ??= import("./attachments-effects").then(
      (m) => {
        fx = m.createEffects(options);
        if (gone) fx.dispose();
        return true;
      },
      () => (loading = undefined), // offline before the chunk loaded: the next call retries
    ).then(Boolean));
  const later = (f: (fx: Effects) => void) => void load().then((ok) => ok && f(fx!));
  return {
    get enabled() {
      return options.enabled();
    },
    get quota() {
      return options.quota();
    },
    pendingUploads: () => load().then((ok) => (ok ? fx!.pendingUploads() : 0)),
    local: (id) => fx?.local(id),
    url: (id, r) => load().then((ok) => (ok ? fx!.url(id, r) : undefined)),
    ingest: (o) => fx!.ingest(o), // before `load()`: a TypeError
    mutation: (n) => fx!.mutation(n),
    retry: (id) => later((f) => f.retry(id)),
    load,
    start() {
      if (stopWatch || gone) return;
      stopWatch = $effect.root(() => {
        $effect(() => {
          if (options.enabled()) later((f) => f.start()); // `f.start` runs once
        });
      });
    },
    dispose() {
      gone = true;
      stopWatch?.();
      fx?.dispose();
    },
  };
}
