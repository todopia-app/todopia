# sync/attachments

- **What:** the end of an attachment's life (M5d spec §5.6, A7, A10, A37, ADR 0022). `GC(ctx, eng, pool, now)` purges the
  attachments unreferenced for more than 30 days and the uploads still `pending` 30 days after their creation, through
  `Engine.ApplySystem`; `Loop` / `Sweep` drain the `blob_deletion` outbox, deleting each due prefix's objects through a
  `Deleter` (`platform/blob`'s `Store`). Used by `cmd/server` (the loop) and `cmd/worker` (`attachment-gc`, which also
  runs `sync/lifephotos.GC`; `blob-sweep`). The outbox is shared: the life photos' prefixes drain here too.
- **Uploads** (`uploads.go`, for `api/attachmentapi`, spec §5.8): `NewUploads(pool, eng, quota entity.Quota, now)` (the default and paid quotas, billing spec §5.3). `Find(user, id)` = the attachment (`planner/attachment.Attachment`) when it is in a workspace the user is a member of (`GetMemberAttachment`, one indexed join), else `ErrNotFound` (missing and foreign alike). `EnqueueMissing(user, id)` queues `ws/<the user's personal workspace>/<id>/` once at now + 2 h (`EnqueueBlobDeletionOnce`, skipped when a pass of that prefix is already queued at or after now + `PutTTL` (1 h): it would catch every upload of a URL presigned before now; A10) and sends no NOTIFY (nothing is due before the 10-minute tick). `Complete(a, Completion{PreviewMime, PreviewBytes, Width, Height})` = one system UPDATE (`upload_state` ready + those fields) through `Engine.ApplySystem` (a `*planner.Error` or `engine.ErrWorkspaceNotFound` comes back as is). `Usage(user)` = `entity.Storage` on the injected clock. `PutTTL` (1 h) is the presigned PUT lifetime the API signs with.
- **Layer:** 4 (block `sync`).
- **May import:** `platform` (db, `q`, pb), `planner/attachment` (`Keys`, the `Attachment` type), `sync/engine`, `sync/entity` (`AttachmentFromDB`, `Storage`, `WithCollectBefore`), `planner` (the reject code), the standard library. It does not import `platform/blob`: the
  store arrives as the `Deleter` interface.
- **Must not import:** `notify`, `api`; `identity` is not needed.
- **Invariants:**
  - A purge only ever happens through a system PURGE (`ApplySystem`): the attachment codec deletes the row, enqueues its
    prefix `ws/<ws>/<id>/` twice (now and + 2 h, A10) and `pg_notify('tp_blobs')`s in the same transaction. `GC` writes no
    outbox row itself, so an object is never deleted for a purge that rolled back, nor forgotten for one that committed.
  - `GC` selects on the `now` it is given (`unreferenced_since < now − 30 days`, or `upload_state = 'pending' AND created_at
    < now − 30 days`, whether referenced or not), never SQL `now()`, in keyset pages of 500 (`AttachmentsToCollect` with
    `LIMIT`, after the last `(workspace_id, id)` read). Each purge is its own `ApplySystem` call (one transaction) under
    `entity.WithCollectBefore(now − 30 days)`: the codec re-checks the row under the workspace lock and refuses one no
    longer collectable (re-referenced, or completed and referenced, since the select) as `CodeNotFound`, as the engine
    does a row that vanished (purged with its task); GC skips both. Any other failure is skipped, the rest go on, and the
    returned error joins the failures (the worker prints it and exits 1; the purged count is still returned). A
    workspace without access at `now` (its entitlement's `access_until` at or before it, billing spec §5.3) is not
    selected (`AttachmentsToCollect`' `NOT EXISTS`): nothing is deleted while its owner cannot write
    (`TestGCSkipsExpired`).
  - `Sweep` takes rows with `not_before <= now`, oldest first, 100 a read, one `DeletePrefix` per row. Success deletes the
    row (deleting a prefix that holds nothing is a success); a failure counts an attempt, stores `last_error` (valid UTF-8,
    at most 1 000 characters), leaves `not_before` and the row, and the row is not tried again within that sweep. Returns
    the rows completed and the joined errors. A context that ends mid-delete is not a failed attempt.
  - `Loop.Run` sweeps at once, on every NOTIFY on `tp_blobs` (its own hijacked LISTEN connection, reopened with backoff and
    poking once per (re)connection) and every 10 minutes; a failed sweep is logged and left to the next. It returns nil
    when its context ends.
- **Non-obvious:**
  - A late PUT (a presigned URL lives 1 h) lands after the first deletion and is caught by the second, 2 h later.
  - `GC` racing a user who re-references an attachment, or an upload completing, between its select and the purge: the
    purge's re-check under the lock keeps the row (final review, T5; `TestGCRace`).
  - Several sweepers at once (the server's loop and `worker blob-sweep`) are harmless: deleting a prefix is idempotent.
  - Tests: `loop_integration_test.go` and `gc_integration_test.go` use `dbtest` and `blobtest` (set `TESTS3_ENDPOINT` to the
    dev stand-in to avoid a container per package); `export_test.go` exposes `Sweep` with a chosen batch size and `GCWith` (a page size and a hook between each select and
    its purges: the race window).
