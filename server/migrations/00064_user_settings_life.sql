-- +goose Up
-- The side menu hidden (ADR 0097; false = shown) and the interface's language (ADR 0098; '' = the device's language).
ALTER TABLE user_settings
    ADD COLUMN nav_hidden boolean NOT NULL DEFAULT false,
    ADD COLUMN language text NOT NULL DEFAULT '' CHECK (char_length(language) <= 16);

-- +goose Down
ALTER TABLE user_settings
    DROP COLUMN nav_hidden,
    DROP COLUMN language;
