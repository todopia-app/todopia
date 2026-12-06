-- name: LockReminderRows :many
-- The queue rows of the given tasks, locked for the recomputation.
SELECT task_id, reminder, occurrence, fire_at
FROM reminder_queue
WHERE task_id = ANY(@task_ids::uuid[])
ORDER BY task_id, reminder
FOR UPDATE;

-- name: DeleteRemindersOfTasks :exec
DELETE FROM reminder_queue WHERE task_id = ANY(@task_ids::uuid[]);

-- name: DeleteReminderRows :exec
-- The rows keyed by the pairs (task_ids[i], reminders[i]) (set-returning
-- functions in one select list run in lockstep).
DELETE FROM reminder_queue
WHERE (task_id, reminder) IN (SELECT unnest(@task_ids::uuid[]), unnest(@reminders::text[]));

-- name: InsertReminderRows :exec
INSERT INTO reminder_queue (task_id, reminder, workspace_id, occurrence, fire_at)
SELECT unnest(@task_ids::uuid[]), unnest(@reminders::text[]), unnest(@workspace_ids::uuid[]),
    unnest(@occurrences::date[]), unnest(@fire_ats::timestamptz[]);

-- name: UpdateReminderRows :exec
-- A recomputed row takes its new occurrence and instant and loses its lease (A12).
UPDATE reminder_queue rq
SET occurrence = u.occurrence, fire_at = u.fire_at, claim = NULL, claimed_until = NULL
FROM (
    SELECT unnest(@task_ids::uuid[]) AS task_id, unnest(@reminders::text[]) AS reminder,
        unnest(@occurrences::date[]) AS occurrence, unnest(@fire_ats::timestamptz[]) AS fire_at
) u
WHERE rq.task_id = u.task_id AND rq.reminder = u.reminder;

-- name: SyncReminderQueue :exec
-- Single-statement recomputation when no task in @task_ids can keep a due row
-- (series.MayKeepDue is false for every task): deletes undesired rows, upserts
-- desired ones (preserving the lease on unchanged rows), and notifies on commit
-- when any row was inserted or moved.
WITH want AS (
    SELECT unnest(@d_task_ids::uuid[]) AS task_id,
           unnest(@d_reminders::text[]) AS reminder,
           unnest(@d_workspace_ids::uuid[]) AS workspace_id,
           unnest(@d_occurrences::date[]) AS occurrence,
           unnest(@d_fire_ats::timestamptz[]) AS fire_at
),
del AS (
    DELETE FROM reminder_queue rq
    WHERE rq.task_id = ANY(@task_ids::uuid[])
      AND NOT EXISTS (
          SELECT 1 FROM want w WHERE w.task_id = rq.task_id AND w.reminder = rq.reminder
      )
),
up AS (
    INSERT INTO reminder_queue (task_id, reminder, workspace_id, occurrence, fire_at)
    SELECT task_id, reminder, workspace_id, occurrence, fire_at
    FROM want
    ORDER BY task_id, reminder
    ON CONFLICT (task_id, reminder) DO UPDATE
    SET occurrence = EXCLUDED.occurrence,
        fire_at = EXCLUDED.fire_at,
        claim = NULL,
        claimed_until = NULL
    WHERE reminder_queue.occurrence IS DISTINCT FROM EXCLUDED.occurrence
       OR reminder_queue.fire_at IS DISTINCT FROM EXCLUDED.fire_at
    RETURNING 1
)
SELECT pg_notify('tp_reminders', '')
WHERE EXISTS (SELECT 1 FROM up);

-- name: SyncTaskReminders :exec
-- Single-task fast path of SyncReminderQueue (no join or sort needed).
WITH del AS (
    DELETE FROM reminder_queue
    WHERE task_id = @task_id::uuid AND reminder <> ALL(@reminders::text[])
),
up AS (
    INSERT INTO reminder_queue (task_id, reminder, workspace_id, occurrence, fire_at)
    SELECT @task_id::uuid,
           unnest(@reminders::text[]),
           @workspace_id::uuid,
           unnest(@occurrences::date[]),
           unnest(@fire_ats::timestamptz[])
    ON CONFLICT (task_id, reminder) DO UPDATE
    SET occurrence = EXCLUDED.occurrence,
        fire_at = EXCLUDED.fire_at,
        claim = NULL,
        claimed_until = NULL
    WHERE reminder_queue.occurrence IS DISTINCT FROM EXCLUDED.occurrence
       OR reminder_queue.fire_at IS DISTINCT FROM EXCLUDED.fire_at
    RETURNING 1
)
SELECT pg_notify('tp_reminders', '')
WHERE EXISTS (SELECT 1 FROM up);

-- name: UpsertTaskReminders :exec
-- Single-task fast path when every prior reminder code of the task is still
-- present in @reminders (no row can need deletion).
WITH up AS (
    INSERT INTO reminder_queue (task_id, reminder, workspace_id, occurrence, fire_at)
    SELECT @task_id::uuid,
           unnest(@reminders::text[]),
           @workspace_id::uuid,
           unnest(@occurrences::date[]),
           unnest(@fire_ats::timestamptz[])
    ON CONFLICT (task_id, reminder) DO UPDATE
    SET occurrence = EXCLUDED.occurrence,
        fire_at = EXCLUDED.fire_at,
        claim = NULL,
        claimed_until = NULL
    WHERE reminder_queue.occurrence IS DISTINCT FROM EXCLUDED.occurrence
       OR reminder_queue.fire_at IS DISTINCT FROM EXCLUDED.fire_at
    RETURNING 1
)
SELECT pg_notify('tp_reminders', '')
WHERE EXISTS (SELECT 1 FROM up);

-- name: AllDayReminderTasks :many
-- The workspace's live to-do all-day tasks with reminders (task_all_day_reminders_idx):
-- the rows a zone change moves (A5). Done ones have no rows to move.
SELECT * FROM task
WHERE workspace_id = $1 AND schedule_kind = 'all_day' AND reminders <> '[]'::jsonb AND deleted_at IS NULL
    AND status = 'todo';

-- name: OwnerTimezone :one
-- The zone of the workspace owner's settings (A31): an all-day reminder's clock.
SELECT s.timezone
FROM workspace w
JOIN user_settings s ON s.workspace_id = w.id AND s.user_id = w.owner_id
WHERE w.id = $1;

-- name: NotifyReminders :exec
-- Wakes the reminder loop; delivered on commit, dropped on rollback.
SELECT pg_notify('tp_reminders', '');

-- name: ListenReminders :exec
-- The reminder loop's own connection hears NotifyReminders.
LISTEN tp_reminders;

-- name: ClaimDueReminders :many
-- The loop's claim (spec §5.6, A13): leases at most @batch due rows that are
-- free or whose lease ran out, earliest first, skipping rows another
-- transaction holds (an apply recomputing them, or another loop's claim); the
-- loop then sends outside any transaction.
WITH due AS MATERIALIZED (
    SELECT task_id, reminder FROM reminder_queue
    WHERE fire_at <= @now::timestamptz AND (claim IS NULL OR claimed_until < @now::timestamptz)
    ORDER BY fire_at
    LIMIT @batch::int
    FOR UPDATE SKIP LOCKED
)
UPDATE reminder_queue rq
SET claim = @claim::uuid, claimed_until = @claimed_until::timestamptz
FROM due
WHERE rq.task_id = due.task_id AND rq.reminder = due.reminder
RETURNING rq.task_id, rq.reminder, rq.workspace_id, rq.occurrence, rq.fire_at;

-- name: LockReminderRow :one
-- One row, locked for its finalize, with the claim that holds it.
SELECT task_id, reminder, occurrence, fire_at, claim
FROM reminder_queue
WHERE task_id = $1 AND reminder = $2
FOR UPDATE;

-- name: ClaimedReminderTask :one
-- The task of a row and its list's name, read without locks right before the
-- row's send, only while the row is still under @claim (no row: an apply
-- recomputed it, or another process re-claimed it after the lease).
SELECT sqlc.embed(t), l.name AS list_name
FROM reminder_queue rq
JOIN task t ON t.id = rq.task_id
JOIN list l ON l.id = t.list_id
WHERE rq.task_id = @task_id AND rq.reminder = @reminder AND rq.claim = @claim::uuid;

-- name: RescheduleClaimedReminder :execrows
-- A sent (or skipped) row takes its next fire and loses its lease, only while
-- the lease is still @claim (an apply that recomputed the row cleared it).
UPDATE reminder_queue
SET occurrence = @occurrence, fire_at = @fire_at, claim = NULL, claimed_until = NULL
WHERE task_id = @task_id AND reminder = @reminder AND claim = @claim::uuid;

-- name: DeleteClaimedReminder :execrows
-- A row with no next fire goes, only while the lease is still @claim.
DELETE FROM reminder_queue
WHERE task_id = @task_id AND reminder = @reminder AND claim = @claim::uuid;

-- name: NextReminderWake :one
-- When the loop next has work: the earliest instant a free row comes due or a
-- claimed row's lease runs out; NULL for an empty queue. A claimed row is
-- always due (a claim takes due rows only, a recomputation clears it), so both
-- halves read reminder_queue_fire_idx (the claimed half bounded by @now).
SELECT LEAST(
    (SELECT min(fire_at) FROM reminder_queue WHERE claim IS NULL),
    (SELECT min(claimed_until) FROM reminder_queue WHERE claim IS NOT NULL AND fire_at <= @now::timestamptz)
)::timestamptz AS wake;

-- name: OwnerSettingsForWorkspaces :many
-- The owner's clock and zone of each workspace (A31): a payload's clock, an
-- all-day reminder's zone.
SELECT w.id AS workspace_id, s.time_format, s.timezone
FROM workspace w
JOIN user_settings s ON s.workspace_id = w.id AND s.user_id = w.owner_id
WHERE w.id = ANY(@workspace_ids::uuid[]);

-- name: DevMakeRemindersDue :execrows
-- Dev only (worker dev-reminders-due, e2e A38): the task's rows come due now,
-- their leases cleared. The caller then runs NotifyReminders.
UPDATE reminder_queue
SET fire_at = @now::timestamptz, claim = NULL, claimed_until = NULL
WHERE task_id = @task_id;

-- name: WorkspacesWithoutAccess :many
-- The workspaces among @ids whose entitlement ended at or before @now (billing spec §5.3): the loop finalizes their
-- due reminders without sending them. A workspace without an entitlement row, or with access_until NULL, has access.
SELECT workspace_id FROM entitlement
WHERE workspace_id = ANY(@ids::uuid[]) AND access_until IS NOT NULL AND access_until <= @now::timestamptz;
