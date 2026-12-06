# ADR 0022 — Attachments: inline references, server-owned lifecycle, streamed previews

- **Status:** proposed 2026-11-18 (the owner approved the M5d spec it comes from, including O11, the editor chunk's
  147 KB limit). Amends the [foundation design](../specs/2026-11-11-foundation-design.md) §5.1, §5.2, §10.3 and §15,
  and root `AGENTS.md` invariants 4 and 11.
- **Context:** [M5d attachments spec](../specs/2026-11-18-m5d-attachments-design.md) (§3 decisions, §12);
  [ADR 0001](0001-sync-delta-carries-full-row.md) (full rows), [ADR 0004](0004-command-results.md) (command results),
  [ADR 0007](0007-link-rows-hard-deleted.md) (link rows), [ADR 0011](0011-preferences-and-view-state.md) (`undo:
  false`), [ADR 0016](0016-trash-in-the-store-and-batch-purge.md) (batch purge), [ADR 0017](0017-repeating-tasks-and-occurrences.md)
  (copies of a series); the task-cover branch's ADR 0020 (a stable thumbnail URL).

## Context

The foundation planned attachments as a synced entity with a presigned upload, a 302 to a presigned GET for every
download (thumbnails included), trash membership like any entity, and a quota of 1 GB per user with 25 MB per file.
The owner then decided that pictures and voice notes stand inline in the markdown description, that previews must load
"very fast" and be prefetched to the device, that there is no per-file limit, and that removing a picture from the text
must not destroy it at once. Those decisions do not fit trash batches, a client-driven upload state, or a changing
preview URL.

## Decision

1. **Inline references, server-owned lifecycle.** An attachment is created by the client (UUIDv7) and never changed by
   a client afterwards. The description refers to it as `att:<uuid>` (`![name](att:<id>[?w=n])`, `[name](att:<id>)`).
   Attachments are **not trashable** (like link rows, ADR 0007): each is owned by the task it was added to and kept
   alive by references, which the server records in `attachment_ref` from every saved description (every `att:<uuid>`
   occurrence counts). A purge of the owner task purges its attachments, or re-homes one to a task outside the purge
   that still references it (a done copy of a series keeps its pictures). An attachment unreferenced for 30 days, or
   still `pending` 30 days after creation, is purged by a daily job.
2. **`attachment.create` is no undo step** (a data result with `undo: false`), a new exception to invariant 4: the
   undoable part of adding a picture is the description edit. Attachment rows join invariant 11's hard-delete list
   (their owner's purge, the 30-day job, account deletion).
3. **Server writes and purge cascades.** The server writes an attachment's server fields (`upload_state`, the preview
   fields, dimensions, `referenced`, `task_id`) through `Engine.ApplySystem` — the push path with a system actor and a
   minted mutation id — or as rows a task's `Cascade` returns. `Cascade` and `PurgeSet` return rows **with their own
   op**, so an UPDATE (a re-homing, a reference flip) can ride a purge.
4. **Previews are streamed at a stable URL.** `GET /api/attachments/{id}/preview` streams the client-made preview
   (≤ 1600 px) with `Cache-Control: private, max-age=31536000, immutable`, a fixed allow-listed type, `nosniff` and a
   sandbox CSP; originals keep the foundation's 302 to a 5-minute presigned GET. Amends foundation §10.3 (as ADR 0020
   asks for covers).
5. **Quota.** Per user, default `TP_STORAGE_QUOTA_BYTES` (1 GiB), overridable per user; it counts attachments that are
   referenced or fresh and never referenced, checked on CREATE; no per-file limit beyond the free space and S3's
   5 GiB single PUT. Amends §10.3's 1 GB / 25 MB. The lazy editor chunk's size limit is 147 KB (was 145).
6. **Object deletion is a transactional outbox** (`blob_deletion`), written in the purge's transaction and drained by
   a loop in `cmd/server`, each prefix deleted twice (at once and after two hours, catching a late presigned PUT).
7. **Protocol 4 is required**, on the WebSocket and on the HTTP sync fallback (`X-TP-Protocol`), because an older
   editor drops `att:` targets when it saves.

## Consequences

- Every client re-bootstraps once (a new entity kind) and older tabs reload once (protocol 4).
- Removing a picture from the text frees its quota at once; the bytes stay 30 days for undo, uncounted.
- A server-written field needs `ApplySystem` or a cascade row; a client UPDATE of an attachment is always refused.
- The engine's purge writers honour per-row ops; existing codecs return their rows with the op they always had.
- The first view of each preview passes through the application server (≈ 100–250 KB); prefetch makes it once per
  device.
