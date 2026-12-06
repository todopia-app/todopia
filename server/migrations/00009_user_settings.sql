-- +goose Up
-- A member's calendar preferences. The server creates the row with the workspace; clients only
-- update it. No deleted_at / trash_batch_id: a row is never trashed, it lives and dies with its
-- member (the cascades are how an account deletion removes it).
CREATE TABLE user_settings (
    id                   uuid        PRIMARY KEY,
    workspace_id         uuid        NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
    user_id              uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    week_start           smallint    NOT NULL DEFAULT 0 CHECK (week_start BETWEEN 0 AND 7),
    time_format          smallint    NOT NULL DEFAULT 0 CHECK (time_format BETWEEN 0 AND 2),
    default_duration_min integer     NOT NULL DEFAULT 60
        CHECK (default_duration_min BETWEEN 5 AND 1440 AND default_duration_min % 5 = 0),
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, user_id)
);

-- One row per existing member. No change rows: every client re-bootstraps once because its stored
-- kind set changes, and gets the row from the snapshot.
INSERT INTO user_settings (id, workspace_id, user_id)
SELECT gen_random_uuid(), workspace_id, user_id FROM member;

-- +goose Down
DROP TABLE user_settings;
