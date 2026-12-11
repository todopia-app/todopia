-- +goose Up
-- The weekly report e-mail can be turned off (false = it is sent); retention e-mail spec 2026-12-11.
ALTER TABLE user_settings ADD COLUMN weekly_report_off boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN weekly_report_off;
