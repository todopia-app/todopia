-- +goose Up
-- Hide the notes in the sidebar lists (a display preference; false = shown).
ALTER TABLE user_settings ADD COLUMN hide_notes boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN hide_notes;
