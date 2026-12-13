-- AI assistants' OAuth grant store (identity/grant, migration 00049, ADR 0069).

-- name: GetAssistantClient :one
SELECT * FROM assistant_client WHERE client_id = $1;

-- name: CreateAssistantDCRClient :exec
-- A dynamically registered client (RFC 7591, kind 2): no expiry; prune deletes it once unused for 30 days.
INSERT INTO assistant_client (id, client_id, kind, name, redirect_uris, logo_uri, created_at)
VALUES (sqlc.arg(id), sqlc.arg(client_id), 2, sqlc.arg(name), sqlc.arg(redirect_uris), sqlc.arg(logo_uri), sqlc.arg(created_at));

-- name: UpsertAssistantCIMDClient :exec
-- A fetched Client ID Metadata Document (kind 1), cached until expires_at (prune deletes it after). Never overwrites
-- a registered client's row.
INSERT INTO assistant_client (id, client_id, kind, name, redirect_uris, logo_uri, fetched_at, expires_at, created_at)
VALUES (sqlc.arg(id), sqlc.arg(client_id), 1, sqlc.arg(name), sqlc.arg(redirect_uris), sqlc.arg(logo_uri),
        sqlc.arg(fetched_at), sqlc.arg(expires_at), sqlc.arg(fetched_at))
ON CONFLICT (client_id) DO UPDATE
SET name = EXCLUDED.name, redirect_uris = EXCLUDED.redirect_uris, logo_uri = EXCLUDED.logo_uri,
    fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at
WHERE assistant_client.kind = 1;

-- name: CreateAssistantRequest :exec
INSERT INTO assistant_request (id, client_id, redirect_uri, state, resource, challenge, scopes, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8);

-- name: GetAssistantRequest :one
SELECT * FROM assistant_request WHERE id = $1;

-- name: TakeAssistantRequest :one
DELETE FROM assistant_request WHERE id = $1 RETURNING *;

-- name: CreateAssistantCode :exec
INSERT INTO assistant_code (id, hash, user_id, workspace_id, client_id, client_name, hosted, scopes, zone, redirect_uri, challenge, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12);

-- name: TakeAssistantCode :one
DELETE FROM assistant_code WHERE hash = $1 RETURNING *;

-- name: DeleteUserAssistantCodes :exec
DELETE FROM assistant_code WHERE user_id = $1;

-- name: CreateAssistantGrant :one
INSERT INTO assistant_grant (id, user_id, workspace_id, client_id, client_name, hosted, scopes, zone, created_at, last_used_at, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, sqlc.arg(now), sqlc.arg(now), $9)
RETURNING *;

-- name: TouchAssistantGrant :exec
UPDATE assistant_grant SET last_used_at = $2, expires_at = $3 WHERE id = $1;

-- name: ListAssistantGrants :many
SELECT * FROM assistant_grant WHERE user_id = $1 AND expires_at > $2 ORDER BY created_at DESC, id;

-- name: DeleteAssistantGrant :exec
DELETE FROM assistant_grant WHERE id = $1;

-- name: DeleteUserAssistantGrant :execrows
DELETE FROM assistant_grant WHERE id = $1 AND user_id = $2;

-- name: DeleteHostedAssistantGrant :exec
DELETE FROM assistant_grant WHERE user_id = $1 AND client_id = $2 AND hosted;

-- name: DeleteUserAssistantGrants :exec
DELETE FROM assistant_grant WHERE user_id = $1;

-- name: CreateAssistantToken :exec
INSERT INTO assistant_token (id, hash, grant_id, kind, parent_id, expires_at) VALUES ($1, $2, $3, $4, $5, $6);

-- name: GetAssistantAccess :one
SELECT t.expires_at AS token_expires_at, sqlc.embed(g)
FROM assistant_token t JOIN assistant_grant g ON g.id = t.grant_id
WHERE t.hash = $1 AND t.kind = 1;

-- name: LockAssistantGrantOfRefresh :one
-- The grant of a refresh token, locked: every change to a grant's tokens holds its grant's row first (a revocation
-- deletes the grant, then its tokens cascade), so a refresh never deadlocks a revocation and concurrent refreshes of
-- one grant run one at a time.
SELECT * FROM assistant_grant
WHERE id = (SELECT grant_id FROM assistant_token WHERE hash = $1 AND kind = 2)
FOR UPDATE;

-- name: GetAssistantRefresh :one
SELECT id, expires_at, rotated_at, superseded_at FROM assistant_token WHERE hash = $1 AND kind = 2;

-- name: RotateAssistantToken :exec
UPDATE assistant_token SET rotated_at = $2 WHERE id = $1;

-- name: SupersedeAssistantRefreshChildren :many
-- A retry of the refresh token parent within the grace: the refresh token its rotation minted (not yet superseded)
-- becomes a revoked marker. Returns each one's rotated_at: a rotated one was used by another holder.
UPDATE assistant_token SET superseded_at = $2
WHERE parent_id = $1 AND kind = 2 AND superseded_at IS NULL
RETURNING rotated_at;

-- name: DeleteAssistantAccessChildren :exec
DELETE FROM assistant_token WHERE parent_id = $1 AND kind = 1;

-- name: PruneAssistantRequests :execrows
DELETE FROM assistant_request WHERE expires_at < $1;

-- name: PruneAssistantCodes :execrows
DELETE FROM assistant_code WHERE expires_at < $1;

-- A token row past its own expires_at, rotated and superseded refresh markers included (they are kept until then).
-- name: PruneAssistantTokens :execrows
DELETE FROM assistant_token WHERE expires_at < $1;

-- name: PruneAssistantGrants :execrows
DELETE FROM assistant_grant WHERE expires_at < $1;

-- A dynamically registered client no grant uses and registered over 30 days before now, and a CIMD cache row past its expiry.
-- name: PruneAssistantClients :execrows
DELETE FROM assistant_client c
WHERE (c.kind = 2 AND c.created_at < sqlc.arg(registered_before)
       AND NOT EXISTS (SELECT 1 FROM assistant_grant g WHERE g.client_id = c.client_id))
   OR (c.kind = 1 AND c.expires_at < sqlc.arg(now));

-- name: CreateAssistantAction :exec
-- The assistants' action log (assistants/actions, migration 00050, ADR 0070): one row per assistant push that changed
-- something, written in the push's transaction.
INSERT INTO assistant_action (id, user_id, workspace_id, grant_id, client_id, client_name, tool, summary, titles, steps, created_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11);

-- name: GetAssistantAction :one
SELECT * FROM assistant_action WHERE id = $1 AND user_id = $2;

-- name: ListAssistantActions :many
-- An account's actions, newest first; a page after `before` (an action of the account) starts below it.
SELECT * FROM assistant_action a
WHERE a.user_id = sqlc.arg(user_id)
  AND (sqlc.narg(before)::uuid IS NULL
       OR (a.created_at, a.id) < (SELECT b.created_at, b.id FROM assistant_action b
                                  WHERE b.id = sqlc.narg(before) AND b.user_id = sqlc.arg(user_id)))
ORDER BY a.created_at DESC, a.id DESC
LIMIT sqlc.arg(lim);

-- name: AssistantLists :many
-- get_lists (assistants/tools): the workspace's live lists in sort order, each with its open tasks (to do, not in
-- Trash, subtasks included).
SELECT l.id, l.parent_id, l.name, l.color, l.kind, coalesce(o.n, 0)::bigint AS open_tasks
FROM list l
LEFT JOIN (SELECT t.list_id, count(*) AS n FROM task t
           WHERE t.workspace_id = $1 AND t.status = 'todo' AND t.deleted_at IS NULL
           GROUP BY t.list_id) o ON o.list_id = l.id
WHERE l.workspace_id = $1 AND l.deleted_at IS NULL
ORDER BY l.sort_key, l.id;

-- name: AssistantTags :many
-- get_lists (assistants/tools): the workspace's live tags in sort order.
SELECT id, name, color FROM tag WHERE workspace_id = $1 AND deleted_at IS NULL ORDER BY sort_key, id;
