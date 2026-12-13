-- name: GetGoal :one
SELECT * FROM goal WHERE id = $1;

-- name: InsertGoal :exec
INSERT INTO goal (id, workspace_id, title, color, unit, prefix, start_value, start_date, target_value, deadline,
                  milestones, sort_key, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14);

-- name: UpdateGoal :exec
UPDATE goal SET
    title          = $2,
    color          = $3,
    unit           = $4,
    prefix         = $5,
    start_value    = $6,
    start_date     = $7,
    target_value   = $8,
    deadline       = $9,
    milestones     = $10,
    sort_key       = $11,
    updated_at     = $12,
    deleted_at     = $13,
    trash_batch_id = $14
WHERE id = $1;

-- name: DeleteGoal :exec
DELETE FROM goal WHERE id = $1;

-- name: GoalsByTrashBatch :many
SELECT * FROM goal WHERE workspace_id = $1 AND trash_batch_id = $2;

-- name: GoalsForBootstrap :many
-- Every goal of the workspace, live and trashed (ADR 0016).
SELECT * FROM goal WHERE workspace_id = $1
ORDER BY sort_key, id;

-- name: EarliestLiveCheckinDate :one
-- The date of the goal's earliest live check-in; NULL when it has none (a goal UPDATE may not move its start_date
-- after it, goals spec §7).
SELECT min(date)::date AS earliest FROM goal_checkin WHERE goal_id = $1 AND deleted_at IS NULL;
