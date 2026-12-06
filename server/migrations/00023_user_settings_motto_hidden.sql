-- +goose Up
-- The motto line hidden from the top bar (the text is kept; false = shown).
ALTER TABLE user_settings ADD COLUMN motto_hidden boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN motto_hidden;
