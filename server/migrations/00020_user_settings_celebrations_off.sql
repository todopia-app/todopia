-- +goose Up
-- Celebrations off: no day-closed fanfare, no subtask rings (client-side gamification, display only; on by default).
ALTER TABLE user_settings ADD COLUMN celebrations_off boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN celebrations_off;
