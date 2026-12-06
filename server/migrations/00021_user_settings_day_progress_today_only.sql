-- +goose Up
-- Day progress on today only (today's ring, other days a closed check); off (the default) rings every day with tasks (display only).
ALTER TABLE user_settings ADD COLUMN day_progress_today_only boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN day_progress_today_only;
