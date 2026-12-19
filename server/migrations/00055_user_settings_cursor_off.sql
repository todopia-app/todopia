-- +goose Up
-- Allow cursor_size = 4 (Off: use the OS system cursor on every theme).
ALTER TABLE user_settings DROP CONSTRAINT IF EXISTS user_settings_cursor_size_check;
ALTER TABLE user_settings ADD CONSTRAINT user_settings_cursor_size_check CHECK (cursor_size BETWEEN 1 AND 4);

-- +goose Down
UPDATE user_settings SET cursor_size = 2 WHERE cursor_size = 4;
ALTER TABLE user_settings DROP CONSTRAINT IF EXISTS user_settings_cursor_size_check;
ALTER TABLE user_settings ADD CONSTRAINT user_settings_cursor_size_check CHECK (cursor_size BETWEEN 1 AND 3);
