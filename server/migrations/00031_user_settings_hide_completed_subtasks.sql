-- +goose Up
-- Hide the closed subtasks under an open parent in the sidebar (a display preference; false = shown).
ALTER TABLE user_settings ADD COLUMN hide_completed_subtasks boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN hide_completed_subtasks;
