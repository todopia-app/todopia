-- +goose Up
-- Completing a task keeps its date (false = it moves to the day of completion) and deleting a task needs mod+Delete
-- (false = the bare key); client-side preferences (owner 2026-12-11).
ALTER TABLE user_settings ADD COLUMN done_keeps_date boolean NOT NULL DEFAULT false;
ALTER TABLE user_settings ADD COLUMN delete_needs_mod boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN delete_needs_mod;
ALTER TABLE user_settings DROP COLUMN done_keeps_date;
