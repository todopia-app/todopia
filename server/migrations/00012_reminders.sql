-- +goose Up
-- Reminders on tasks (M5c, ADR 0018): relative to the start, at most 5, of the schedule's kind
-- (planner/task validates the shape; the constraint is the backstop for "none without a schedule").
ALTER TABLE task
    ADD COLUMN reminders jsonb NOT NULL DEFAULT '[]'
        CHECK (jsonb_typeof(reminders) = 'array' AND jsonb_array_length(reminders) <= 5),
    ADD CONSTRAINT task_reminder_invariants CHECK (schedule_kind <> 'none' OR reminders = '[]'::jsonb);
-- A zone change recomputes the workspace's all-day reminders (A5).
CREATE INDEX task_all_day_reminders_idx ON task (workspace_id)
    WHERE schedule_kind = 'all_day' AND reminders <> '[]'::jsonb AND deleted_at IS NULL;

ALTER TABLE user_settings
    ADD COLUMN timezone text NOT NULL DEFAULT '',
    ADD COLUMN default_reminders_timed jsonb NOT NULL DEFAULT '[]'
        CHECK (jsonb_typeof(default_reminders_timed) = 'array' AND jsonb_array_length(default_reminders_timed) <= 5),
    ADD COLUMN default_reminders_all_day jsonb NOT NULL DEFAULT '[]'
        CHECK (jsonb_typeof(default_reminders_all_day) = 'array' AND jsonb_array_length(default_reminders_all_day) <= 5);

-- The next fire of each reminder (K3, A11). Server-only, never synced.
CREATE TABLE reminder_queue (
    task_id       uuid        NOT NULL REFERENCES task (id) ON DELETE CASCADE,
    reminder      text        NOT NULL, -- the reminder's code: b15, d1m540
    workspace_id  uuid        NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
    occurrence    date        NOT NULL, -- on the series' wall clock; a plain task's start date
    fire_at       timestamptz NOT NULL,
    claim         uuid,                 -- the loop's lease (A13); NULL = free
    claimed_until timestamptz,
    PRIMARY KEY (task_id, reminder),
    CHECK ((claim IS NULL) = (claimed_until IS NULL))
);
CREATE INDEX reminder_queue_fire_idx ON reminder_queue (fire_at);

-- The browsers that notify a user (K4, A15-A18). Device state, never synced.
CREATE TABLE push_subscription (
    id           uuid        PRIMARY KEY,
    user_id      uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    session_hash bytea       NOT NULL REFERENCES session (token_hash) ON DELETE CASCADE,
    kind         text        NOT NULL DEFAULT 'webpush' CHECK (kind IN ('webpush')), -- seam: 'apns', 'fcm'
    endpoint     text        NOT NULL UNIQUE, -- Web Push: the push service URL (allow-listed, A17)
    p256dh       bytea       NOT NULL,        -- the browser's P-256 public key (65 bytes)
    auth         bytea       NOT NULL,        -- the browser's auth secret (16 bytes)
    user_agent   text        NOT NULL DEFAULT '',
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscription_user_idx ON push_subscription (user_id);
CREATE INDEX push_subscription_session_idx ON push_subscription (session_hash);

-- +goose Down
DROP TABLE push_subscription;
DROP TABLE reminder_queue;
ALTER TABLE user_settings DROP COLUMN default_reminders_all_day, DROP COLUMN default_reminders_timed, DROP COLUMN timezone;
DROP INDEX task_all_day_reminders_idx;
ALTER TABLE task DROP CONSTRAINT task_reminder_invariants, DROP COLUMN reminders;
