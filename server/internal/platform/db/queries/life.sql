-- name: GetLifeRecord :one
SELECT * FROM life_record WHERE id = $1;

-- name: InsertLifeRecord :exec
INSERT INTO life_record (id, workspace_id, collection, key, data, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: UpdateLifeRecord :exec
-- collection and key are create-only.
UPDATE life_record SET data = $2, updated_at = $3 WHERE id = $1;

-- name: DeleteLifeRecord :exec
DELETE FROM life_record WHERE id = $1;

-- name: LifeRecordsForBootstrap :many
-- Every record of the workspace in the order it last arrived: of two rows of one key the later one counts (ADR 0096).
SELECT * FROM life_record WHERE workspace_id = $1 ORDER BY updated_at, id;

-- name: GetMemberLifePhoto :one
-- The photo @id when it is in a workspace @user_id is a member of; no row otherwise, whether it is missing or another
-- user's.
SELECT p.* FROM life_photo p
JOIN member m ON m.workspace_id = p.workspace_id AND m.user_id = @user_id
WHERE p.id = @id;

-- name: KeepLifePhoto :execrows
-- A repeated upload of a stored photo: it counts as used again until the next daily check.
UPDATE life_photo SET unused_since = NULL WHERE id = $1 AND workspace_id = $2;

-- name: UpsertLifePhoto :execrows
-- The row before its object is written. A row that stands already is an upload being retried; no row changes when the id
-- is another workspace's, or a picture's for a book's file (ADR 0114).
INSERT INTO life_photo (id, workspace_id, mime, size_bytes, created_at) VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (id) DO UPDATE SET mime = excluded.mime, size_bytes = excluded.size_bytes, unused_since = NULL
WHERE life_photo.workspace_id = excluded.workspace_id
  AND (life_photo.mime LIKE 'image/%') = (excluded.mime LIKE 'image/%');

-- name: CancelBlobDeletion :exec
-- A photo uploaded again after its deletion: the pending deletion must not take the new object.
DELETE FROM blob_deletion WHERE prefix = $1;

-- name: MarkLifePhotos :execrows
-- unused_since for every photo whose state changed: set at @now when no record of its workspace mentions its id any
-- more, cleared when one does again. The ids are read out of the records once (linear in their size), then joined.
WITH mentioned AS MATERIALIZED (
    SELECT DISTINCT r.workspace_id, m.id[1] AS photo_id
    FROM life_record r
    CROSS JOIN LATERAL regexp_matches(r.data, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'g') AS m (id)
    WHERE r.workspace_id IN (SELECT workspace_id FROM life_photo)
), state AS (
    SELECT p.id, m.photo_id IS NOT NULL AS used
    FROM life_photo p
    LEFT JOIN mentioned m ON m.workspace_id = p.workspace_id AND m.photo_id = p.id::text
)
UPDATE life_photo p SET unused_since = CASE WHEN s.used THEN NULL ELSE @now::timestamptz END
FROM state s
WHERE s.id = p.id AND s.used = (p.unused_since IS NOT NULL);

-- name: DeleteUnusedLifePhotos :execrows
-- The photos unused since before @cutoff, each with its object's prefix into the deletion outbox. A workspace without
-- access at @now is skipped, as in AttachmentsToCollect: nothing is deleted while its owner cannot write.
WITH gone AS (
    DELETE FROM life_photo p
    WHERE p.unused_since < @cutoff
      AND NOT EXISTS (SELECT 1 FROM entitlement e WHERE e.workspace_id = p.workspace_id
                      AND e.access_until IS NOT NULL AND e.access_until <= @now::timestamptz)
    RETURNING p.workspace_id, p.id
)
INSERT INTO blob_deletion (prefix, not_before)
SELECT 'ws/' || workspace_id || '/life/' || id || '/', @now::timestamptz FROM gone;
