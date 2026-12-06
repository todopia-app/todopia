-- +goose Up
-- Title Case preference: task titles are displayed with every word capitalized (client-side,
-- display only). Numbered 00013 because 00012 belongs to the reminders migration (M5c).
ALTER TABLE user_settings ADD COLUMN title_case boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN title_case;
