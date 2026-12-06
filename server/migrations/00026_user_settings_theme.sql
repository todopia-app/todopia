-- +goose Up
-- The theme (themes spec): the Single theme's id ('' = Match system) and Match system's picks for light and
-- dark mode ('' = Default Light / Default Dark). The server validates the shape, not a catalog.
ALTER TABLE user_settings
    ADD COLUMN theme text NOT NULL DEFAULT '',
    ADD COLUMN theme_light text NOT NULL DEFAULT '',
    ADD COLUMN theme_dark text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE user_settings
    DROP COLUMN theme,
    DROP COLUMN theme_light,
    DROP COLUMN theme_dark;
