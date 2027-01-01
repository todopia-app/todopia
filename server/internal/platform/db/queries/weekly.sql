-- name: WeeklyCandidates :many
-- Every account that takes the weekly report (retention e-mail spec, Part 2) and is at least three days old at
-- @now, with the facts the loop reads: the zone sources (the settings' timezone, the zone of the most recently
-- updated live timed task), whether the last three sent reports were all quiet and the week the newest of them covered (its Monday),
-- the latest completion (live done tasks) and the latest retention mail of billing/lifecycle sent (any kind but the
-- trial notices: no two retention mails within 24 hours). No entitlement filter: an account without access gets the report too.
-- Its words are todopia's: an account made on another site gets none (ADR 0111). Whether it is due is the loop's, in each user's zone. The newest accounts come first: over the day's cap the trial
-- users, who may still convert, get theirs.
SELECT u.id AS user_id, u.email::text AS email, w.id AS workspace_id,
    coalesce(s.timezone, '')::text AS settings_tz,
    coalesce((SELECT t.tz FROM task t WHERE t.workspace_id = w.id AND t.schedule_kind = 'timed' AND t.deleted_at IS NULL
        ORDER BY t.updated_at DESC LIMIT 1), '')::text AS last_timed_tz,
    (q.n = 3 AND q.all_quiet)::boolean AS last_three_quiet,
    q.last_week_start::date AS last_quiet_week_start,
    (SELECT max(t.completed_at) FROM task t
        WHERE t.workspace_id = w.id AND t.status = 'done' AND t.deleted_at IS NULL)::timestamptz AS last_completed_at,
    (SELECT max(lm.sent_at) FROM lifecycle_mail lm
        WHERE lm.user_id = u.id AND lm.status = 'sent' AND lm.kind NOT LIKE 'trial\_%')::timestamptz AS last_nudge_sent_at
FROM app_user u
JOIN workspace w ON w.owner_id = u.id
LEFT JOIN user_settings s ON s.workspace_id = w.id AND s.user_id = u.id
CROSS JOIN LATERAL (
    SELECT count(*) AS n, coalesce(bool_and(r.quiet), false) AS all_quiet, max(r.week_start) AS last_week_start
    FROM (SELECT wr.quiet, wr.week_start FROM weekly_report wr WHERE wr.user_id = u.id AND wr.status = 'sent'
        ORDER BY wr.week_start DESC LIMIT 3) r
) q
WHERE u.site = 'todopia' AND coalesce(s.weekly_report_off, false) = false AND u.created_at <= sqlc.arg(now)::timestamptz - interval '3 days'
ORDER BY u.created_at DESC, u.id;

-- name: WeeklyDone :many
-- The live done tasks completed in [@from, @to) in completion order, with their title and their list's colour and name.
SELECT t.id, t.completed_at::timestamptz AS completed_at, t.title, l.color, l.name
FROM task t JOIN list l ON l.id = t.list_id
WHERE t.workspace_id = @workspace_id AND t.status = 'done' AND t.deleted_at IS NULL
  AND t.completed_at >= @from_at::timestamptz AND t.completed_at < @to_at::timestamptz
ORDER BY t.completed_at, t.id;

-- name: WeeklyDoneDates :many
-- The completion instants of all the workspace's live done tasks (the best streak reads them all).
SELECT completed_at::timestamptz AS completed_at FROM task
WHERE workspace_id = @workspace_id AND status = 'done' AND deleted_at IS NULL AND completed_at IS NOT NULL
ORDER BY completed_at;

-- name: WeeklyPlanned :many
-- The live to-do tasks scheduled in the week: a timed one by its start instant in [@from_at, @to_at), an all-day one
-- by its floating start date in [@from_date, @to_date). The caller passes the zone's local midnights as both pairs;
-- the rows carry both start columns and the zone, so Go reads a timed task's local day in tz.
SELECT schedule_kind, start_at, start_date, tz FROM task
WHERE workspace_id = @workspace_id AND status = 'todo' AND deleted_at IS NULL
  AND ((schedule_kind = 'timed' AND start_at >= @from_at::timestamptz AND start_at < @to_at::timestamptz)
    OR (schedule_kind = 'all_day' AND start_date >= @from_date::date AND start_date < @to_date::date))
ORDER BY coalesce(start_at, start_date::timestamptz);

-- name: CountWeeklySentSince :one
-- The reports sent since @since (the start of the UTC day: the daily cap); weekly_report_sent_at_idx serves it.
SELECT count(*) FROM weekly_report WHERE status = 'sent' AND sent_at >= @since;

-- name: ClaimWeeklyReport :execrows
-- Claims one send of a user's report for a week until @claimed_until (the lease): the first by inserting its row, a
-- retry by counting the attempt it saw once the last claim's lease has run out. A row another pass holds, sent,
-- dropped or skipped claims nothing (0 rows).
INSERT INTO weekly_report (user_id, week_start, status, attempts, claimed_until)
VALUES (@user_id, @week_start, 'pending', 1, @claimed_until)
ON CONFLICT (user_id, week_start) DO UPDATE SET attempts = weekly_report.attempts + 1, claimed_until = EXCLUDED.claimed_until
WHERE weekly_report.status = 'pending' AND weekly_report.attempts = @seen_attempts::int
  AND (weekly_report.claimed_until IS NULL OR weekly_report.claimed_until <= @now::timestamptz);

-- name: MarkWeeklyReportSent :exec
UPDATE weekly_report SET status = 'sent', sent_at = @sent_at, quiet = @quiet WHERE user_id = @user_id AND week_start = @week_start;

-- name: CloseWeeklyReport :exec
-- Ends a user's report for a week for good without sending it: 'dropped' (its sends are spent) or 'skipped' (over the
-- day's cap). A sent row stays sent.
INSERT INTO weekly_report (user_id, week_start, status, attempts)
VALUES (@user_id, @week_start, @status, 0)
ON CONFLICT (user_id, week_start) DO UPDATE SET status = EXCLUDED.status WHERE weekly_report.status = 'pending';

-- name: WeeklyReportState :one
-- A user's report row for a week: its status and attempts (empty and 0 when there is none), what the loop reads before it
-- claims (a sent or closed week costs nothing more; a retry claims with the attempts it saw).
SELECT coalesce(max(status), '')::text AS status, coalesce(max(attempts), 0)::int AS attempts
FROM weekly_report WHERE user_id = @user_id AND week_start = @week_start;

-- name: WeeklyReportHeld :one
-- Whether this pass still holds the user's week right before its send: the row is pending and its lease runs past
-- @now (an account deleted since the claim took the row with it; a lease run out may be another pass's now).
SELECT EXISTS (SELECT 1 FROM weekly_report WHERE user_id = @user_id AND week_start = @week_start AND status = 'pending'
    AND claimed_until > @now::timestamptz)::boolean AS held;
