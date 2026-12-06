-- +goose Up
-- Hide the night (spec 2026-11-30 §4): the calendar folds the night hours into a strip. night_start_min and
-- night_end_min are minutes of the day, 0-1425 in steps of 15, never equal; the hidden length (1-18 h) is the
-- planner's rule. Client-side, display only.
ALTER TABLE user_settings
    ADD COLUMN night_hidden boolean NOT NULL DEFAULT false,
    ADD COLUMN night_start_min integer NOT NULL DEFAULT 1380
        CONSTRAINT user_settings_night_start_range CHECK (night_start_min BETWEEN 0 AND 1425 AND night_start_min % 15 = 0),
    ADD COLUMN night_end_min integer NOT NULL DEFAULT 420
        CONSTRAINT user_settings_night_end_range CHECK (night_end_min BETWEEN 0 AND 1425 AND night_end_min % 15 = 0),
    ADD CONSTRAINT user_settings_night_distinct CHECK (night_start_min <> night_end_min);

-- +goose Down
ALTER TABLE user_settings
    DROP CONSTRAINT user_settings_night_distinct,
    DROP COLUMN night_end_min,
    DROP COLUMN night_start_min,
    DROP COLUMN night_hidden;
