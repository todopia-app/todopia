-- +goose Up
-- The cursor size (themes spec, Cursor size): how big a theme's own pointer shows, 1 small, 2 medium, 3 big.
ALTER TABLE user_settings ADD COLUMN cursor_size smallint NOT NULL DEFAULT 2
    CHECK (cursor_size BETWEEN 1 AND 3);

-- +goose Down
ALTER TABLE user_settings DROP COLUMN cursor_size;
