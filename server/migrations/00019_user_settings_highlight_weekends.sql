-- +goose Up
-- Highlight weekends: Saturday and Sunday shaded in the calendar (client-side, display only; off by default).
ALTER TABLE user_settings ADD COLUMN highlight_weekends boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN highlight_weekends;
