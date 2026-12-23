-- +goose Up
-- Tab does not move the focus around the main screen (a client-side keyboard preference; false = it does).
ALTER TABLE user_settings ADD COLUMN tab_navigation_off boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN tab_navigation_off;
