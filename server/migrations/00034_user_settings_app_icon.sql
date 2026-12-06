-- +goose Up
-- App icons per theme (spec 2026-11-29 §4): the app icon's style, 1 = plastic (the default), 2 = realistic,
-- 3 = standard (the brand mark); client-side, display only.
ALTER TABLE user_settings
    ADD COLUMN app_icon smallint NOT NULL DEFAULT 1
    CONSTRAINT user_settings_app_icon_range CHECK (app_icon BETWEEN 1 AND 3);

-- +goose Down
ALTER TABLE user_settings
    DROP COLUMN app_icon;
