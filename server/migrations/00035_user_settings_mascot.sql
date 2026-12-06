-- +goose Up
-- The 3D theme mascot in the top bar (app mascot spec, Settings): shown unless mascot_off, its sounds on unless
-- mascot_sounds_off, its lighting 1 classic or 2 soft. 00034 is app icons (app_icon).
ALTER TABLE user_settings ADD COLUMN mascot_off boolean NOT NULL DEFAULT false;
ALTER TABLE user_settings ADD COLUMN mascot_sounds_off boolean NOT NULL DEFAULT false;
ALTER TABLE user_settings ADD COLUMN mascot_lighting smallint NOT NULL DEFAULT 1
    CHECK (mascot_lighting BETWEEN 1 AND 2);

-- +goose Down
ALTER TABLE user_settings DROP COLUMN mascot_lighting;
ALTER TABLE user_settings DROP COLUMN mascot_sounds_off;
ALTER TABLE user_settings DROP COLUMN mascot_off;
