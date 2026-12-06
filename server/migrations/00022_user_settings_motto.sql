-- +goose Up
-- The user's motto: one line of their own text always in view in the top bar ("" = none; ≤ 120 characters, one line, checked by the server).
ALTER TABLE user_settings ADD COLUMN motto text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE user_settings DROP COLUMN motto;
