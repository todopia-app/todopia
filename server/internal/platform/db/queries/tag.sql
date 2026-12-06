-- name: GetTag :one
SELECT * FROM tag WHERE id = $1;

-- name: InsertTag :exec
INSERT INTO tag (id, workspace_id, name, color, sort_key, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: UpdateTag :exec
UPDATE tag SET
    name           = $2,
    color          = $3,
    sort_key       = $4,
    updated_at     = $5,
    deleted_at     = $6,
    trash_batch_id = $7
WHERE id = $1;

-- name: DeleteTag :exec
DELETE FROM tag WHERE id = $1;

-- name: DeleteTagsHard :exec
DELETE FROM tag WHERE id = ANY(@ids::uuid[]);

-- name: TagsByTrashBatch :many
SELECT * FROM tag WHERE workspace_id = $1 AND trash_batch_id = $2;

-- name: TagsForBootstrap :many
-- Every tag of the workspace, live and trashed (ADR 0016).
SELECT * FROM tag WHERE workspace_id = $1
ORDER BY sort_key, id;

-- name: GetTaskTag :one
SELECT * FROM task_tag WHERE id = $1;

-- name: UpsertTaskTag :exec
INSERT INTO task_tag (id, workspace_id, task_id, tag_id, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (id) DO UPDATE SET updated_at = EXCLUDED.updated_at;

-- name: DeleteTaskTag :exec
DELETE FROM task_tag WHERE id = $1;

-- name: DeleteTaskTagsHard :exec
DELETE FROM task_tag WHERE id = ANY(@ids::uuid[]);

-- name: TaskTagsByTask :many
SELECT * FROM task_tag WHERE task_id = $1 ORDER BY id;

-- name: TaskTagsByTag :many
SELECT * FROM task_tag WHERE tag_id = $1 ORDER BY id;

-- name: TaskTagsByTasks :many
SELECT * FROM task_tag WHERE task_id = ANY(@ids::uuid[]) ORDER BY id;
