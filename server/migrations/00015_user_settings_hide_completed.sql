-- +goose Up
-- Hide completed tasks: the sidebar lists show no "Completed" block (client-side, display only).
-- Numbered 00015 because 00012 (reminders, M5c) and 00014 (task covers) belong to unmerged branches.
ALTER TABLE user_settings ADD COLUMN hide_completed boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN hide_completed;
