-- +goose Up
-- The calendar's grid lines drawn clearly (a display preference; false = the quiet default).
ALTER TABLE user_settings ADD COLUMN stronger_grid boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN stronger_grid;
