-- +goose Up
-- Funnel analytics (spec 2026-12-04-funnel-analytics-design.md §5.1, §5.4): the channel and the UTM touch a new account
-- arrived with, and when it was activated (its first non-note task with a schedule, or an import that created rows).
-- Accounts from before this migration keep 'direct'; their activated_at is backfilled from their data.
ALTER TABLE app_user
    ADD COLUMN signup_channel text NOT NULL DEFAULT 'direct',
    ADD COLUMN signup_utm     jsonb,
    ADD COLUMN activated_at   timestamptz;

UPDATE app_user u
SET activated_at = a.at
FROM (
    SELECT w.owner_id AS user_id, min(x.at) AS at
    FROM workspace w
    JOIN (
        SELECT workspace_id, created_at AS at FROM task WHERE status <> 'note' AND schedule_kind <> 'none'
        UNION ALL
        SELECT workspace_id, finished_at AS at FROM import_run WHERE finished_at IS NOT NULL
    ) x ON x.workspace_id = w.id
    GROUP BY w.owner_id
) a
WHERE a.user_id = u.id;

-- +goose Down
ALTER TABLE app_user
    DROP COLUMN activated_at,
    DROP COLUMN signup_utm,
    DROP COLUMN signup_channel;
