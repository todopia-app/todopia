-- name: GetAttachment :one
SELECT * FROM attachment WHERE id = $1;

-- name: InsertAttachment :exec
INSERT INTO attachment (id, workspace_id, task_id, kind, name, mime, size_bytes, duration_ms, waveform,
    preview_mime, preview_bytes, width, height, upload_state, referenced, unreferenced_since, ready_at,
    created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19);

-- name: UpdateAttachment :exec
-- Only the server-written fields change after a create (ADR 0022).
UPDATE attachment SET
    task_id            = $2,
    preview_mime       = $3,
    preview_bytes      = $4,
    width              = $5,
    height             = $6,
    upload_state       = $7,
    referenced         = $8,
    unreferenced_since = $9,
    ready_at           = $10,
    updated_at         = $11
WHERE id = $1;

-- name: DeleteAttachment :exec
DELETE FROM attachment WHERE id = $1;

-- name: DeleteAttachments :exec
DELETE FROM attachment WHERE id = ANY(@ids::uuid[]);

-- name: AttachmentsForBootstrap :many
-- Every attachment of the workspace (M5d A24).
SELECT * FROM attachment WHERE workspace_id = $1 ORDER BY id;

-- name: StorageUsage :one
-- Spec A6: the bytes of the user's attachments (in the workspaces the user owns) that are referenced,
-- or were never referenced and are still fresh (created after @fresh_since), and of the life pages' photos
-- not found unused (ADR 0096 §6).
SELECT (COALESCE((
    SELECT SUM(a.size_bytes + a.preview_bytes) FROM attachment a
    JOIN workspace w ON w.id = a.workspace_id
    WHERE w.owner_id = @user_id
      AND (a.referenced OR (a.unreferenced_since = a.created_at AND a.created_at > @fresh_since::timestamptz))
), 0) + COALESCE((
    SELECT SUM(p.size_bytes) FROM life_photo p
    JOIN workspace w ON w.id = p.workspace_id
    WHERE w.owner_id = @user_id AND p.unused_since IS NULL
), 0))::bigint AS used;

-- name: StorageQuotaOf :one
-- What the user's attachment quota is made of (sync/entity's Quota, billing spec §5.3): the override (NULL = none)
-- and the plan of their entitlement at @now ('' = no row yet; an ended full version on an account with Chill reads as
-- chill, ADR 0110).
SELECT u.storage_quota_bytes, COALESCE(CASE WHEN e.full_until <= @now::timestamptz THEN 'chill' ELSE e.plan END, '')::text AS plan
FROM app_user u
LEFT JOIN entitlement e ON e.id = u.id
WHERE u.id = @user_id;

-- name: AttachmentRefExists :one
-- Whether a task of the workspace refers to the attachment (A3: a reference may precede the CREATE).
SELECT EXISTS (SELECT 1 FROM attachment_ref WHERE workspace_id = $1 AND attachment_id = $2);

-- name: SyncAttachmentRefs :many
-- A3 in one statement (the reference diff's budget is 0.3 ms): replaces the task's attachment_ref
-- rows with @ids (deletes the stored ones not in @ids, inserts the missing ones) and returns the
-- attachments of the workspace among the added or removed ids whose referenced column flips. The
-- CTEs see the rows as before the statement, so the new state is computed: referenced iff the id is
-- in @ids or another task of the workspace refers to it.
WITH del AS (
    DELETE FROM attachment_ref WHERE task_id = @task_id AND attachment_id <> ALL(@ids::uuid[]) RETURNING attachment_id
), ins AS (
    INSERT INTO attachment_ref (workspace_id, task_id, attachment_id)
    SELECT @workspace_id::uuid, @task_id::uuid, unnest(@ids::uuid[])
    ON CONFLICT DO NOTHING RETURNING attachment_id
)
SELECT a.* FROM attachment a
WHERE a.workspace_id = @workspace_id
  AND a.id IN (SELECT attachment_id FROM del UNION SELECT attachment_id FROM ins)
  AND a.referenced <> (a.id = ANY(@ids::uuid[]) OR EXISTS (
      SELECT 1 FROM attachment_ref r WHERE r.workspace_id = a.workspace_id AND r.attachment_id = a.id AND r.task_id <> @task_id))
ORDER BY a.id;

-- name: AddAttachmentRefs :many
-- Fast path of SyncAttachmentRefs when the previous description had no references:
-- inserts @ids and returns the unreferenced workspace attachments among them.
WITH ins AS (
    INSERT INTO attachment_ref (workspace_id, task_id, attachment_id)
    SELECT @workspace_id::uuid, @task_id::uuid, unnest(@ids::uuid[])
    ON CONFLICT DO NOTHING RETURNING attachment_id
)
SELECT a.* FROM attachment a
JOIN ins ON ins.attachment_id = a.id
WHERE a.workspace_id = @workspace_id AND NOT a.referenced
ORDER BY a.id;

-- name: ClearAttachmentRefs :many
-- Fast path of SyncAttachmentRefs when the new description has no references:
-- deletes the task's rows and returns the attachments that lost their last reference.
WITH del AS (
    DELETE FROM attachment_ref WHERE task_id = @task_id RETURNING attachment_id
)
SELECT a.* FROM attachment a
JOIN del ON del.attachment_id = a.id
WHERE a.workspace_id = @workspace_id
  AND a.referenced
  AND NOT EXISTS (
      SELECT 1 FROM attachment_ref r WHERE r.workspace_id = a.workspace_id AND r.attachment_id = a.id AND r.task_id <> @task_id
  )
ORDER BY a.id;

-- name: DeleteAttachmentRefsOfTasks :many
-- A purge removes its tasks' references first, so what remains is outside the purge (A8).
DELETE FROM attachment_ref WHERE task_id = ANY(@task_ids::uuid[]) RETURNING attachment_id;

-- name: AttachmentsToFlip :many
-- The attachments of the workspace among @ids whose referenced column disagrees with
-- attachment_ref (A3): the rows a reference change flips.
SELECT a.* FROM attachment a
WHERE a.workspace_id = @workspace_id AND a.id = ANY(@ids::uuid[])
  AND a.referenced <> EXISTS (SELECT 1 FROM attachment_ref r WHERE r.workspace_id = a.workspace_id AND r.attachment_id = a.id)
ORDER BY a.id;

-- name: AttachmentsOfTasks :many
-- The attachments the tasks own (a purge purges or re-homes them, A8).
SELECT * FROM attachment WHERE task_id = ANY(@task_ids::uuid[]) ORDER BY id;

-- name: AttachmentOldestReferrers :many
-- For each attachment among @attachment_ids, the oldest task of the workspace (created_at, then
-- id) that refers to it: the re-homing target (A8).
SELECT DISTINCT ON (r.attachment_id) r.attachment_id, r.task_id
FROM attachment_ref r JOIN task t ON t.id = r.task_id
WHERE r.workspace_id = @workspace_id AND r.attachment_id = ANY(@attachment_ids::uuid[])
ORDER BY r.attachment_id, t.created_at, t.id;

-- name: EnqueueBlobDeletion :exec
-- The object deletion outbox (A10): every prefix twice, at once and after the late-PUT window.
INSERT INTO blob_deletion (prefix, not_before)
SELECT p, t FROM unnest(@prefixes::text[]) p CROSS JOIN unnest(ARRAY[@now::timestamptz, @later::timestamptz]) t;

-- name: NotifyBlobDeletion :exec
-- Wakes the deletion loop; delivered on commit, never on rollback.
SELECT pg_notify('tp_blobs', '');

-- name: ListenBlobs :exec
-- The deletion loop's own connection hears NotifyBlobDeletion.
LISTEN tp_blobs;

-- name: DueBlobDeletions :many
-- The outbox rows due at @now, oldest first, except the ids already tried in this sweep.
SELECT id, prefix FROM blob_deletion
WHERE not_before <= @now AND id <> ALL(@skip::bigint[])
ORDER BY not_before, id
LIMIT @batch;

-- name: DeleteBlobDeletion :exec
DELETE FROM blob_deletion WHERE id = $1;

-- name: FailBlobDeletion :exec
-- A failed delete keeps its row and its not_before (retried by the next pass).
UPDATE blob_deletion SET attempts = attempts + 1, last_error = $2 WHERE id = $1;

-- name: AttachmentsToCollect :many
-- The attachment GC's selection (A7): unreferenced for longer than the grace period, or still
-- pending after it. @cutoff is now − 30 days on the caller's clock. A keyset page of at most @batch
-- rows after (@after_workspace, @after_id); each purge re-checks its row under the workspace lock. A workspace
-- without access at @now (its entitlement's access_until at or before it, billing spec §5.3) is skipped: nothing is
-- deleted while its owner cannot write.
SELECT a.workspace_id, a.id FROM attachment a
WHERE (a.unreferenced_since < @cutoff OR (a.upload_state = 'pending' AND a.created_at < @cutoff))
  AND (a.workspace_id, a.id) > (@after_workspace::uuid, @after_id::uuid)
  AND NOT EXISTS (SELECT 1 FROM entitlement e WHERE e.workspace_id = a.workspace_id
                  AND e.access_until IS NOT NULL AND e.access_until <= @now::timestamptz)
ORDER BY a.workspace_id, a.id
LIMIT @batch;

-- name: GetMemberAttachment :one
-- The attachment @id when it is in a workspace @user_id is a member of (the HTTP routes' lookup,
-- M5d §5.8); no row otherwise, whether it is missing or another user's.
SELECT a.* FROM attachment a
JOIN member m ON m.workspace_id = a.workspace_id AND m.user_id = @user_id
WHERE a.id = @id;

-- name: EnqueueBlobDeletionOnce :exec
-- A presign or complete for an attachment that does not exist (A10): its prefix once, at
-- @not_before, unless a pass of that prefix is already queued at or after @covered_from (a URL
-- presigned before now expires before then, so that pass catches whatever it uploads).
INSERT INTO blob_deletion (prefix, not_before)
SELECT @prefix::text, @not_before::timestamptz
WHERE NOT EXISTS (SELECT 1 FROM blob_deletion WHERE prefix = @prefix::text AND not_before >= @covered_from::timestamptz);
