-- name: CreateWorkspace :one
INSERT INTO workspace (id, name, kind, owner_id) VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: CreateMember :exec
INSERT INTO member (workspace_id, user_id, role) VALUES ($1, $2, $3);

-- name: IsMember :one
SELECT EXISTS (
    SELECT 1 FROM member WHERE workspace_id = $1 AND user_id = $2
) AS is_member;

-- name: LockWorkspace :one
SELECT last_sync_id FROM workspace WHERE id = $1 FOR UPDATE;

-- name: SetWorkspaceSyncID :exec
UPDATE workspace SET last_sync_id = $2 WHERE id = $1;

-- name: SetWorkspaceResetFloor :exec
UPDATE workspace SET reset_floor = $2 WHERE id = $1;

-- name: GetWorkspace :one
SELECT * FROM workspace WHERE id = $1;

-- name: ListWorkspacesForUser :many
SELECT w.* FROM workspace w
JOIN member m ON m.workspace_id = w.id
WHERE m.user_id = $1
ORDER BY w.created_at, w.id;
