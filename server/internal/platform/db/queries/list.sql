-- name: GetList :one
SELECT * FROM list WHERE id = $1;

-- name: InsertList :exec
INSERT INTO list (id, workspace_id, parent_id, name, color, emoji, sort_key, kind, created_at, updated_at, cover, goal_id)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12);

-- name: UpdateList :exec
UPDATE list SET
    parent_id      = $2,
    name           = $3,
    color          = $4,
    emoji          = $5,
    sort_key       = $6,
    updated_at     = $7,
    deleted_at     = $8,
    trash_batch_id = $9,
    cover          = $10,
    goal_id        = $11
WHERE id = $1;

-- name: ListsByGoal :many
-- The lists linked to a goal, live and trashed (a goal's purge clears their goal_id, ADR 0075).
SELECT * FROM list WHERE goal_id = $1 ORDER BY id;

-- name: DeleteListHard :exec
DELETE FROM list WHERE id = $1;

-- name: DeleteListsHard :exec
DELETE FROM list WHERE id = ANY(@ids::uuid[]);

-- name: ListAncestors :many
-- Rows from the parent of $1 upward (not $1 itself), nearest first. Depth-bounded.
WITH RECURSIVE anc AS (
    SELECT p.id, p.workspace_id, p.parent_id, p.deleted_at, p.kind, 1 AS depth
    FROM list p
    WHERE p.id = (SELECT c.parent_id FROM list c WHERE c.id = $1)
    UNION ALL
    SELECT p.id, p.workspace_id, p.parent_id, p.deleted_at, p.kind, a.depth + 1
    FROM list p JOIN anc a ON p.id = a.parent_id
    WHERE a.depth < 64
)
SELECT id, workspace_id, parent_id, deleted_at, kind FROM anc ORDER BY depth;

-- name: ListDescendants :many
-- All descendant lists of $1 (excluding $1), live and trashed. Depth-bounded.
WITH RECURSIVE sub AS (
    SELECT c.id, c.parent_id, c.deleted_at, c.trash_batch_id, c.kind, 1 AS depth
    FROM list c WHERE c.parent_id = $1
    UNION ALL
    SELECT c.id, c.parent_id, c.deleted_at, c.trash_batch_id, c.kind, s.depth + 1
    FROM list c JOIN sub s ON c.parent_id = s.id
    WHERE s.depth < 64
)
SELECT id, parent_id, deleted_at, trash_batch_id, kind FROM sub ORDER BY depth, id;

-- name: ListsForBootstrap :many
-- Every list of the workspace, live and trashed (ADR 0016: the bootstrap carries the trash).
SELECT * FROM list WHERE workspace_id = $1
ORDER BY sort_key, id;

-- name: CountListChildren :one
-- Child lists plus tasks directly in list $1, live or trashed.
SELECT (
    (SELECT count(*) FROM list WHERE parent_id = $1) +
    (SELECT count(*) FROM task WHERE list_id = $1)
)::bigint AS n;

-- name: ListsByTrashBatch :many
SELECT * FROM list WHERE workspace_id = $1 AND trash_batch_id = $2;

-- name: ListsByIDs :many
SELECT * FROM list WHERE id = ANY(@ids::uuid[]) ORDER BY id;
