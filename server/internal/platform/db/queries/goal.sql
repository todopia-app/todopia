-- name: GetGoal :one
SELECT * FROM goal WHERE id = $1;

-- name: InsertGoal :exec
INSERT INTO goal (id, workspace_id, title, color, unit, prefix, start_value, start_date, target_value, deadline,
                  milestones, sort_key, created_at, updated_at, measure, why, area)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17);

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
    trash_batch_id = $14,
    measure        = $15,
    why            = $16,
    area           = $17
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

-- name: GetGoalCheckin :one
SELECT * FROM goal_checkin WHERE id = $1;

-- name: InsertGoalCheckin :exec
INSERT INTO goal_checkin (id, workspace_id, goal_id, date, value, source, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8);

-- name: UpdateGoalCheckin :exec
-- goal_id is create-only.
UPDATE goal_checkin SET
    date           = $2,
    value          = $3,
    source         = $4,
    updated_at     = $5,
    deleted_at     = $6,
    trash_batch_id = $7
WHERE id = $1;

-- name: DeleteGoalCheckin :exec
DELETE FROM goal_checkin WHERE id = $1;

-- name: GoalCheckinsByGoal :many
-- Every check-in of a goal, live and trashed (a goal's purge hard-deletes them before the goal).
SELECT * FROM goal_checkin WHERE goal_id = $1 ORDER BY date, id;

-- name: LiveGoalCheckinsByGoal :many
-- The live check-ins of a goal (a goal's DELETE trashes them in its batch).
SELECT * FROM goal_checkin WHERE goal_id = $1 AND deleted_at IS NULL ORDER BY date, id;

-- name: GoalCheckinsByTrashBatch :many
SELECT * FROM goal_checkin WHERE workspace_id = $1 AND trash_batch_id = $2;

-- name: GoalCheckinsForBootstrap :many
-- Every check-in of the workspace, live and trashed (the trash rides along whole, ADR 0016).
SELECT * FROM goal_checkin WHERE workspace_id = $1
ORDER BY goal_id, date, created_at, id;
