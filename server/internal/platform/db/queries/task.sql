-- name: GetTask :one
SELECT * FROM task WHERE id = $1;

-- name: GetTaskWithList :one
-- Loads a task together with its list's workspace and deleted state so an
-- UPDATE keeping list_id validates without a second round-trip.
SELECT sqlc.embed(t), l.workspace_id AS list_workspace_id, l.deleted_at AS list_deleted_at
FROM task t
JOIN list l ON l.id = t.list_id
WHERE t.id = $1;

-- name: InsertTask :exec
INSERT INTO task (
    id, workspace_id, list_id, parent_task_id, title, description_md, status, priority, sort_key,
    completed_at, schedule_kind, start_date, end_date, start_at, end_at, tz, created_at, updated_at,
    rrule, repeat_mode, exdates, header_sort_key, reminders, cover, goal_id, goal_sort_key, pinned
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9,
    $10, $11, $12, $13, $14, $15, $16, $17, $18,
    $19, $20, $21, $22, $23, $24, $25, $26, $27
);

-- name: UpdateTask :exec
UPDATE task SET
    list_id        = $2,
    parent_task_id = $3,
    title          = $4,
    description_md = $5,
    status         = $6,
    priority       = $7,
    sort_key       = $8,
    completed_at   = $9,
    schedule_kind  = $10,
    start_date     = $11,
    end_date       = $12,
    start_at       = $13,
    end_at         = $14,
    tz             = $15,
    updated_at     = $16,
    deleted_at     = $17,
    trash_batch_id = $18,
    rrule          = $19,
    repeat_mode    = $20,
    exdates        = $21,
    header_sort_key = $22,
    reminders      = $23,
    cover          = $24,
    goal_id        = $25,
    goal_sort_key  = $26,
    pinned         = $27
WHERE id = $1;

-- name: DeleteTaskHard :exec
DELETE FROM task WHERE id = $1;

-- name: DeleteTasksHard :exec
DELETE FROM task WHERE id = ANY(@ids::uuid[]);

-- name: TaskAncestors :many
-- Rows from the parent of $1 upward (not $1 itself), nearest first. Depth-bounded.
WITH RECURSIVE anc AS (
    SELECT p.id, p.workspace_id, p.list_id, p.parent_task_id, p.deleted_at, 1 AS depth
    FROM task p
    WHERE p.id = (SELECT c.parent_task_id FROM task c WHERE c.id = $1)
    UNION ALL
    SELECT p.id, p.workspace_id, p.list_id, p.parent_task_id, p.deleted_at, a.depth + 1
    FROM task p JOIN anc a ON p.id = a.parent_task_id
    WHERE a.depth < 64
)
SELECT id, workspace_id, list_id, parent_task_id, deleted_at FROM anc ORDER BY depth;

-- name: TaskDescendants :many
-- All descendant subtasks of $1 (excluding $1), live and trashed. Depth-bounded.
WITH RECURSIVE sub AS (
    SELECT c.id, c.list_id, c.parent_task_id, c.deleted_at, c.trash_batch_id, 1 AS depth
    FROM task c WHERE c.parent_task_id = $1
    UNION ALL
    SELECT c.id, c.list_id, c.parent_task_id, c.deleted_at, c.trash_batch_id, s.depth + 1
    FROM task c JOIN sub s ON c.parent_task_id = s.id
    WHERE s.depth < 64
)
SELECT id, list_id, parent_task_id, deleted_at, trash_batch_id FROM sub ORDER BY depth, id;

-- name: TaskSubtrees :many
-- Every descendant subtask (live and trashed, full rows) of the tasks in @ids, excluding
-- those tasks unless they descend from another of them. Depth-bounded.
WITH RECURSIVE sub AS (
    SELECT c.id, 1 AS depth FROM task c WHERE c.parent_task_id = ANY(@ids::uuid[])
    UNION
    SELECT c.id, s.depth + 1 FROM task c JOIN sub s ON c.parent_task_id = s.id
    WHERE s.depth < 64
)
SELECT t.* FROM task t WHERE t.id IN (SELECT id FROM sub)
ORDER BY t.id;

-- name: TasksInLists :many
-- Tasks (live and trashed) whose list_id is in the given array.
SELECT * FROM task WHERE list_id = ANY(@list_ids::uuid[]) ORDER BY id;

-- name: TasksInListsOtherBatch :many
-- Tasks in @list_ids whose trash_batch_id is not @batch (live or from older
-- nested batches), avoiding re-fetching rows already loaded by TasksByTrashBatch.
SELECT * FROM task
WHERE list_id = ANY(@list_ids::uuid[]) AND trash_batch_id IS DISTINCT FROM @batch::uuid
ORDER BY id;

-- name: TasksForBootstrap :many
-- Trashed tasks (ADR 0016) and live tasks, with live closed (done or won't do) tasks limited to those completed
-- since @done_since and, whatever their age, the done steps of the goals measured by their steps (ADR 0100: a device
-- counts them), plus every live ancestor of an included task regardless of the window
-- (no orphans). The parents are gathered first: joined as a subquery they were looked for once per task while the
-- table had no statistics (a fresh server after an import).
WITH RECURSIVE by_steps AS MATERIALIZED (
    SELECT g.id FROM goal g WHERE g.workspace_id = @workspace_id AND g.measure = 'steps'
), parent AS MATERIALIZED (
    SELECT DISTINCT t.parent_task_id AS id FROM task t
    WHERE t.workspace_id = @workspace_id AND t.parent_task_id IS NOT NULL
      AND (t.deleted_at IS NOT NULL OR t.status NOT IN ('done', 'wont_do') OR t.completed_at >= @done_since
           OR (t.status = 'done' AND t.goal_id IN (SELECT id FROM by_steps)))
), anc AS (
    SELECT p.id, p.parent_task_id
    FROM parent JOIN task p ON p.id = parent.id
    WHERE p.workspace_id = @workspace_id AND p.deleted_at IS NULL
    UNION
    SELECT p.id, p.parent_task_id
    FROM task p JOIN anc a ON p.id = a.parent_task_id
    WHERE p.workspace_id = @workspace_id AND p.deleted_at IS NULL
)
SELECT t.* FROM task t
WHERE t.workspace_id = @workspace_id
  AND (
      t.deleted_at IS NOT NULL OR t.status NOT IN ('done', 'wont_do') OR t.completed_at >= @done_since
      OR (t.status = 'done' AND t.goal_id IN (SELECT id FROM by_steps))
      OR t.id IN (SELECT id FROM anc)
  )
ORDER BY t.id;

-- name: CountTaskChildren :one
-- Subtasks of task $1, live or trashed.
SELECT count(*)::bigint AS n FROM task WHERE parent_task_id = $1;

-- name: TasksByTrashBatch :many
SELECT * FROM task WHERE workspace_id = $1 AND trash_batch_id = $2;

-- name: TasksByIDs :many
SELECT * FROM task WHERE id = ANY(@ids::uuid[]) ORDER BY id;

-- name: TasksByGoal :many
-- The tasks linked to a goal, live and trashed (a goal's purge clears their goal_id, goals spec §4.4).
SELECT * FROM task WHERE goal_id = $1 ORDER BY id;

-- name: DoneStepsByGoal :many
-- The live done tasks of a goal: a goal that begins to be measured by its steps sends them again (ADR 0100), since a device
-- may hold the old ones in its archive only.
SELECT * FROM task WHERE goal_id = $1 AND deleted_at IS NULL AND status = 'done' ORDER BY id;

-- name: ArchivedDoneTasks :many
-- One page of GET /sync/archive: live closed (done or won't do) tasks completed before @cutoff, newest completion
-- first, strictly after the keyset position (@after_at, @after_id).
SELECT * FROM task
WHERE workspace_id = @workspace_id AND deleted_at IS NULL AND status IN ('done', 'wont_do')
  AND completed_at < @cutoff AND (completed_at, id) < (@after_at::timestamptz, @after_id::uuid)
ORDER BY completed_at DESC, id DESC
LIMIT @row_limit;

-- name: DevAgeDoneTasks :execrows
-- Dev tool (worker dev-age-done): move the completion of a workspace's closed tasks into the past.
UPDATE task SET completed_at = completed_at - make_interval(days => @days::int)
WHERE workspace_id = @workspace_id AND status IN ('done', 'wont_do');

-- name: ExpiredTrashBatches :many
-- The trash batches with a row trashed before @cutoff, per workspace oldest first (ADR 0016's
-- 30-day purge, worker trash-purge). A workspace without access at @now (its entitlement's access_until at or
-- before it, billing spec §5.3) is skipped: its owner cannot restore, so its trash waits for the payment.
SELECT workspace_id, trash_batch_id, min(trashed_at)::timestamptz AS deleted_at
FROM (
    SELECT workspace_id, trash_batch_id, deleted_at AS trashed_at FROM list WHERE trash_batch_id IS NOT NULL
    UNION ALL
    SELECT workspace_id, trash_batch_id, deleted_at AS trashed_at FROM task WHERE trash_batch_id IS NOT NULL
    UNION ALL
    SELECT workspace_id, trash_batch_id, deleted_at AS trashed_at FROM tag WHERE trash_batch_id IS NOT NULL
    UNION ALL
    SELECT workspace_id, trash_batch_id, deleted_at AS trashed_at FROM goal WHERE trash_batch_id IS NOT NULL
) trashed
WHERE trashed_at < @cutoff::timestamptz
  AND NOT EXISTS (SELECT 1 FROM entitlement e WHERE e.workspace_id = trashed.workspace_id
                  AND e.access_until IS NOT NULL AND e.access_until <= @now::timestamptz)
GROUP BY workspace_id, trash_batch_id
ORDER BY workspace_id, 3, trash_batch_id;
