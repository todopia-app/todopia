-- +goose Up
-- The mascot's lighting is Soft by default (owner, 2026-11-30): new rows get 2, and every existing row, which
-- holds 00035's default 1 (the mascot shipped the same day, before any release), becomes Soft. No change rows:
-- a device that cached Classic reads Soft from its next bootstrap.
ALTER TABLE user_settings ALTER COLUMN mascot_lighting SET DEFAULT 2;
UPDATE user_settings SET mascot_lighting = 2;

-- +goose Down
ALTER TABLE user_settings ALTER COLUMN mascot_lighting SET DEFAULT 1;
