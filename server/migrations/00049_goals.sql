-- +goose Up
-- Goals (spec 2026-12-13-goals-design.md §4, ADR 0069): a number moving from a start to a target, and its logged
-- values. Both are trashable; a check-in is trashed and restored with its goal.
CREATE TABLE goal (
    id             uuid             PRIMARY KEY,
    workspace_id   uuid             NOT NULL REFERENCES workspace (id),
    title          text             NOT NULL,
    color          text             NOT NULL,
    unit           text             NOT NULL DEFAULT '',
    prefix         text             NOT NULL DEFAULT '',
    start_value    double precision NOT NULL,
    start_date     date             NOT NULL,
    target_value   double precision NOT NULL,
    deadline       date,
    milestones     double precision[] NOT NULL DEFAULT '{}',
    sort_key       text             NOT NULL COLLATE "C",
    created_at     timestamptz      NOT NULL DEFAULT now(),
    updated_at     timestamptz      NOT NULL DEFAULT now(),
    deleted_at     timestamptz,
    trash_batch_id uuid
);
CREATE INDEX goal_workspace_live_idx ON goal (workspace_id) WHERE deleted_at IS NULL;
CREATE INDEX goal_trash_batch_idx ON goal (trash_batch_id) WHERE trash_batch_id IS NOT NULL;

-- No ON DELETE action: every purge that reaches a check-in goes through the sync codec (the goal's PURGE writes its
-- check-ins first), so the change log records it; a purge that forgot them fails instead of losing them silently.
CREATE TABLE goal_checkin (
    id             uuid             PRIMARY KEY,
    workspace_id   uuid             NOT NULL REFERENCES workspace (id),
    goal_id        uuid             NOT NULL REFERENCES goal (id),
    date           date             NOT NULL,
    value          double precision NOT NULL,
    source         text             NOT NULL DEFAULT 'manual' CHECK (source IN ('manual')),
    created_at     timestamptz      NOT NULL DEFAULT now(),
    updated_at     timestamptz      NOT NULL DEFAULT now(),
    deleted_at     timestamptz,
    trash_batch_id uuid
);
-- A workspace's check-ins (the bootstrap, account deletion, the workspace foreign key).
CREATE INDEX goal_checkin_workspace_idx ON goal_checkin (workspace_id);
-- A goal's check-ins by date (its earliest live one, its purge and its trash), live and trashed.
CREATE INDEX goal_checkin_goal_date_idx ON goal_checkin (goal_id, date);
CREATE INDEX goal_checkin_trash_batch_idx ON goal_checkin (trash_batch_id) WHERE trash_batch_id IS NOT NULL;

-- The goal a task is a step of (§4.3). No foreign key: a link to a trashed goal stays and reads as "no goal"; the
-- goal's PURGE clears it through the sync codec (an UPDATE change per task).
ALTER TABLE task ADD COLUMN goal_id uuid;
CREATE INDEX task_goal_idx ON task (goal_id) WHERE goal_id IS NOT NULL;

-- The goal shown in the top bar (§4.5); NULL = none. A missing or trashed goal reads as none.
ALTER TABLE user_settings ADD COLUMN pinned_goal_id uuid;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN pinned_goal_id;
DROP INDEX task_goal_idx;
ALTER TABLE task DROP COLUMN goal_id;
DROP TABLE goal_checkin;
DROP TABLE goal;
