# M5d — Attachments Design

- **Status:** written by the agent on 2026-11-18 from the owner's brainstorm of the same day (decisions O1–O12 are
  binding) and revised after a builder check (an independent reader planning from it; 25 points, all settled here).
  **Approved by the owner on 2026-11-18** ("everything else is good", adding O12, resizable images). Every [agent]
  decision is in §3.3 with its reason and its cost if wrong.
- **Built** 2026-11-18 – 2026-11-19 on `m5d/attachments` ([plan + as-built deviations](../plans/2026-11-18-m5d-attachments.md#as-built-deviations), [ADR 0022](../adr/0022-attachments.md)).
- **Parents:** [foundation design](2026-11-11-foundation-design.md) §2.3 (attachments on a task), §4.1 (`platform/blob`,
  `planner` attachment), §5.1 (`attachment`, `storage_usage`), §5.2 (trash purges files), §7.3 (paste / drop / record,
  client thumbnails), §10.1 (`aws-sdk-go-v2/service/s3`), §10.3 (presign, quota, offline), §10.5 (quotas), §12.1
  (budgets), §15 (R2 presign + CORS). **Primary input:** the owner's brainstorm of 2026-11-18 (§3.1) and the
  [M5 brainstorm decisions](2026-11-16-m5-remaining-features-decisions.md) §1 (M5d last; a local S3 stand-in).
  Builds on M2c (the description editor, [ADR 0008](../adr/0008-undo-coalescing.md),
  [ADR 0010](../adr/0010-engine-hide-hook.md)), M4b ([ADR 0014](../adr/0014-device-archive.md)), M5a
  ([ADR 0016](../adr/0016-trash-in-the-store-and-batch-purge.md)), M5b
  ([ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md), copies of a series) and M5c (the queue pattern,
  protocol 3). Takes up what the [task cover spec](2026-11-17-task-cover-design.md) A24–A28 asks of M5d (that
  branch's ADR 0020; §3.3 A30). Adds **ADR 0022** (§12).
- **Development is local-only.** Nothing here provisions R2 or deploys; the R2 bucket, its keys and its CORS rule are
  deploy-time items (§13).

Legend: **[owner]** decided by the owner (binding); **[owner ok]** the agent's proposal, played back to the owner,
who moved on without objecting (binding unless the owner says otherwise in the review); **[agent]** decided by the
agent (§3.3); **[finding]** a fact checked in the code on `main` (`7168107`).

---

## 1. Intent

A task's description can hold pictures, voice notes and files, **inline in the text**, as in Notion or Linear. Paste
a screenshot (`⌘V`) or drop a photo into the description and it appears at once, before any upload; record a voice
note with `/voice` and a player takes its place; drop a PDF and a file card appears. Pictures show as light, sharp
previews made on your device; a click opens the original in a full-screen viewer. Everything works offline: what you
add uploads when the network is back, and every picture you have already seen — or that the app fetched in the
background — opens instantly with no network at all. Each person has 1 GB.

**Goals**

- Images, voice notes and other files embedded in the markdown description; one storage path, one quota, one purge.
- **Speed (owner):** an added picture paints immediately from the local file; previews (≤ 1600 px WebP) are made on the
  client, cached forever by the browser and prefetched in the background into the device, so opening any task paints
  its pictures from the device; the original loads only in the viewer.
- Local-first: the attachment is a synced entity like a task; its bytes wait on the device and upload when online.
- Private by industry standard: files are reachable only through the signed-in session or a 5-minute signed link.
- Tests at every level (owner): Go unit and integration against a real S3 stand-in, Vitest, browser tests, e2e.

**Non-goals (v1)**

- End-to-end encryption (O3), transcription of voice notes (O2), billing or paid storage (O7).
- Attachments outside the description (a separate list), on calendar cards, or dropped onto a task row / card.
- Video previews or players (a video is a file card), HEIC previews where the browser cannot decode HEIC, editing
  images, renaming files, resumable (multipart) uploads, sharing a file by link.
- The task cover (its own spec); M5d only provides what it needs (A30).

**Anti-goals** (failure even if it works): a picture that waits for the network before it shows on the device that
added it; text that jumps while pictures load; a 4 MB photo downloaded every time a task opens; the shell budget
blown; a file reachable without the session; a description that silently loses a reference.

---

## 2. Findings [finding]

- **F1 Nothing exists.** No `platform/blob`, no `attachment` table, proto message, codec or client store; no S3 client
  in `go.mod`. The foundation's `storage_usage` table and the 50 000-task soft cap (§10.5) are not implemented.
- **F2 Adding an entity kind** (as `tag`, `task_tag`, `user_settings` were): `EntityKind` 6, a `message Attachment`
  (the engine matches the oneof arm by name: `engine/apply.go` `armMatches`), arm 15 in `Mutation.patch` and
  `Change.row`, `Snapshot.attachments = 8`; a migration (next free **00018**: 00014 is the task-cover branch's); sqlc
  queries `db/queries/attachment.sql`; a pure `planner/attachment`; a codec `sync/entity/attachment.go` implementing
  `Entity` (`Load, Merge, SetTrash, Validate, Cascade, Write, Encode, Restore`) with `maskRules`, registered in
  `entity.Default()` (which takes no options today); the bootstrap in `engine/read.go`; `simclient_test`'s kind
  switches. On the web: `KINDS` (`sync/rebase.ts`), the engine's stores / `#changed` / `SNAPSHOT_ROWS`, `invert.ts`;
  a new kind changes `KNOWN_KINDS`, so every client re-bootstraps once.
- **F3 Cascade and purge.** `Entity.Cascade(ctx, tx, ws, prev, next, op)` sees the previous and the next row and
  returns extra rows. **Every row a purge cascade or `PurgeSet` returns is written as a hard delete**
  (`apply.go:306, 344`, `trash.go:118`): an UPDATE cannot ride a purge today. PURGE changes carry no row and **no hook
  runs after the commit**, so an object key must be captured inside the transaction; there is no outbox
  (`reminder_queue` + `pg_notify` is the nearest pattern). The one server-originated write path is `purgeBatches`
  (`engine/trash.go`): lock, `emit`, hooks, publish, with a minted UUIDv7 client mutation id.
- **F4 Account deletion** (`identity/account/manage.go` `deleteAccount`) deletes each owned workspace's rows explicitly,
  kind by kind. `identity` is layer 2.
- **F5 Protocol** 3, minimum 2 (`sync/protocol`, `web/src/lib/sync/transport.ts`). The HTTP sync requests carry no
  version (M5b C4, open).
- **F6 The editor** is `@tiptap/markdown` 3.33 with its own `Marked` instance; extensions are listed one by one;
  custom nodes override `renderMarkdown`. There is **no image extension and no paste / drop handling**, and
  `Link.configure({openOnClick: false, autolink: true})` refuses unknown schemes, so today `![x](att:…)` and
  `[x](att:…)` lose their target on the next save. The GFM tables are a lazy chunk spread into the extension list,
  gated by `hasTable(md)` (the stored text is shown read-only until the chunk arrives) and switched on by
  `withTables` — the pattern attachments follow. **The editor chunk is 144.8 of 145 KB.** `MarkdownEditor` takes
  `{doc, markdown, placeholder, label, onupdate, onblur}`. The description is saved 1 s after the last keystroke, on
  blur and on hide (ADR 0010), as `task.setDescription` (coalesced per editor session), at most 100 KB.
- **F7 IndexedDB** `todopia` v2 is owned by `sync/persistence.ts` (`entities`, `outbox`, `meta`, `archive`);
  sign-out deletes it. Web layers of rank 2 (`sync`, `auth`, `ui`, `push`) may not import each other. The service
  worker (`src/sw/`, scope `/app/`) has no fetch handler; nothing uses the Cache API. `model/notifications-effects.ts`
  is the pattern for a model-level controller loaded by dynamic import.
- **F8 HTTP clients** (`lib/push/client.ts`, `lib/auth/client.ts`) take an injectable `fetch` and return result codes.
  Server JSON endpoints follow `api/pushapi` (`session.Require`, an Origin check on writes, `ratelimit.Rule`,
  `{"error": code}` with `no-store`). The account endpoint is `GET /api/auth/me`.
- **F9 CSP** (`deploy/Caddyfile`): `default-src 'self'; connect-src 'self' wss://todopia.app; …`; no `img-src`,
  `media-src` or R2 host. The task-cover branch adds `img-src 'self' https://images.unsplash.com blob: data:`. Dev and
  e2e run without Caddy, so the CSP is checked only by `deploy/test-caddy.sh`.
- **F10 Local S3: MinIO is gone.** MinIO's community edition stopped publishing images in autumn 2025 and its
  repository was archived in February 2026; `docker pull minio/minio` fails. Maintained S3-compatible servers for
  local use: SeaweedFS, Garage, RustFS.
- **F11 R2** (Cloudflare docs, 2026-11): free 10 GB-month storage, 1 M class A and 10 M class B operations a month,
  egress free; then $0.015 / GB-month. SigV4 presigned URLs and `PutBucketCors` are supported; a bucket can be bound
  to the EU jurisdiction (`<account>.eu.r2.cloudflarestorage.com`) at no extra cost. A single PUT takes up to 5 GiB.
- **F12 Budgets.** Shell 151.29 of 160 KB gz; the settings chunk limit 7 KB (the plan measures its headroom); the
  palette 7.79 of 8.

---

## 3. Decisions

### 3.1 The owner's decisions [owner] (brainstorm 2026-11-18, binding)

| # | Decision |
|---|---|
| O1 | **Pictures stand inline in the description text.** Previews are compressed and load very fast; a click opens the picture at full size. "Everything must be very fast." |
| O2 | **Voice notes are inline in the description too**; record and listen only — **no transcription**. |
| O3 | **Privacy as the industry does it** (TickTick, Notion): the provider encrypts at rest, access only through the account; **no end-to-end encryption**. |
| O4 | **Storage: Cloudflare R2**, the cheapest. The legal documents (Terms of Service, Privacy Policy) must cover it (they do not exist yet: M6, §13). |
| O5 | **1 GB per user.** The owner's own account gets **10 GB** (set by a server command; the address is never written into the repository). |
| O6 | **No per-file limit**: any file that fits in the free space. |
| O7 | **No billing now.** Free at first; paid limits (storage, task counts) later, from analytics. The per-user quota is the seam. |
| O8 | **Approach A** (§3.4): direct upload to R2 by presigned URL; previews streamed by our server with an immutable cache; **all previews prefetched in the background** into the device; the original by a short-lived R2 link on click. |
| O9 | **Everything covered by tests.** |
| O10 | Development stays local with an S3-compatible stand-in in docker compose (the brief said MinIO: F10, A29). |
| O11 | **The lazy editor chunk's limit rises from 145 to 147 KB gz** for the attachment hooks (option A; automatic link detection stays). |
| O12 | **Pictures in the description can be made smaller or larger**: by dragging with the mouse, and from the picture's "⋯" menu (for phones), with items such as minimize / maximize (spec review, 2026-11-18). |

### 3.2 Accepted proposals [owner ok]

Played back to the owner on 2026-11-18; the owner answered the next question without objecting.

| # | Decision | Where |
|---|---|---|
| K1 | **Every attachment is inline**: images as image blocks, voice notes as a player (▶, duration, waveform), other files as a card (icon, name, size; a click opens or downloads). | §8.2 |
| K2 | **Ways in:** paste (`⌘V` of a screenshot or files), drop onto the description, `/image`, `/voice`, `/file` (`/voice` puts a recorder at the caret; on stop it becomes the player). | §8.1 |
| K3 | **The description stays plain markdown** holding a reference (`![name](att:<id>)`); the file lives apart. | §4.2 |
| K4 | **Previews made on the device** before upload (WebP, wide enough for the full editor on a Retina screen); the picture shows at once from the local file; the original is stored unchanged and fetched only in the viewer. | §6.2 |
| K5 | **Removing a picture from the text does not delete the file at once** (undo brings it back); a file no description references is purged by the server after 30 days; **a task's files go when the task is purged**. | §5.6 |
| K6 | **Display:** full text width, a capped height (resizing added by O12, A39); the block keeps its size while the preview loads. **Viewer:** a click opens the original full screen, `←` / `→` walk the task's pictures, `Esc` closes; the preview shows while the original loads. | §8.2, §8.3 |
| K7 | **Video is a file card in v1; HEIC** becomes a card where the browser cannot decode it. | §6.2 |
| K8 | **A paperclip on a sidebar row** whose task has attachments; none on calendar cards. | §8.5 |
| K9 | **Storage used / 1 GB in settings**; a clear message when a file does not fit. | §8.6 |
| K10 | **A copy of a repeating task refers to the same files** (no duplication). | §5.6 |
| K11 | **Offline:** the file shows at once and uploads by itself when online; an upload indicator meanwhile. | §6.3 |
| K12 | **The quota checks only new uploads; files are never deleted for being over a quota** (the honest path to a future smaller free tier). | §5.5 |

### 3.3 Agent decisions [agent]

**Data and lifecycle**

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| A1 | **One synced entity `attachment`**, created by the client (UUIDv7) in the same frame as the inserted block, carrying what is known at once (name, mime, size, kind, owner task; a voice note's duration and waveform). **Everything after that is written by the server**: `preview_mime`, `preview_bytes`, `width`, `height` (sent with `complete`, A11), `upload_state`, `referenced`, `task_id` on re-homing, purge. Clients send only CREATE. | A CREATE that waited for the preview could lose the race with the description save or a closing tab and leave a reference with no row; immutable client rows make conflicts impossible | A later rename or alt text adds client UPDATE fields (additive mask) |
| A2 | **Attachments are not trashable** (no `deleted_at` / `trash_batch_id`, like `task_tag`, ADR 0007). Their life follows their **owner task** (`task_id`, the task it was added to; FK `ON DELETE RESTRICT`, so a missed path fails loudly) and **references** (A3). Trashing a task touches nothing; restoring needs nothing; purging the task purges or re-homes them (A8). | A trashed task still shows its pictures in the trash and after a restore; no batch membership to keep in sync | A trashable single file would add the trash fields additively |
| A3 | **References live in the server's `attachment_ref (workspace_id, task_id, attachment_id)`**, kept by the task codec's `Cascade` on CREATE and on UPDATE when `description_md` changed (it has `prev` and `next`): diff the stored rows against `Refs(next)`, skipping when both are empty. **Every `att:<uuid>` occurrence counts**, code spans included (over-counting only keeps a file alive). A reference may name an attachment whose CREATE has not arrived (no FK on `attachment_id`); a reference to another workspace's id never counts. When an attachment loses its last reference, the same apply sets `unreferenced_since` and `referenced = false` and **emits an attachment UPDATE**; gaining one clears both. A new attachment starts referenced iff a reference to it already exists, else `unreferenced_since = created_at`. | Makes the quota (A6), the 30-day purge (A7), re-homing (A8) and the client's estimate (`referenced` on the row) exact and cheap, without scanning descriptions in a job or parsing markdown in two languages | One indexed read per description save of a task that has or gains references; an extra change per reference flip |
| A4 | **Markdown form:** an image `![<name>](att:<id>)`; a voice note or file `[<name>](att:<id>)`. Written by the app on a line of its own (a block node). A reference found elsewhere (inside a paragraph, from another tool) is kept: an inline image becomes an inline image chip, an inline link stays a link with its `att:` target (`Link` allows the `att` protocol), and both serialise back unchanged. The node's kind comes from the row; a missing row draws a neutral "Attachment" chip. Names are markdown-escaped. | Plain markdown other tools show as a link or broken image; no text is ever lost | None |
| A5 | **No per-file limit (O6) except the free space and S3's single-PUT ceiling of 5 GiB** (only a 10 GB account can reach it; refused with a clear message). One PUT per file; a failed upload restarts from zero; multipart is a seam. | O6; one request is the simplest correct upload | A large file on a bad network re-uploads from the start (the owner was told) |
| A6 | **Usage = the sum of `size_bytes + preview_bytes` over the user's attachments with `referenced` or still fresh and never referenced** (`unreferenced_since IS NULL OR (unreferenced_since = created_at AND created_at > now − 1 day)`). The CREATE is checked against `size_bytes` in the apply transaction (`QUOTA_EXCEEDED`); `complete` adds the preview bytes without rejecting (a preview is ≤ a few hundred KB). Default quota `TP_STORAGE_QUOTA_BYTES` (1 GiB) reaches the codec through `entity.Default(entity.Options{…})`; `users.storage_quota_bytes` overrides it per user (`worker storage-quota`). The client's estimate applies the same rule to its rows (they carry `referenced`), with the quota from `/api/auth/me` cached in the store's meta. | Removing a picture from the text frees its space at once; a paste that is undone before the description saves frees it too; one number changes for future tiers (O7) | The 30-day grace costs storage counted against no one (bounded by upload volume); a quota can be overshot by one preview |
| A7 | **Unreferenced for 30 days → purged** by a daily `worker attachment-gc` (systemd timer, like `trash-purge`), which also purges rows still `pending` 30 days after creation. | K5; matches `trash-purge` | A device offline for 30 days with an unuploaded file loses it (its block shows "Upload failed") |
| A8 | **Purging a task purges its attachments — unless a task outside the purge (live, or trashed in another batch) references one, which is then re-homed** (`task_id` set to that task, an UPDATE) instead. Attachments owned by surviving tasks whose last reference was in the purged tasks get `referenced = false` (UPDATE). **This needs an engine change:** `Cascade` and `PurgeSet` return rows with their own op, so an UPDATE can ride a purge (ADR 0022). | K10: a done copy of a series refers to the series' files; deleting the series must not blank its history | A re-homed file is now purged with its new owner |
| A9 | **Object keys are derived, not synced:** `ws/<workspace_id>/<attachment_id>/o` (original) and `…/p` (preview). | Clients never need keys; account deletion deletes by prefix | None |
| A10 | **Object deletion is an outbox:** `blob_deletion (prefix, not_before, attempts, last_error)` written in the purge's (or the account deletion's) transaction, drained by a loop in `cmd/server` (`LISTEN tp_blobs`, a 10-minute tick). Each prefix is deleted **twice**: at once and again after `not_before = enqueued + 2 h` (a presigned PUT stays valid 1 h, so a late upload is caught). A presign or complete for an attachment that no longer exists enqueues its prefix once more. | F3; an outbox never deletes a file whose purge rolled back and never forgets one whose purge committed; the second pass closes the late-PUT hole | A delete that keeps failing stays queued (logged) |
| A11 | **`complete` makes an attachment ready:** `POST /api/attachments/{id}/complete {preview_mime, width, height}` → HEAD both objects outside any transaction (sizes must match the row and the presigned preview size) → `Engine.ApplySystem` writes `upload_state = ready`, the preview fields and the dimensions. `ApplySystem` is modelled on `purgeBatches`: the workspace lock, a system actor in the context (only it may write server fields; `Validate` refuses them from clients), `emit`, hooks, publish, a minted UUIDv7 mutation id. The GC uses it for its purges. | A client cannot be trusted to say "uploaded"; network I/O stays out of the workspace lock; one server write path | None |
| A12 | **Presign** `POST /api/attachments/{id}/presign {preview: {mime, size} \| null}` → the row exists in a workspace of the session's user and is `pending`; returns a PUT URL per rendition signing `Content-Type` and `Content-Length` (the row's size; the preview's from the body, ≤ 32 MB, an allowed mime), valid 1 h. `headers` lists only `Content-Type` (browsers set the length). The quota was checked at CREATE. | One quota authority; signed headers make the sizes binding | An upload running over an hour re-presigns on its 403 |

**Client, device and speed**

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| A13 | **Previews: one rendition**, the longer side ≤ 1600 px (no upscaling), WebP at quality 0.82 where the browser encodes WebP, else JPEG 0.85. Made in a Web Worker (`createImageBitmap` + `OffscreenCanvas`) where available, else on the main thread in slices. EXIF orientation applied; metadata dropped from the preview (the original is stored as uploaded). | 1600 px covers the full editor (≈ 760 css px) at 2×; WebP ≈ 100–250 KB for screenshots; Safari may not encode WebP | A wider editor later wants a larger rendition (a second key, additive) |
| A14 | **What gets a preview:** decodable raster images (`png`, `jpeg`, `webp`, `gif` first frame, `avif`, `bmp`; HEIC only where decodable) up to 100 megapixels. An original in the preview allow-list (`webp`, `jpeg`, `png`, `gif`, `avif`) that is ≤ 1600 px and ≤ 300 KB **is its own preview** (`preview_bytes = 0`; the preview URL serves the original). GIFs animate in the viewer only. **SVG is a file card.** A decode failure or > 100 MP → file card. | Small screenshots gain nothing from re-encoding; huge images could exhaust memory; SVG can carry script | A GIF animates only in the viewer |
| A15 | **The preview endpoint streams through the Go server:** `GET /api/attachments/{id}/preview` → the bytes with the row's `preview_mime` (allow-list), `Cache-Control: private, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Content-Disposition: inline`. 404 and every 302 carry `no-store`. Sign-out answers with `Clear-Site-Data: "cache"` (immutable previews do not outlive the session on a shared computer). Amends foundation §10.3 (302 for previews), as cover A26 / ADR 0020 asks. | A stable URL lets the HTTP cache work (O8); a fixed type and sandbox stop a hostile "preview" from running on our origin | ≈ 100–250 KB per first view through the CX23 (prefetch makes it once per device) |
| A16 | **Originals by a short-lived link:** `GET /api/attachments/{id}/original[?download=1]` → 302 to a presigned GET (5 min) on the R2 origin with `response-content-type` from the row and `response-content-disposition` (`inline` for image / audio / video / PDF, else or with `download=1` `attachment`; the file name RFC 5987-encoded). Mime syntax is validated at CREATE; an empty `File.type` is sent as `application/octet-stream`. | The foundation's path; a foreign origin cannot reach our cookies | A link copied out of the viewer works for 5 minutes |
| A17 | **The device store is its own IndexedDB database `todopia-blobs`**, owned by `lib/blob`: store `bytes` (key `[attachmentId, rendition]`, rendition `o` / `p`, with `mime`, `addedAt`, `lastUsedAt`) and store `local` (per attachment created on this device: `state` = `preparing` / `uploading` / `failed`, `reason`, `progress`). Holds the uploader's original and preview until `ready` (then the original is dropped, the preview kept), every prefetched preview and voice note. Sign-out deletes it with the main database and **warns first if uploads are pending** ("2 files have not uploaded yet"). | `sync/persistence.ts` owns `todopia` and rank-2 layers cannot reach each other; a second database has its own versions and cannot block the main one | None |
| A18 | **Background prefetch:** when idle and online, fetch the preview of every `ready` image attachment and the original of every voice note ≤ 5 MB that a task **in the store** references (archived tasks: on demand), newest first, two at a time, pausing while hidden or offline. A purged attachment's bytes are evicted. | O8: any task opens with its pictures painted from the device, even offline | A first sign-in on a new device downloads the previews in the background |
| A19 | **Prefetch stops** when `navigator.storage.estimate()` reports less than the larger of 10 % or 500 MB free; LRU eviction by `lastUsedAt` is a seam. An IndexedDB `QuotaExceededError` while storing a new original: online → upload straight from the in-memory `File`; offline → the block fails with "Not enough space on this device to keep the file until you are online". | No surprise when a device fills up | A full device fetches on demand only |
| A20 | **One uploader per device:** the queue runs under a Web Lock (`navigator.locks`, `tp-blobs`). "Acked" means **a server-confirmed row exists in the store** (the engine exposes `isConfirmed(kind, id)`), so the uploading tab need not be the creating tab. | Outboxes are per tab; the store is shared through deltas | None |
| A21 | **Upload sequence** per local attachment: wait until confirmed (A20) and, for an image, until its preview exists (regenerated from the stored original after a reload) → presign → PUT original and preview (`XMLHttpRequest`, for progress) → complete → drop the original. Retries back off 1 s → 5 min; a 429 waits `Retry-After`; a 403 re-presigns; a presign / complete 404 (purged) marks it failed and evicts; a rejected CREATE (`QUOTA_EXCEEDED`, `INVALID`) is recorded in `local` with its reason, so the block shows "Not enough space" across reloads. On start, the queue reconciles: `bytes` / `local` entries with no row and no pending CREATE are dropped, purged rows' bytes evicted. | Presign needs the row; `fetch` has no upload progress; failures stay explainable | None |
| A22 | **`attachment.create` is no undo step** (a data result with `undo: false`): the undoable part of adding a picture is the description edit; undoing it removes the reference, the row becomes unreferenced (space freed, A6) and is purged by A7 unless referenced again. A new exception to invariant 4 → ADR 0022. | Undoing a CREATE would hard-delete a row whose bytes may be uploading; the reference model makes the row harmless | None |
| A23 | **Protocol version 4, minimum 4.** A version-3 tab gets `UpgradeRequired` and reloads. **HTTP sync requests send `X-TP-Protocol: 4`**; a missing or lower header gets 426 `{"error": "upgrade_required", "min": 4}`, and the client reacts as to `UpgradeRequired` (closes M5b C4). | A v3 editor drops `att:` targets on save (F6) and would erase pictures | Old tabs reload once after the deploy |
| A24 | **All attachment rows of a workspace are in the bootstrap** (not archived with their task); prefetch covers store tasks only (A18). | Rows are ≈ 200 bytes; the estimate, the paperclip and an archived task's admission need them | None |
| A25 | **Voice notes:** `MediaRecorder` with the first supported of `audio/webm;codecs=opus`, `audio/mp4;codecs=mp4a.40.2`, `audio/mp4`, at 32 kbit/s (≈ 0.25 MB a minute); no length limit beyond the free space; a timer, a level meter, Stop (`Enter`), Cancel (`Esc`); 48 waveform peaks measured while recording and stored on the row. The player: play / pause, seek on the waveform, time, speed 1× / 1.5× / 2×. | Opus where available, AAC on Safari; the stored waveform paints before the audio loads | A WebM / Opus note needs Safari ≥ 17 (checked in WebKit) |
| A26 | **Where a paste or drop lands:** in the description at the caret or drop point; files pasted or dropped while the title or a chip has focus, or before the description editor has mounted, go to the end of the description (held until it mounts). Many files at once insert in order. No limit on how many. | One rule, no lost files | None |
| A27 | **Display sizes:** by default (no size set, A39) an image block is the text width, its height capped at 320 px in the compact editor and 560 px in the full one; `aspect-ratio` from the row (or the local probe, orientation applied) reserves the box; a remote pending image without dimensions shows a 16 : 9 box. | No layout shift on the device that added it; compact stays compact | A remote pending image's box may change once when it becomes ready |
| A39 | **Image size (O12) is stored in the reference as a width in per cent of the text column:** `![name](att:<id>?w=60)` (`w` an integer 20–100; absent = the default display of A27). With a size the aspect ratio is kept and the only height cap is 80 % of the viewport. **Drag:** a selected image shows handles on its left and right edges (mouse and pen); dragging either one resizes it, start-aligned, snapping to 5 % steps; the width changes live through CSS and the text changes once on release (one editor undo step). **Menu** (the image toolbar's "⋯", the only way on screens below 768 px, where the handles are hidden): "Small" (`w=33`), "Medium" (`w=66`), "Full width" (`w=100`), "Default size" (removes `w`). Also commands for `⌘K` while an image block is selected: `attachment.setSize {size}`, "Image size: Small / Medium / Full width / Default". The reference scan (A3) ignores the suffix. | Per cent fits the same picture to the compact editor, the full editor and a phone with one stored value; a URL suffix keeps plain markdown that other tools still read as an image; presets make it usable by touch | A picture sized on a wide screen is proportionally smaller in the compact editor (by design) |
| A28 | **Code placement and chunks.** The attachments UI (TipTap nodes and their views, the recorder, the player, the viewer) is one lazy chunk **`attachments`**, spread into the editor like the tables (`hasAttachment(md)` gate, `withAttachments` rebuild), loaded whenever a description contains `att:` (even with attachments off, so no text is lost) or on the first paste / drop / slash item, preloaded when idle. A small capture-phase paste / drop handler in `TaskEditor` (the task-editor chunk) grabs the files synchronously and hands them over. The queue controller (`model/attachments-effects.ts`) is loaded by dynamic import when idle after start, like `model/notifications-effects.ts`; `lib/blob` (rank 2) holds the device store, the HTTP client and the preview code. One **attachments port** goes `TaskEditor` → `MarkdownEditor` → the extension options: rows (reactive), local state and progress, `url(id, rendition)`, the commands, the viewer. Node views are plain DOM, as the table node view. | F6 / F7 / F12: the editor chunk is full, the shell has ≈ 8.7 KB, rank 2 cannot import the engine | — |
| A29 | **Local S3 stand-in: SeaweedFS** (`chrislusf/seaweedfs`, a pinned release, `weed server -s3` with an identity config) in docker compose (dev), the Go integration tests (testcontainers) and the e2e harness (a free port per run; the e2e ports are shared across worktrees). The plan's first task checks presigned PUT with signed headers, HEAD, ranged GET, prefix delete and bucket CORS; if it fails one, the pinned last MinIO image from `quay.io/minio/minio` takes its place (unmaintained, dev-only). | F10; maintained, Apache-licensed | One task's worth of swap |
| A30 | **For the task cover:** M5d stores no 640 px thumbnail and no `/thumb` route; the cover uses `/preview` (stable, immutable — what cover A26 asked for) or makes its own. **When the cover lands, an `UPLOAD` cover's `ref` counts as a reference** in A3 (the cover spec adopts this). | No speculative rendition; the reference model covers the cover | The cover feature adds one rule to the reference scan |
| A31 | **Dev credentials for the stand-in are fixed, non-secret values** in `docker-compose.yml` and the dev defaults (like the Postgres password); real R2 keys only in gitignored `server/.env.local` and the host's `prod.env`. | They open nothing outside the developer's machine | None |
| A32 | **R2 verification (foundation §15):** M5d verifies the whole path against the stand-in and adds `worker blob-setup` (creates the bucket in dev; applies the CORS rule — PUT, GET, HEAD with `Content-Type`, from `TP_BLOB_CORS_ORIGINS`, which defaults to `TP_PUBLIC_ORIGIN` and in dev lists `localhost` / `127.0.0.1` on 5173, 4173, 4174) and `worker blob-check` (presigned PUT with signed headers, a CORS preflight from the app origin, HEAD, presigned GET, prefix delete). `make dev` and the e2e harness run `blob-setup`. Running `blob-check` against a real R2 bucket is a deploy checklist item. | No R2 account yet; one command makes the real check | If R2 differs from the stand-in, the fix lands at deploy time |
| A33 | **Commands (invariant 2):** `task.attachFile` ("Attach file…"), `task.recordVoice` ("Record voice note") on the open editor's task (palette and slash items); `attachment.open`, `attachment.download`, `attachment.retry`. Removing an attachment is a text edit (a block's "Remove" item, `⌫`). `QUOTA_EXCEEDED` joins `REJECT_MESSAGES`. | Every action reachable from `⌘K` | None |
| A34 | **Search** indexes an attachment's name as part of the description text (the markdown strip keeps link text); `att:` targets are dropped. | "the PDF called invoice" finds the task | None |
| A35 | **Server config** `TP_BLOB_ENDPOINT`, `TP_BLOB_REGION`, `TP_BLOB_BUCKET`, `TP_BLOB_ACCESS_KEY_ID`, `TP_BLOB_SECRET_ACCESS_KEY` — all or none, like `TP_VAPID_*`; prod requires them; none in dev → attachments are off (`/api/attachments/*` answers 503 `attachments_off`; `/api/auth/me` says `attachments: false`, cached in the store's meta for offline starts; the ways in are hidden; existing references still render). | Existing config pattern | None |
| A36 | **Rate limits** per user: presign and complete 1 000 / hour (burst 200), original 600 / hour, preview 20 000 / hour (prefetch of a large account), usage 60 / hour; the queue honours 429. | No limit on how many files (A26); a new device prefetching thousands of previews | A huge account's first prefetch may pause on a 429 |
| A37 | **Server placement:** the GC and the `blob_deletion` loop live in `sync/attachments` (layer 4: it needs the engine for system purges and `platform/blob` for deletes); `identity/account` only inserts `blob_deletion` rows (no `platform/blob` import) and deletes attachments before tasks. | Fits the layering table | None |
| A38 | **Usage display:** settings fetch `GET /api/attachments/usage` → `{used, quota}` when opened online; offline the local estimate (A6) marked "about". | Exact when possible, never blocked on the network | None |

### 3.4 Approaches (how the bytes travel) — chosen: A [owner, O8]

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Direct PUT to R2 by presigned URL; previews streamed by our server at a stable URL with an immutable cache; every preview prefetched in the background into the device; originals by a 5-minute presigned GET | Fastest for the user and works offline; private; the first view of each preview passes through the CX23 (≈ 100–250 KB) |
| B | Everything from R2 by short-lived presigned GETs, no prefetch | The server does almost nothing, but the URL changes each time, so the browser cache never hits: pictures reload on every open (against O1) |
| C | Previews on a public Cloudflare CDN domain with unguessable keys | Fastest first load worldwide, but anyone with a link sees the picture without signing in, and a deleted picture lingers in the CDN cache (below O3) |
| — | Uploads proxied through our server | Rejected: against foundation D8; every gigabyte would cross the small server |

---

## 4. Data model

### 4.1 The attachment (foundation §5.1, refined)

```
attachment   id (UUIDv7, client), workspace_id, task_id → task ON DELETE RESTRICT (the owner, A2/A8),
             kind ('image' | 'audio' | 'file'), name (≤ 255 chars), mime (≤ 127, type/subtype syntax),
             size_bytes (> 0, ≤ 5 GiB), duration_ms (audio, ≤ 24 h), waveform (audio, 48 bytes or empty),
             -- written by the server only:
             preview_mime ('' | webp | jpeg | png | gif | avif), preview_bytes (≥ 0),
             width, height (images, 1–100 000), upload_state ('pending' | 'ready'), referenced (bool),
             created_at, updated_at
server-only  unreferenced_since (timestamptz), ready_at
```

`kind` is the client's classification (A14): `image` when the file is a previewable raster image, `audio` for a
recorded note or an `audio/*` file, else `file`. The foundation's `r2_key` / `thumb_r2_key` are derived (A9). No trash
fields (A2).

### 4.2 In the description (K3, A4)

```markdown
Here is the bug:

![Screenshot 2026-11-18 at 10.04.png](att:01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d)

[Voice note · 0:42](att:01937c1f-…)

[invoice-2026-11.pdf](att:01937c20-…)
```

A reference is `att:` + a canonical lowercase UUID, optionally followed by `?w=<20–100>` on an image (A39), e.g.
`![Screenshot.png](att:01937c1e-…?w=50)`. The server's scan and the client's `attachmentRefs(md)` share a
corpus (`proto/testdata/attachments/refs.json`): block and inline forms, escaped names, the size suffix, duplicates, upper case (not a
reference), references inside code (counted, A3).

### 4.3 Server-only tables

```
attachment_ref   workspace_id, task_id → task ON DELETE CASCADE, attachment_id (no FK, A3),
                 PK (task_id, attachment_id), index (workspace_id, attachment_id)
blob_deletion    id bigserial, prefix text, not_before timestamptz, attempts int, last_error text   -- no FK
users            + storage_quota_bytes bigint NULL                                                 -- NULL = the default
```

Indexes: `attachment (workspace_id)`, `attachment (task_id)`, partial `attachment (unreferenced_since) WHERE
unreferenced_since IS NOT NULL`, partial `attachment (created_at) WHERE upload_state = 'pending'`.

---

## 5. Server

### 5.1 Proto (additive, invariant 9)

`EntityKind.ENTITY_KIND_ATTACHMENT = 6`; `enum AttachmentKind {UNSPECIFIED, IMAGE, AUDIO, FILE}`; `enum UploadState
{UNSPECIFIED, PENDING, READY}`; `message Attachment {id, workspace_id, task_id, kind, name, mime, size_bytes (uint64),
duration_ms, waveform (bytes), preview_mime, preview_bytes (uint64), width, height, upload_state, referenced,
created_at, updated_at}`; arm `Attachment attachment = 15` in `Mutation.patch` and `Change.row`;
`Snapshot.attachments = 8`; `RejectCode` gains `QUOTA_EXCEEDED`. Protocol version 4, minimum 4 (A23). `buf breaking`
passes.

### 5.2 Planner — `planner/attachment` (pure)

`Validate(a, op, facts)`: clients may only CREATE; bounds of §4.1; `kind` consistent (`audio` ⇒ a duration and a 48-byte
or empty waveform; `image` / `file` ⇒ neither); server fields refused from clients; `facts.TaskExists` (the owner task
is in the workspace, live or trashed); `facts.QuotaLeft ≥ size_bytes` else `CodeQuotaExceeded`. Pure helpers: `Refs(md)
[]uuid.UUID` (the corpus), `Keys(ws, id)`, `Disposition(mime, name, download)` (inline by mime alone, as built: ruling R6a; never for SVG or another `+xml` type, A14), `PreviewMimeAllowed`,
`ValidMime`.

### 5.3 Sync

- **Codec** `sync/entity/attachment.go`: client CREATE fields = §4.1's client part; owned = the server fields; no client
  UPDATE fields. `Load` reads the row and the facts (the owner task, the user's usage — one indexed `SUM` — and quota).
  Its CREATE sets `referenced` / `unreferenced_since` per A3 (one indexed lookup).
- **References** (A3) in `TaskCodec.Cascade` for CREATE and description changes; it returns the attachment UPDATEs for
  reference flips. Uses the push's clock (never SQL `now()`), so the 1-day and 30-day rules are testable.
- **Engine change (A8, ADR 0022):** `Cascade` and `PurgeSet` return `(row, op)` pairs; the writers honour each op
  (today everything in a purge is a hard delete, F3). Existing codecs return their rows with the op they had.
- **Task purge** (single, batch, `trash-purge`, Empty trash): for each attachment owned by a purged task — a reference
  from a task outside the purge set (live, or trashed in another batch) → UPDATE `task_id` to the oldest such task;
  else PURGE (ordered before its task, like links) and insert `ws/<ws>/<id>/` into `blob_deletion`. Then attachments
  that lost their last reference with the purged tasks' `attachment_ref` rows get the A3 flip.
- **`Engine.ApplySystem(ctx, ws, []Mutation)`** (A11) for `complete` (one UPDATE) and the GC (one PURGE per row).

### 5.4 Migration `00018_attachments.sql`

Creates `attachment`, `attachment_ref`, `blob_deletion`, `users.storage_quota_bytes` and the §4.3 indexes; no backfill.
Down drops them. Account deletion: insert `ws/<ws>/` into `blob_deletion` (immediate and `+ 2 h`, A10), then delete
`attachment_ref` and `attachment` rows before the tasks.

### 5.5 Quota (O5, O6, A5, A6, K12)

Usage per A6, quota `users.storage_quota_bytes` or `TP_STORAGE_QUOTA_BYTES` (default 1 073 741 824). A CREATE over it is
rejected (`QUOTA_EXCEEDED`); above 5 GiB `INVALID`. Nothing is deleted for being over quota. `worker storage-quota
<email> <size|default>` sets or clears the override (`10GB`, `500MB`; prints the old and new value); the owner's 10 GB
is set with it locally and on the host (§13).

### 5.6 Lifecycle (K5, K10, A2, A3, A6–A8, A10)

- Added: client CREATE (`pending`), referenced once the description saves (before or after the CREATE).
- Uploaded: `complete` → `ready` + preview fields (system UPDATE).
- Removed from every description: `referenced = false` (UPDATE), space freed; referenced again → `true`.
- `worker attachment-gc` (daily): system PURGE of every row with `unreferenced_since < now − 30 days`, and every
  `pending` row created more than 30 days ago; each enqueues its prefix.
- Owner task purged: re-home or purge (§5.3). Account deleted: workspace prefix enqueued (§5.4).
- `blob_deletion` loop (`sync/attachments`, A37): deletes due prefixes (list + batch delete, 1 000 keys a call), removes
  the row; a failure bumps `attempts`, stores the error, retries next tick. `worker blob-sweep` drains it once.

### 5.7 `platform/blob` (new; the only importer of `aws-sdk-go-v2`, a depguard rule)

`New(cfg) (*Store, error)`; `PresignPut(ctx, key, mime string, size int64, ttl) (url string, headers map[string]string,
err)`; `PresignGet(ctx, key, ttl, contentType, disposition) (string, error)`; `Head(ctx, key) (int64, error)`; `Get(ctx,
key) (io.ReadCloser, int64, error)`; `DeletePrefix(ctx, prefix) error`; `EnsureBucket(ctx)`; `PutCORS(ctx, origins)`.
Path-style addressing for the stand-in, virtual-hosted for R2 (config).

### 5.8 HTTP — `api/attachmentapi` (session required; writes check Origin; errors as `pushapi`; limits A36)

| Route | Does |
|---|---|
| `POST /api/attachments/{id}/presign` | A12 → `{"original": {"url", "headers"}, "preview": {…} \| null}` |
| `POST /api/attachments/{id}/complete` | A11 (missing object or wrong size → 409 `not_uploaded`; already ready → 200) |
| `GET /api/attachments/{id}/preview` | A15 (404 `no-store` while pending or for a non-image) |
| `GET /api/attachments/{id}/original[?download=1]` | A16 (302, `no-store`) |
| `GET /api/attachments/usage` | `{"used", "quota"}` |

Every route checks that the attachment's workspace is one the session's user belongs to (404 otherwise, never 403).
`GET /api/auth/me` gains `"attachments": bool` and `"storage_quota": number`.

### 5.9 Wiring and worker

`cmd/server` builds `blob.Store` when configured, mounts `attachmentapi`, starts the `blob_deletion` loop. `cmd/worker`
gains `attachment-gc`, `blob-sweep`, `blob-setup`, `blob-check`, `storage-quota`. `deploy/` gains an `attachment-gc`
systemd timer and empty `TP_BLOB_*` placeholders in `prod.env.example`. `docker-compose.yml` gains the stand-in;
`make dev` starts it and runs `blob-setup`.

---

## 6. Client

### 6.1 Model (`lib/model/attachment.ts`, pure, rank 3)

`attachmentRefs(md)` (the corpus), `markdownFor(att)` (A4), `classify(file)` → kind and whether a preview is due
(A14), `usage(engine)` and `fits(engine, bytes)` (A6, over the rows' `referenced` and `created_at`, the quota from
meta; O(attachments), no description scan), `createAttachment(…)` → the CREATE mutation. The sync store gets
`attachmentStore` indexed by `task`; the engine exposes `isConfirmed(kind, id)` (A20).

### 6.2 Previews (`lib/blob/preview.ts`; a worker where possible; A13, A14)

`makePreview(file) → {preview?: Blob, previewMime, width, height}`: decode with `createImageBitmap(file,
{imageOrientation: "from-image"})`, the small-original shortcut, scale to ≤ 1600 px, encode WebP 0.82 → JPEG 0.85 when
the result is not WebP; failure or > 100 MP → `file`. `probeSize(file)` returns oriented dimensions quickly for the
box (A27).

### 6.3 Device store, client, queue

- `lib/blob` (rank 2): the `todopia-blobs` database (A17), `client.ts` (the five endpoints, an injectable `fetch`,
  result codes), `preview.ts`, `url(id, rendition)` → an object URL from `bytes`, else a fetch of the preview URL
  stored into `bytes`; an in-memory LRU of 200 object URLs revoked on eviction and unmount.
- `model/attachments-effects.ts` (rank 3, dynamic import): the queue under the Web Lock — upload (A21), prefetch (A18,
  A19), eviction on PURGE changes, the start-up reconciliation; it reads rows and `isConfirmed` from the engine and the
  quota / flag from meta.

### 6.4 Commands (`lib/commands`)

`attachment.create` (data, `undo: false`, A22). `task.attachFile`, `task.recordVoice` (effects through the attachments
port, which loads the chunk; on the open editor's task; hidden when attachments are off or no editor is open).
`attachment.open`, `attachment.download`, `attachment.retry` (effects); `attachment.setSize {size}` (an editor text
edit on the selected image block, A39). Titles: "Attach file…", "Record voice note", "Open attachment", "Download
attachment", "Retry upload", "Image size: Small / Medium / Full width / Default".

---

## 7. Flows

### 7.1 Paste a screenshot (the hot path)

1. `⌘V` in an open editor: `TaskEditor`'s capture handler takes the files synchronously and hands them to the port
   (the `attachments` chunk is preloaded; if not, the files wait for it).
2. Main-thread work only: `classify`, `fits` (else a notice "Not enough space — 0.98 of 1 GB used", nothing inserted);
   id = UUIDv7; `attachment.create` (pending); the block `![name](att:id)` inserted at the caret, painted from the
   file's object URL (`decoding="async"`); `local` state `preparing`.
3. Async: `probeSize` sets the box; the original goes into `bytes`; the preview is made in the worker, stored and
   swapped in for the object URL.
4. The description saves as usual → the server records the reference (the row flips to referenced if it arrived
   first).
5. The queue (A21): confirmed → presign → PUT both → complete → `ready` with the preview fields → other devices fetch
   the preview (or prefetch it).

### 7.2 Record a voice note

`/voice` or "Record voice note" → microphone permission on first use → a recorder block at the caret (timer, level,
Stop, Cancel) → Stop → the audio blob, its duration and 48 peaks → `attachment.create` (`audio`), the block becomes the
player → upload as above. Denied → a notice "Microphone access is off for this site", nothing inserted.

### 7.3 Open on another device

The row arrives `pending`: the block shows its box (A27) with "Uploading on another device…". On `ready`, the preview
comes from the device (prefetched) or the network. A click opens the viewer: the preview at once, the original when
loaded (`/original` → 302 → R2).

### 7.4 Offline

Everything of 7.1 / 7.2 happens offline except presign, upload and complete; the queue waits for `online` and the
confirmed row. A reload keeps the queue (rows, `bytes`, `local`).

### 7.5 Remove, undo, delete

`⌫` on a selected block or its "Remove" item removes the reference (editor undo restores it); the row flips to
unreferenced and the space frees at once (A6); 30 days later the GC purges it. Trashing the task keeps everything;
purging it (Delete forever, Empty trash, 30 days in the trash) purges or re-homes its attachments (A8) and deletes the
objects.

---

## 8. UI (in the `attachments` chunk unless noted)

### 8.1 Ways in (K2, A26)

The capture handler (task-editor chunk), paste and drop on the description, slash items `/image` (a picker filtered to
images), `/file`, `/voice`, palette commands (A33). Hidden when attachments are off (A35).

### 8.2 Blocks (K1, K6, A27, A39)

- **Image:** the picture in a rounded box at text width, height capped (A27), or at its set width (A39),
  `object-fit: contain` on the panel colour; selected → a focus ring, resize handles on both side edges (≥ 768 px) and a
  small toolbar (Open, Download, "⋯" with Small / Medium / Full width / Default size, Remove). States: local (from the file),
  uploading (a thin progress bar), pending elsewhere ("Uploading on another device…"), failed ("Upload failed" or
  "Not enough space", Retry / Remove), unavailable ("Attachment unavailable").
- **Voice:** a pill row — ▶ / ❚❚, the waveform (seekable), `0:42`, speed `1×`; the same states.
- **File:** a card — a Feather icon by mime (`file`, `file-text`, `film`, `music`, `archive`), name, size; a click →
  `attachment.open` (inline types in a new tab via `/original`, others downloaded).
- Keyboard: blocks are selectable nodes (arrows reach them); `Enter` opens, `⌫` removes, `Space` plays a voice note;
  the size commands work from `⌘K` on a selected image.
  An image block is an `img` with the name as `alt`; voice and file blocks are buttons named "Voice note, 42 seconds" /
  "invoice.pdf, 1.2 MB, PDF".

### 8.3 Viewer (K6)

A full-screen dialog: the preview at once, then the original (fit to screen; a click toggles 100 %); `←` / `→` and
on-screen arrows walk the images of the task's description in order; `Esc` / × close; a toolbar with the name,
Download, "Open in new tab". Focus returns to the block.

### 8.4 Recorder (A25)

An inline block at the caret: a red dot, the elapsed time, a live level bar, Stop (`Enter`), Cancel (`Esc`). Closing the
editor while recording stops and keeps the note.

### 8.5 Sidebar row (K8; shell)

`TaskRow` shows a 12 px `paperclip` beside the repeat icon when the description holds `](att:` (memoised per task); the
accessible name gains ", has attachments". Not on calendar cards.

### 8.6 Settings (K9, A38; the settings chunk, or its own lazy section if the 7 KB limit has no room)

A "Storage" section after Reminders: "120 MB of 1 GB used" with a bar; offline "about 120 MB of 1 GB used".

---

## 9. Sync and invariants

- Invariant 1: inserting, viewing and recording never await the network.
- Invariant 2: §6.4 / A33. Invariant 3: attachments change only through mutations (client CREATE, server system
  mutations). Invariant 4: `attachment.create` is a new `undo: false` exception (ADR 0022).
- Invariant 5: client UUIDv7. Invariant 7: client rows are immutable, so no field conflicts. Invariant 9: additive.
  Invariant 11: attachment rows are hard-deleted by their owner's purge, the GC or the account deletion (ADR 0022).
- Convergence: the Go and TS property tests gain the kind (CREATEs on random owners, description edits adding and
  removing references, purges with re-homing, `complete`); every client's rows equal the server's.

---

## 10. Budgets of size

The shell gains the store kind, the generated descriptors, the codec, the paperclip and the loaders: target **≤ +1.0 KB
gz**. New chunks (gz): `attachments` ≤ 16 KB, `attachments-effects` + `lib/blob` ≤ 6 KB, the preview worker ≤ 2 KB.
**The editor chunk** takes the gate, the rebuild, the spread and `Link`'s `att` protocol (≈ 0.3–0.5 KB): **its limit
rises from 145 to 147 KB gz** (owner, O11; it loads in the background, never on start; recorded in ADR 0022). `check-entry` guards each chunk.

---

## 11. Testing and budgets

### 11.1 Tests

- **Go unit:** `planner/attachment` (validation table, `Refs` on the corpus, keys, disposition, mime); config
  (all-or-none, prod required); `platform/blob` signing against an `httptest` fake.
- **Go integration** (Postgres + the stand-in by testcontainers): CREATE and quota rejection; references on description
  edits (both orders: description first, CREATE first); the `referenced` flip changes; re-homing on purge (a series and
  its done copy; a reference from a trashed task in another batch); batch purge and `trash-purge` enqueue and the loop
  deletes the objects; the second pass deletes a late PUT; account deletion deletes the prefix; `complete` (missing →
  409, wrong size → 409, idempotent); presign signs the length (an oversize PUT fails at the stand-in); preview headers;
  original 302 and disposition; another user's id → 404; both GC rules; `ApplySystem` emits deltas; protocol 4 on the
  WebSocket and the HTTP fallback; the convergence test with attachments; the engine change keeps every existing purge
  test green.
- **Vitest (Node):** `model/attachment` (corpus, markdown, classify, usage, fits); the queue with fake fetch / XHR /
  clock / locks (confirmation wait, preview wait and regeneration, back-off, 429, 403 re-presign, 404 purge, rejected
  CREATE, reload resume, reconciliation, eviction); prefetch order and the storage stop; the blobs database
  (fake-indexeddb); `invert` treats `attachment.create` as no undo step.
- **Browser tests (Chromium; WebKit for the preview encoder and the audio formats):** markdown round-trip of block and
  inline references (the stored text unchanged); paste and drop insert in order, incl. before the editor mounts; the
  block states; keyboard on blocks; the viewer's keys and focus return; the recorder with a fake `MediaStream`;
  `makePreview` sizes, orientation, the WebP / JPEG fallback, the small-original shortcut; `TaskRow`'s paperclip; image
  resize by dragging either handle (snapping, one text change on release, undo), the "⋯" size items, the handles hidden
  below 768 px, `?w=` round-trip.
- **e2e (`e2e-auth`, real server and stand-in):** paste a screenshot → painted before the upload finishes → a second
  browser context sees it after `ready`; offline paste then online upload; record a voice note (Chromium fake media
  device) and play it in another context; drop a PDF and download it; resize a picture by its handle and from "⋯", reload, the size kept and seen by another
  context; the viewer opens the original; "Not enough space"
  under a small quota (`worker storage-quota`); remove → usage drops; trash, restore, Delete forever → the objects are
  gone from the stand-in; a v3 client gets `UpgradeRequired`. WebKit subset: paste, viewer, voice playback.

### 11.2 Budgets (foundation §12.1; client budgets on the production runtime, ADR 0009)

| Budget | Target | Measured as |
|---|---|---|
| Paste → block inserted | ≤ 16 ms p95 main-thread work | handler start → insert transaction done (Event Timing in Chromium) |
| Preview of a 12 MP photo | ≤ 1.5 s; no main-thread task > 50 ms | worker round trip; Long Tasks observer |
| Open an editor with 10 prefetched images | all painted ≤ 100 ms p95; layout shift 0 | open → last image `decode()`; CLS in Chromium |
| Description save with references (server) | apply ≤ 5 ms p50 unchanged; the reference diff ≤ 0.3 ms p50 | `TestApplyBudget` variant: the Cascade step incl. its DB reads / writes |
| Presign / complete (server) | ≤ 2 ms p50 excluding S3 | against a zero-latency in-process S3 fake |
| Preview endpoint overhead | ≤ 5 ms p50 | the same fake |
| Sizes | §10 | size-limit |

---

## 12. ADR 0022 and foundation amendments

**ADR 0022 — Attachments: inline references, server-owned lifecycle, streamed previews** (proposed): (1) attachments
are client-created rows that clients never change afterwards; not trashable; owned by a task, kept alive by description
references (`attachment_ref`), re-homed or purged with their owner, purged after 30 days unreferenced; (2)
`attachment.create` is no undo step (an invariant 4 exception) and attachment rows join invariant 11's hard-delete
list; (3) the server writes its fields through system mutations (`Engine.ApplySystem`) and `Cascade` / `PurgeSet` return
rows with their own op, so an UPDATE can ride a purge; (4) previews are streamed at a stable URL with an immutable cache
(amends foundation §10.3, as ADR 0020 asks); (5) the quota counts referenced attachments, is per user with a config
default and no per-file cap (amends §10.3's 1 GB / 25 MB), and the lazy editor chunk's limit is 147 KB (O11); (6) object deletion goes through a transactional outbox with
a second pass; (7) protocol 4 is required, the HTTP fallback included. Foundation §5.1, §5.2, §10.3, §15 and root
`AGENTS.md` (invariants 4 and 11, the status line) point to it.

---

## 13. Deploy and launch items (not done in M5d)

- An R2 bucket in the EU jurisdiction, an API token limited to it, the five `TP_BLOB_*` values in `prod.env`, then
  `worker blob-setup` and `worker blob-check` against it (A32).
- The Caddyfile CSP (edited in M5d with a placeholder for the R2 origin, merged with the cover branch's `img-src`):
  `img-src 'self' https://images.unsplash.com blob: data: <R2 origin>` (the placeholder `{$TP_BLOB_ORIGIN}`, set in `/etc/caddy/environment` through a drop-in that `bootstrap.sh` installs), `media-src 'self' blob: <R2 origin>`, `connect-src` + the R2 origin;
  `test-caddy.sh` checks the directives. The production origin is filled in at deploy.
- `worker storage-quota <owner's email> 10GB` on the host (O5).
- **Legal (O4, M6):** the Privacy Policy and Terms must say where files are stored (Cloudflare R2, EU jurisdiction),
  that the server and database are at Hetzner (EU) and email goes through Resend; the 1 GB quota; that removed files are
  purged 30 days after they leave every description, trashed tasks' files when the trash is purged, and all files at
  account deletion; that originals keep their metadata (EXIF, including location) as uploaded. A template only; a
  lawyer should read it before launch.
- **Merge order:** the unmerged task-cover branch also touches `TaskRow`, the Caddyfile CSP, `.size-limit.json` and
  migration 00014 (below 00018: it must be renumbered above the latest migration before it merges).

## 14. Layering and files

- Server: `platform/blob` (1), `planner/attachment` (3), `sync/entity/attachment.go` and `sync/attachments` (4),
  `api/attachmentapi` (6) — added to `platform/arch/layering/blocks.go`; a depguard rule for the S3 SDK.
- Web: `lib/blob` (rank 2, a sibling of `push`; may import `core` only), `lib/model/attachment.ts` and
  `model/attachments-effects.ts` (3), `widgets/editor/attachments/` (the lazy chunk; `@tiptap` stays in
  `widgets/editor`); `scripts/layers.mjs` updated.
- `AGENTS.md` for every new or touched block, layer and feature.

## 15. Points for the owner

1. **The editor chunk (§10):** decided — its limit rises to 147 KB (O11).
2. **R2 check (A32):** real R2 is checked before production with one command (option B); say if you want to create the
   bucket now instead.
3. **Local S3 (A29):** MinIO's free edition is discontinued (F10); SeaweedFS stands in.
4. **Quota counts referenced files (A6):** removing a picture from the text frees its space at once; the file itself is
   kept 30 days for undo (K5).
5. **Copies keep files (A8):** deleting a repeating task forever keeps the pictures its completed copies show.

## 16. Definition of done

- §4–§9 implemented; §11's tests and budgets green; `make check` green.
- Shell ≤ +1.0 KB gz over `main` at the branch point; chunks within §10; `check-entry` covers them.
- ADR 0022 written (proposed); foundation and root `AGENTS.md` point to it; every touched `AGENTS.md`, this spec's
  status, the plan's as-built section and `docs/HANDOFF.md` updated.
- The owner has tried in Chrome and Safari: paste a screenshot, drop a photo and a PDF, record and play a voice note,
  the viewer, offline paste then reconnect, a second browser seeing the files, the storage row (may be deferred to the
  owner's check, as before).
