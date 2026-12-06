-- name: InsertChange :exec
INSERT INTO changes (workspace_id, sync_id, entity, entity_id, op, row, client_mut_id)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: InsertChanges :exec
-- Bulk insert of one mutation's change rows (batch purge, cascades, restore).
-- @has_rows guarantees NULL (never empty bytea) for PURGE changes.
INSERT INTO changes (workspace_id, sync_id, entity, entity_id, op, row, client_mut_id)
SELECT @workspace_id::uuid, u.sync_id, u.entity, u.entity_id, u.op,
       CASE WHEN u.has_row THEN u.row END,
       @client_mut_id::uuid
FROM (
    SELECT unnest(@sync_ids::bigint[]) AS sync_id,
           unnest(@entities::smallint[]) AS entity,
           unnest(@entity_ids::uuid[]) AS entity_id,
           unnest(@ops::smallint[]) AS op,
           unnest(@has_rows::boolean[]) AS has_row,
           unnest(@rows::bytea[]) AS row
) u;

-- name: ChangesSince :many
SELECT * FROM changes
WHERE workspace_id = @workspace_id AND sync_id > @since
ORDER BY sync_id
LIMIT @row_limit;

-- name: MinChangeSyncID :one
-- Lowest retained sync_id for the workspace; 0 when the log is empty.
SELECT COALESCE(min(sync_id), 0)::bigint AS min_sync_id FROM changes WHERE workspace_id = $1;

-- name: GetAppliedMutation :one
SELECT * FROM applied_mutation WHERE workspace_id = $1 AND client_mut_id = $2;

-- name: GetAppliedMutations :many
-- Prefetches dedupe rows for all valid client_mut_ids in one push.
SELECT * FROM applied_mutation
WHERE workspace_id = @workspace_id AND client_mut_id = ANY(@client_mut_ids::uuid[]);

-- name: InsertAppliedMutation :exec
INSERT INTO applied_mutation (workspace_id, client_mut_id, sync_id, reject_code, reject_message)
VALUES ($1, $2, $3, $4, $5);

-- name: PruneChanges :execrows
DELETE FROM changes WHERE created_at < $1;

-- name: PruneAppliedMutations :execrows
DELETE FROM applied_mutation WHERE created_at < $1;
